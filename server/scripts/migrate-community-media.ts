import { createHash } from "node:crypto";
import path from "node:path";
import { pathToFileURL } from "node:url";
import Database from "better-sqlite3";
import { Pool } from "pg";
import { databaseDriver } from "../src/composition/runtime.js";
import { InvalidMediaError, MediaStorageUnavailableError, uploadImageDataUrl } from "../src/services/mediaStorage.js";

export type PostRow = { id: number; user_id: number; image_url: string | null; image_urls: unknown };
export type CommentRow = { id: number; user_id: number; image_url: string | null };

type MediaMigrationStore = {
  posts(): Promise<PostRow[]>;
  comments(): Promise<CommentRow[]>;
  updatePost(post: PostRow, cover: string | null, urls: string[]): Promise<void>;
  updateComment(comment: CommentRow, url: string): Promise<void>;
  close(): Promise<void>;
};

// Recycled posts and their comments must never become new public objects.
const commentFilter = `EXISTS (SELECT 1 FROM community_posts p
  WHERE p.id=community_comments.post_id AND p.deleted_at IS NULL)`;
const selectComments = `SELECT id,user_id,image_url FROM community_comments
  WHERE image_url LIKE 'data:image/%' AND ${commentFilter} ORDER BY id`;

function requireUpdate(count: number | null, type: string, id: number) {
  if (count !== 1) throw new Error(`${type} ${id} changed during migration. Inspect the row and retry.`);
}

function postgresStore(): MediaMigrationStore {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error("DATABASE_URL is required when DATABASE_DRIVER=postgresql");
  const pool = new Pool({ connectionString, max: 2 });
  return {
    async posts() {
      // Retain the database representation for the conditional write, for both text and JSONB.
      return (await pool.query<PostRow>(`SELECT id,user_id,image_url,image_urls::text AS image_urls FROM community_posts
        WHERE deleted_at IS NULL AND (image_url LIKE 'data:image/%' OR image_urls::text LIKE '%data:image/%') ORDER BY id`)).rows;
    },
    async comments() {
      return (await pool.query<CommentRow>(selectComments)).rows;
    },
    async updatePost(post, cover, urls) {
      const result = await pool.query(`UPDATE community_posts SET image_url=$1,image_urls=$2
        WHERE id=$3 AND user_id=$4 AND deleted_at IS NULL
        AND image_url IS NOT DISTINCT FROM $5 AND image_urls::text IS NOT DISTINCT FROM $6`,
      [cover, JSON.stringify(urls), post.id, post.user_id, post.image_url, post.image_urls]);
      requireUpdate(result.rowCount, "post", post.id);
    },
    async updateComment(comment, url) {
      const result = await pool.query(`UPDATE community_comments SET image_url=$1
        WHERE id=$2 AND user_id=$3 AND image_url=$4 AND ${commentFilter}`,
      [url, comment.id, comment.user_id, comment.image_url]);
      requireUpdate(result.rowCount, "comment", comment.id);
    },
    close: () => pool.end(),
  };
}

export function sqliteStore(apply: boolean): MediaMigrationStore {
  // App initialization also seeds and updates unrelated data. Never run it from an inventory tool.
  const filename = process.env.DATABASE_PATH?.trim() || path.join(process.cwd(), "data/dietdigidose.db");
  const db = new Database(filename, { readonly: !apply, fileMustExist: true });
  return {
    async posts() {
      return db.prepare(`SELECT id,user_id,image_url,image_urls FROM community_posts
        WHERE deleted_at IS NULL AND (image_url LIKE 'data:image/%' OR image_urls LIKE '%data:image/%') ORDER BY id`).all() as PostRow[];
    },
    async comments() {
      return db.prepare(selectComments).all() as CommentRow[];
    },
    async updatePost(post, cover, urls) {
      const result = db.prepare(`UPDATE community_posts SET image_url=?,image_urls=?
        WHERE id=? AND user_id=? AND deleted_at IS NULL AND image_url IS ? AND image_urls IS ?`)
        .run(cover, JSON.stringify(urls), post.id, post.user_id, post.image_url, post.image_urls);
      requireUpdate(result.changes, "post", post.id);
    },
    async updateComment(comment, url) {
      const result = db.prepare(`UPDATE community_comments SET image_url=?
        WHERE id=? AND user_id=? AND image_url=? AND ${commentFilter}`)
        .run(url, comment.id, comment.user_id, comment.image_url);
      requireUpdate(result.changes, "comment", comment.id);
    },
    async close() { db.close(); },
  };
}

