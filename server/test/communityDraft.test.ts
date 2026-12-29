import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { composeDraft, draftSchema } from "../src/modules/community/draft.js";
import { SqliteCommunityRepository } from "../src/modules/community/sqliteRepository.js";

const input = draftSchema.parse({ notes: "小火慢煮", style: "做法心得", image: "data:image/jpeg;base64,AAAA" });
const plan = { tone: "日常", topic: "厨房笔记", candidate: "浓汤", confidence: 0.35, headline: "吃了鸡肉，味道很好" };

test("vision guesses and ungrounded prose never become post text", () => {
  const draft = composeDraft(input, { name: "南瓜汤", minutes: 18 }, plan);
  assert.equal(draft.uncertain, true);
  assert.equal(draft.candidate, "浓汤");
  assert.equal(draft.title, "厨房笔记 · 南瓜汤");
  assert.equal(draft.content, "南瓜汤 · 制作用时 18 分钟\n小火慢煮\n你有哪些做法小技巧？");
  assert.throws(() => composeDraft(input, undefined, { ...plan, content: "800 kcal" }));
  assert.throws(() => composeDraft(input, undefined, { ...plan, topic: "私密库存" }));
});

test("text-only uses an exact line and ignores any visual candidate", () => {
  const draft = composeDraft({ ...input, image: undefined }, undefined, { ...plan, headline: input.notes });
  assert.equal(draft.title, input.notes);
  assert.equal(draft.candidate, null);
  assert.equal(draft.uncertain, false);
  assert.equal(draftSchema.safeParse({ ...input, image: "https://example.org/image" }).success, false);
  assert.equal(draftSchema.safeParse({ ...input, userId: 2 }).success, false);
});

test("source lookup is owner-scoped, read-only and excludes nutrition and stock", async () => {
  const db = new Database(":memory:");
  try {
    db.exec(`
      CREATE TABLE prepared_meals(id, user_id, food_name, reported_cooking_minutes, produced_at, remaining_servings);
      CREATE TABLE diet_records(id, user_id, food_name, amount, recorded_at, calories);
      INSERT INTO prepared_meals VALUES('a',1,'南瓜汤',18,'2026-01-02',2);
      INSERT INTO diet_records VALUES(9,2,'米饭','1碗','2026-01-01',120);
    `);
    const repo = new SqliteCommunityRepository(db);
    const changes = () => db.prepare("SELECT total_changes() AS n").get();
    const before = changes();
    assert.deepEqual(await repo.draftSources(2, "meal:a"), []);
    assert.deepEqual(await repo.draftSources(1, "diet:9"), []);
    assert.deepEqual(await repo.draftSources(1), [{ key: "meal:a", name: "南瓜汤", minutes: 18, amount: null, day: "2026-01-02" }]);
    assert.deepEqual(await repo.draftSources(2, "diet:9"), [{ key: "diet:9", name: "米饭", minutes: null, amount: "1碗", day: "2026-01-01" }]);
    assert.deepEqual(changes(), before);
  } finally { db.close(); }
});
