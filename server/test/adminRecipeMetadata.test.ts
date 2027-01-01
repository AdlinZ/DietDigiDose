import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { AdminRecipesService } from "../src/modules/adminRecipes/service.js";
import { SqliteAdminRecipesRepository } from "../src/modules/adminRecipes/sqliteRepository.js";
import { verifyAdminRecipeMetadata } from "./helpers/adminRecipeMetadata.js";
const directory = mkdtempSync(join(tmpdir(), "recipe-metadata-"));
let db: Database.Database;
before(async () => {
  process.env.DATABASE_PATH = join(directory, "test.sqlite");
  process.env.ADMIN_INITIAL_PASSWORD = "RecipeMetadataFixture1234";
  process.env.ENABLE_DEMO_SEED = "0";
  const storage = await import("../src/storage/db.js"); db = storage.db; storage.initDatabase();
});
after(() => { db?.close(); rmSync(directory, { recursive: true, force: true }); });
test("SQLite admin edits preserve imported recipe provenance and honor explicit metadata", async () => {
  const adminId = Number((db.prepare("SELECT id FROM users LIMIT 1").get() as { id: number }).id);
  const repository = new SqliteAdminRecipesRepository(db);
  await verifyAdminRecipeMetadata(new AdminRecipesService(repository, { resolveCatalog: async () => null }),
    adminId, async (sql, values = []) => { const statement = db.prepare(sql); if (statement.reader) return statement.all(...values) as Record<string, unknown>[]; statement.run(...values); return []; }, repository);
});
test("SQLite catalogue omits the shared stock photo and preserves edited covers on restart", async () => {
  const rows = db.prepare("SELECT id, image_url FROM recipes WHERE source='usda_based' ORDER BY id").all() as { id: number; image_url: string | null }[];
  assert.ok(rows.length > 1);
  assert.ok(rows.every(row => row.image_url === null));
  const update = db.prepare("UPDATE recipes SET image_url=? WHERE id=?");
  update.run("/media/edited.jpg", rows[0].id);
  update.run("https://images.unsplash.com/photo-1512621776951-a57141f2eefd?w=600&auto=format&fit=crop&q=80", rows[1].id);
  (await import("../src/storage/db.js")).initDatabase();
  const cover = db.prepare("SELECT image_url FROM recipes WHERE id=?").pluck();
  assert.equal(cover.get(rows[0].id), "/media/edited.jpg");
  assert.equal(cover.get(rows[1].id), null);
});
