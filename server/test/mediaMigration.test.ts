import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { describe, it } from "node:test";
import { collectPostUrls, deterministicMediaKey, isInlineImage, runMediaMigration, sqliteStore } from "../scripts/migrate-community-media.js";

describe("community media migration", () => {
  it("normalizes SQLite JSON text and PostgreSQL JSONB arrays", () => {
    const base = { id: 1, user_id: 2, image_url: "fallback" };
    assert.deepEqual(collectPostUrls({ ...base, image_urls: '["one","two"]' }), ["one", "two"]);
    assert.deepEqual(collectPostUrls({ ...base, image_urls: ["one", "two"] }), ["one", "two"]);
    assert.deepEqual(collectPostUrls({ ...base, image_urls: null }), ["fallback"]);
  });

  it("uses stable content keys across interruptions", () => {
    const image = "data:image/png;base64,iVBORw0KGgo=";
    assert.equal(deterministicMediaKey(image), deterministicMediaKey(image));
    assert.match(deterministicMediaKey(image), /^[a-f0-9]{64}$/);
    assert.equal(isInlineImage(image), true);
    assert.equal(isInlineImage("https://example.com/image.png"), false);
  });

  it("inventories inline images without mutating either database adapter", async () => {
    let writes = 0;
    const result = await runMediaMigration({
      async posts() { return [{ id: 1, user_id: 2, image_url: null, image_urls: ["data:image/png;base64,a", "https://example.com/a"] }]; },
      async comments() { return [{ id: 3, user_id: 2, image_url: "data:image/png;base64,b" }]; },
      async updatePost() { writes += 1; },
      async updateComment() { writes += 1; },
      async close() {},
    }, false);
    assert.deepEqual(result, { apply: false, posts: 1, comments: 1, inlineImages: 2 });
    assert.equal(writes, 0);
  });
});

const cover = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQOfUSAAK9AcgkFq8nAAAAAElFTkSuQmCC";
const image = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQPfUCAAK/AcigDncoAAAAAElFTkSuQmCC";

