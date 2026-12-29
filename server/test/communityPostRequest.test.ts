import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { once } from "node:events";
import express from "express";
import jwt from "jsonwebtoken";
import type { Pool } from "pg";
import { PostgresCommunityRepository } from "../src/modules/community/postgresRepository.js";
import { postRequestHash } from "../src/modules/community/postRequest.js";

test("post retries after lost HTTP response, concurrent confirmations, conflicts and rollback", async t => {
  const dir = mkdtempSync(join(tmpdir(), "post-retry-"));
  const secret = randomUUID();
  Object.assign(process.env, {
    NODE_ENV: "test", DATABASE_DRIVER: "sqlite", DATABASE_URL: "", DATABASE_PATH: join(dir, "test.db"),
    JWT_SECRET: secret, ADMIN_INITIAL_PASSWORD: "AdminPassword1234", ENABLE_DEMO_SEED: "0",
  });
  const { createApp } = await import("../src/app.js");
  const app = await createApp();
  const { db } = await import("../src/storage/db.js");
  const proxy = express();
  let drop = true;
  proxy.use((_req, res, next) => {
    if (drop) {
      drop = false;
      res.end = () => { res.destroy(); return res; };
    }
    next();
  });
  const server = proxy.use(app).listen(0, "127.0.0.1");
  t.after(async () => {
    server.close();
    await app.locals.closeRuntime?.();
    if (db.open) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  db.exec("INSERT INTO users(id,username,password_hash,session_version) VALUES(81001,'first','-',1),(81002,'second','-',1)");
  const create = async (body: object, userId = 81001) => {
    const token = jwt.sign({ userId, sessionVersion: 1 }, secret);
    const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/community/posts`, {
      method: "POST", body: JSON.stringify(body),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    });
    return { status: response.status, data: await response.json() as { id: number; code?: string } };
  };
  const rows = () => db.prepare("SELECT id FROM community_posts WHERE user_id=81001").all() as {id:number}[];
  const body = { content: "南瓜汤", idempotency_key: randomUUID() };
  await assert.rejects(create(body));
  assert.equal(rows().length, 1);
  const original = rows()[0].id;
  const retry = await create(body);
  assert.equal(retry.status, 201);
  assert.equal(retry.data.id, original);
  assert.equal((await create({ ...body, content: "另一道菜" })).status, 409);
  assert.equal((await create({ ...body, category: "问答" })).status, 409);
  const other = await create(body, 81002);
  assert.equal(other.status, 201);
  assert.notEqual(other.data.id, original);
  assert.equal(rows().length, 1);

  const simultaneous = { ...body, idempotency_key: randomUUID() };
  const results = await Promise.all(Array.from({length: 8}, () => create(simultaneous)));
  assert.ok(results.every(result => result.status === 201 && result.data.id === results[0].data.id));
  assert.equal(rows().length, 2);
  db.exec("CREATE TRIGGER reject_receipt BEFORE INSERT ON community_post_create_requests BEGIN SELECT RAISE(ABORT,'receipt failure'); END");
  const failing = { ...body, idempotency_key: randomUUID() };
  assert.equal((await create(failing)).status, 500);
  assert.equal(rows().length, 2);
  db.exec("DROP TRIGGER reject_receipt");
  assert.equal((await create(failing)).status, 201);
  assert.equal(rows().length, 3);

  db.prepare("UPDATE community_posts SET deleted_at=CURRENT_TIMESTAMP WHERE id=?").run(original);
  assert.equal((await create(body)).status, 410);
  db.prepare("DELETE FROM community_posts WHERE id=?").run(original);
  assert.equal((await create(body)).status, 410);
  assert.equal(rows().length, 2);
  assert.equal((await create({ content: "旧客户端" })).status, 201);
  assert.equal((await create({ ...body, idempotency_key: "" })).status, 400);
});

test("Postgres repository locks the account and key before lookup and rolls back a mismatched replay", async () => {
  const input = { userId: 7, username: "test", avatarUrl: null, category: "寻味", content: "米饭", imageUrls: [],
    eventStartAt: null, eventEndAt: null, questionStatus: null, ipLocation: null, linkedRecipeId: null, requestKey: randomUUID() };
  const calls: string[] = [];
  const client = {
    release() {},
    async query(sql: string, params?: unknown[]) {
      calls.push(sql);
      if (sql.includes("pg_advisory_xact_lock")) assert.deepEqual(params, ["community:create:7:" + input.requestKey]);
      if (sql.startsWith("SELECT post_id")) {
        assert.deepEqual(params, [7, input.requestKey]);
        return { rows: [{ post_id: 42, request_hash: postRequestHash(input) }] };
      }
      if (sql.startsWith("SELECT p.*")) {
        assert.deepEqual(params, [7, 42]);
        return { rows: [{ id: 42 }] };
      }
      return { rows: [] };
    },
  };
  const repo = new PostgresCommunityRepository({ connect: async () => client } as unknown as Pool);
  assert.deepEqual(await repo.createPost(input), { kind: "created", post: { id: 42 } });
  assert.match(calls[1], /pg_advisory_xact_lock/);
  assert.equal(calls.at(-1), "COMMIT");
  await assert.rejects(repo.createPost({ ...input, content: "不同内容" }), { status: 409 });
  assert.equal(calls.at(-1), "ROLLBACK");
  assert.ok(!calls.some(sql => sql.startsWith("INSERT")));
});