export function deterministicMediaKey(dataUrl: string) {
  return createHash("sha256").update(dataUrl).digest("hex");
}

export function collectPostUrls(post: PostRow): string[] {
  let parsed = post.image_urls;
  if (typeof parsed === "string") {
    try { parsed = JSON.parse(parsed); }
    catch { throw new Error(`Invalid image_urls JSON for post ${post.id}`); }
  }
  if (parsed != null) {
    if (!Array.isArray(parsed) || !parsed.every((entry) => typeof entry === "string")) {
      throw new Error(`Invalid image_urls array for post ${post.id}`);
    }
    if (parsed.length) return parsed;
  }
  return post.image_url ? [post.image_url] : [];
}

export function isInlineImage(value: string | null): value is string {
  return typeof value === "string" && value.startsWith("data:image/");
}

async function migrateUrl(url: string, row: PostRow | CommentRow, migrated: number) {
  try {
    return (await uploadImageDataUrl(url, row.user_id, "community", {
      deterministicKey: deterministicMediaKey(url),
    })).url;
  } catch (error) {
    const kind = "image_urls" in row ? "post" : "comment";
    const reason = error instanceof InvalidMediaError || error instanceof MediaStorageUnavailableError
      ? error.message : "媒体上传失败";
    throw new Error(`Media migration stopped at ${kind} ${row.id} after ${migrated} committed references: ${reason}`);
  }
}

export async function runMediaMigration(store: MediaMigrationStore, apply: boolean) {
  const [posts, comments] = await Promise.all([store.posts(), store.comments()]);
  // Older records may have an independent cover. Never discard it or silently drop a malformed gallery.
  const plans = posts.map((post) => {
    const urls = collectPostUrls(post);
    const cover = post.image_url;
    const inline = urls.filter(isInlineImage);
    if (isInlineImage(cover) && !urls.includes(cover)) inline.push(cover);
    return { post, urls, cover, inline };
  });
  const inlineImages = plans.reduce((sum, plan) => sum + plan.inline.length, 0)
    + comments.filter((comment) => isInlineImage(comment.image_url)).length;
  if (!apply) return { apply: false, posts: posts.length, comments: comments.length, inlineImages };

  let migrated = 0;
  for (const { post, urls, cover, inline } of plans) {
    if (!inline.length) continue;
    const replacements = new Map<string, string>();
    for (const url of new Set(inline)) {
      replacements.set(url, await migrateUrl(url, post, migrated));
    }
    const resolve = (url: string) => replacements.get(url) ?? url;
    const gallery = urls.map(resolve);
    await store.updatePost(post, cover ? resolve(cover) : gallery[0] ?? null, gallery);
    migrated += inline.length;
  }
  for (const comment of comments) {
    if (!isInlineImage(comment.image_url)) continue;
    await store.updateComment(comment, await migrateUrl(comment.image_url, comment, migrated));
    migrated += 1;
  }
  return { apply: true, posts: posts.length, comments: comments.length, migrated };
}

async function main() {
  const apply = process.argv.includes("--apply");
  const driver = databaseDriver();
  const store = driver === "postgresql" ? postgresStore() : sqliteStore(apply);
  try {
    const result = await runMediaMigration(store, apply);
    console.log(JSON.stringify({ driver, ...result, ...(!apply ? {
      next: "rerun with --apply after verifying the staging bucket and database backup",
    } : {}) }, null, 2));
  } finally {
    await store.close();
  }
}

const isEntryPoint = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]!).href;
if (isEntryPoint) await main();