describe("community media recovery", () => {
  it("counts a separate cover and rejects malformed galleries without exposing their contents", async () => {
    const post = { id: 7, user_id: 42, image_url: cover, image_urls: [image] };
    const result = await runMediaMigration({
      async posts() { return [post]; },
      async comments() { return []; },
      async updatePost() { assert.fail("dry run wrote a post"); },
      async updateComment() { assert.fail("dry run wrote a comment"); },
      async close() {},
    }, false);
    assert.equal(result.inlineImages, 2);
    for (const invalid of ["[", [image, null], { image }]) {
      assert.throws(() => collectPostUrls({ ...post, image_urls: invalid }), (error: Error) =>
        /image_urls.*post 7/.test(error.message) && !error.message.includes("base64"));
    }
  });

  it("opens existing SQLite databases read-only for inventory, skips recycled rows and guards concurrent edits", async (t) => {
    const root = mkdtempSync(path.join(tmpdir(), "community-media-"));
    const file = path.join(root, "fixture.db");
    const previous = process.env.DATABASE_PATH;
    process.env.DATABASE_PATH = file;
    t.after(() => {
      if (previous === undefined) delete process.env.DATABASE_PATH;
      else process.env.DATABASE_PATH = previous;
      rmSync(root, { recursive: true, force: true });
    });
    assert.throws(() => sqliteStore(false));
    assert.throws(() => sqliteStore(true));
    assert.equal(existsSync(file), false);
    const db = new Database(file);
    try {
      db.exec("CREATE TABLE community_posts(id INTEGER PRIMARY KEY,user_id INTEGER,image_url TEXT,image_urls TEXT,deleted_at TEXT);" +
        "CREATE TABLE community_comments(id INTEGER PRIMARY KEY,user_id INTEGER,post_id INTEGER,image_url TEXT)");
      db.prepare("INSERT INTO community_posts VALUES(1,42,?,NULL,NULL),(2,42,?,NULL,'recycled')").run(cover, image);
      db.prepare("INSERT INTO community_comments VALUES(3,43,1,?),(4,43,2,?)").run(image, image);
      const before = readFileSync(file);
      const inventory = sqliteStore(false);
      try {
        assert.deepEqual(await runMediaMigration(inventory, false), { apply: false, posts: 1, comments: 1, inlineImages: 2 });
        await assert.rejects(inventory.updatePost((await inventory.posts())[0], null, []), /readonly/);
      } finally { await inventory.close(); }
      assert.deepEqual(readFileSync(file), before);

      const store = sqliteStore(true);
      try {
        const [post] = await store.posts();
        const [comment] = await store.comments();
        db.prepare("UPDATE community_posts SET image_urls=? WHERE id=1").run(JSON.stringify([image]));
        db.prepare("UPDATE community_comments SET image_url=? WHERE id=3").run(cover);
        await assert.rejects(store.updatePost(post, null, []), /post 1 changed/);
        await assert.rejects(store.updateComment(comment, "new"), /comment 3 changed/);
        const [edited] = await store.comments();
        db.prepare("UPDATE community_posts SET deleted_at='recycled' WHERE id=1").run();
        await assert.rejects(store.updateComment(edited, "new"), /comment 3 changed/);
        assert.deepEqual(db.prepare("SELECT image_url FROM community_comments WHERE id=3").get(), { image_url: cover });
      } finally { await store.close(); }
    } finally { db.close(); }
  });

  it("reuses verified remote objects after a partial failure and never commits a broken URL", async () => {
    const env = { DEPLOYMENT_PROFILE: "global", SUPABASE_URL: "https://media.example.invalid",
      SUPABASE_MEDIA_BUCKET: "test-media", SUPABASE_SERVICE_ROLE_KEY: "fixture-service", SUPABASE_ANON_KEY: "fixture-anon" };
    const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
    const originalFetch = globalThis.fetch;
    const objects = new Map<string, Buffer>();
    const uploads: string[] = [];
    let fault = "denied";
    const post = { id: 9, user_id: 42, image_url: cover, image_urls: JSON.stringify([image, image]) };
    let written: { cover: string | null; urls: string[] } | undefined;
    const store: Parameters<typeof runMediaMigration>[0] = {
      async posts() { return written ? [] : [post]; },
      async comments() { return []; },
      async updatePost(_post, url, urls) { written = { cover: url, urls }; },
      async updateComment() { assert.fail("no comments"); },
      async close() {},
    };
    Object.assign(process.env, env);
    try {
      globalThis.fetch = async (input, init) => {
        const request = new Request(input, init);
        const url = new URL(request.url);
        assert.equal(url.origin, env.SUPABASE_URL);
        const key = url.pathname.split("/").pop()!;
        if (request.method === "POST") {
          assert.equal(request.headers.get("x-upsert"), "false");
          assert.equal(request.headers.get("authorization"), "Bearer fixture-service");
          objects.set(key, Buffer.from(await request.arrayBuffer()));
          uploads.push(key);
          return Response.json({ Key: key });
        }
        assert.equal(request.method, "GET");
        assert.equal(request.headers.has("authorization"), false);
        assert.equal(request.headers.has("apikey"), false);
        assert.equal(request.redirect, "error");
        const bytes = objects.get(key);
        if (fault === "denied") return new Response(null, { status: 403 });
        if (!bytes) return Response.json({ statusCode: "404" }, { status: 400 });
        const body = Uint8Array.from(bytes);
        if (fault === "modified") body[body.length - 1] ^= 1;
        return new Response(body, { headers: { "content-type": fault === "wrong type" ? "text/html" : "image/png" } });
      };
      for (fault of ["denied", "modified", "wrong type"]) {
        await assert.rejects(runMediaMigration(store, true), /校验失败/);
        assert.equal(written, undefined);
      }
      assert.equal(uploads.length, 1);
      fault = "";
      const result = await runMediaMigration(store, true);
      assert.equal(result.migrated, 3);
      assert.equal(uploads.length, 2);
      const prefix = env.SUPABASE_URL + "/storage/v1/object/public/test-media/community/42/migration/";
      const galleryUrl = prefix + deterministicMediaKey(image) + ".png";
      assert.deepEqual(written, { cover: prefix + deterministicMediaKey(cover) + ".png", urls: [galleryUrl, galleryUrl] });
      assert.equal((await runMediaMigration(store, true)).migrated, 0);
      assert.equal(uploads.length, 2);
    } finally {
      globalThis.fetch = originalFetch;
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });
});
