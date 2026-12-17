import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import Database from "better-sqlite3";
import { executionRecipeKey } from "../src/modules/recipes/execution.js";
import { recipeExecutionProof } from "../src/modules/recipes/planExecution.js";
import { executionFixture } from "./helpers/recipeExecution.js";

const require = createRequire(import.meta.url);
type Row = Record<string, any>;

for (const legacy of [true, false]) {
  test(`HTTP core loop (${legacy ? "legacy" : "structured"}) survives crashes, lost responses, duplicate submissions and account changes`,
    { timeout: 90_000 }, t => runCoreLoop(t, legacy));
}

test("HTTP reviewed replacement stays linked from plan through queue, cooking and intake",
  { timeout: 90_000 }, t => runCoreLoop(t, false, true));

async function runCoreLoop(t: import("node:test").TestContext, legacy: boolean, replacementOnly = false) {
  const directory = mkdtempSync(path.join(tmpdir(), "dietdigidose-core-loop-"));
  const databasePath = path.join(directory, "acceptance.db");
  const env = {
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
    NODE_ENV: "test", HOST: "127.0.0.1", PORT: "0",
    DATABASE_DRIVER: "sqlite", DATABASE_URL: "", DATABASE_PATH: databasePath,
    JWT_SECRET: randomUUID() + randomUUID(), ADMIN_INITIAL_PASSWORD: "LocalTestPassword1234",
    ENABLE_DEMO_SEED: "0", MEDIA_LOCAL_ROOT: directory,
    REGISTER_RATE_LIMIT: "100", REGISTER_GLOBAL_RATE_LIMIT: "100",
  };
  let child: ChildProcess | undefined;
  let baseUrl = "";
  let db: Database.Database | undefined;
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "exit");
    child.kill("SIGKILL");
    await exited;
  }
  t.after(async () => {
    await stop();
    db?.close();
    rmSync(directory, { recursive: true, force: true });
  });
  async function start() {
    let output = "";
    child = spawn(process.execPath, ["--import", pathToFileURL(require.resolve("tsx")).href, fileURLToPath(new URL("../src/index.ts", import.meta.url))], {
      cwd: directory, env, stdio: ["ignore", "pipe", "pipe"],
    });
    const running = child;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { running.kill("SIGKILL"); reject(new Error(`Local server did not start: ${output}`)); }, 30_000);
      running.once("error", error => { clearTimeout(timer); reject(error); });
      running.once("exit", code => { clearTimeout(timer); reject(new Error(`Local server exited (${code}): ${output}`)); });
      running.stdout!.on("data", data => {
        output = (output + String(data)).slice(-8_000);
        const match = output.match(/Server listening at (http:\/\/127\.0\.0\.1:\d+)\//);
        if (match) { clearTimeout(timer); baseUrl = match[1]; resolve(); }
      });
      running.stderr!.on("data", data => { output = (output + String(data)).slice(-8_000); });
    });
  }
  async function request(route: string, token: string, body?: unknown, expected: number | number[] = body ? 201 : 200, method = body ? "POST" : "GET") {
    const response = await fetch(`${baseUrl}/api/v1${route}`, {
      method,
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(10_000),
    });
    const result = await response.json() as Row;
    assert((Array.isArray(expected) ? expected : [expected]).includes(response.status), `${route} -> ${response.status}: ${JSON.stringify(result)}`);
    return result;
  }
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  await start();
  db = new Database(databasePath);
  // Only catalogue setup bypasses HTTP, in this new temporary database.
  // Synthetic content is deliberately not evidence of recipe or food safety.
  db.prepare("UPDATE recipes SET quality_status='needs_review'").run();
  const recipeId = Number(db.prepare(`INSERT INTO recipes(title,status,quality_status,nutrition_basis,ingredients_json,steps_json,serving_size,cook_time,prep_time)
    VALUES('闭环合成蒸蛋','approved','trusted','unknown',?,'["仅用于软件验收"]',1,10,0)`).run(
      JSON.stringify(legacy ? ["闭环鸡蛋 1个"] : [{ name: "闭环鸡蛋", amount: "1个" }]),
    ).lastInsertRowid);
  const password = "CoreLoopTestPassword1234";
  const register = (identifier: string) => request("/auth/register", "", { identifier, username: identifier.split("@")[0], password });
  const owner = await register("core-owner@example.invalid");
  const other = await register("core-other@example.invalid");
  if (replacementOnly) {
    assert(db);
    const database = db;
    const account = await register("replacement-loop@example.invalid");
    const userId: number = account.user.id;
    const token: string = account.token;
    const planId = randomUUID(), targetId = randomUUID(), siblingId = randomUUID(), peerId = randomUUID();
    const prepStock = await request("/inventory/bulk-intake", token, {
      idempotency_key: randomUUID(), source: "manual", source_reference: "replacement-stock",
      items: ["换菜测试米", "换菜测试豆"].map((name, index) => ({
        food_name: name, category: "主食", quantity: "300g", quantity_value: 300, quantity_unit: "g",
        expiration_date: tomorrow, storage_location: "冷藏", source_item_id: `replacement:${index}`, confirmed: true, source: "manual",
      })),
    });
    const [oldStock, newStock] = prepStock.items;
    // Synthetic catalogue and previously active plan only. All user actions below use HTTP.
    const catalog = database.prepare("SELECT id,name FROM kitchenware_catalog WHERE quality_status='trusted' ORDER BY id LIMIT 1").get() as Row;
    assert(catalog);
    const steps = JSON.stringify(["准备", "煮熟", "收尾"]);
    const recipes = ["换菜测试原菜", "换菜测试新菜"].map((title, index) => {
      const ingredients = JSON.stringify([{ name: index ? "换菜测试豆" : "换菜测试米", amount: "100g" }]);
      const id = Number(database.prepare(`INSERT INTO recipes(title,status,quality_status,serving_size,cook_time,prep_time,ingredients_json,steps_json)
        VALUES(?,'approved','trusted',2,10,5,?,?)`).run(title, ingredients, steps).lastInsertRowid);
      const row = database.prepare("SELECT * FROM recipes WHERE id=?").get(id) as Row;
      const execution = { recipeKey: executionRecipeKey(row), reviewedBy: userId, reviewedAt: `${today}T00:00:00Z`, profile: {
        ...executionFixture, tools: [{ ...executionFixture.tools[0], name: catalog.name, catalogId: catalog.id }],
        handling: { storage: "fresh_only", maxHoldHours: 0, coldServingAllowed: true, carryAllowed: false,
          sourceUrl: "https://example.invalid/fixture", reference: "合成验收依据", instructions: "仅用于测试，不是食品存放建议" },
      } };
      database.prepare("UPDATE recipes SET execution_json=? WHERE id=?").run(JSON.stringify(execution), id);
      return { id, title, ingredients, proof: recipeExecutionProof({ ...row, execution_json: execution }) };
    });
    const [original, replacement] = recipes;
    database.prepare("INSERT INTO kitchenware_items(user_id,name,category,catalog_id,attributes_json) VALUES(?,?,'锅具',?,?)")
      .run(userId, catalog.name, catalog.id, JSON.stringify({ capacityMl: 1000 }));
    database.prepare("UPDATE user_health_profiles SET kitchen_constraints_json=? WHERE user_id=?")
      .run(JSON.stringify({ meal_time_minutes: 60 }), userId);
    const meals = [
      { id: targetId, type: "午餐", recipe: original, ingredient: "换菜测试米" },
      { id: siblingId, type: "早餐", recipe: original, ingredient: "换菜测试米" },
      { id: peerId, type: "晚餐", recipe: replacement, ingredient: "换菜测试豆" },
    ];
    const executionItems = Object.fromEntries(meals.map(({ id, recipe, ingredient }) => [id, {
      targetMealId: id, recipeId: recipe.id, title: recipe.title, servings: 2, recipeYield: 2,
      demands: [{ food_name: ingredient, amount_value: 100, unit: "g" }],
    }]));
    const executionRecipeKeys = Object.fromEntries(meals.map(({ id, recipe }) => [id, recipe.proof]));
    database.prepare("INSERT INTO meal_plans(id,user_id,title,start_date,end_date,status,constraints_json) VALUES(?,?,?,?,?,'active',?)")
      .run(planId, userId, "换菜测试三餐", today, today, JSON.stringify({
        executionItems, executionRecipeKeys, currentCookingDraft: { productionDate: today, time: { budgetMinutes: 60 } },
      }));
    for (const { id, type, recipe } of meals) database.prepare(`INSERT INTO meal_plan_items(id,plan_id,user_id,planned_date,meal_type,title,recipe_id,ingredients_json,steps_json)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(id, planId, userId, today, type, recipe.title, recipe.id, recipe.ingredients, steps);
    const route = `/meal-plans/${planId}/items/${targetId}`;
    const getPlan = () => request(`/meal-plans/${planId}`, token);
    const before = await getPlan();
    const sibling = before.items.find((item: Row) => item.id === siblingId);
    const peer = before.items.find((item: Row) => item.id === peerId);
    const patch = { version: 1, recipeId: replacement.id };
    const preview = await request(`${route}/change-preview`, token, { patch }, 200);
    assert.equal(preview.canApply, true, JSON.stringify(preview.checks));
    assert.deepEqual(await getPlan(), before);
    await request(route, token, { ...patch, validationFingerprint: preview.fingerprint }, 200, "PATCH");
    const applied = await getPlan();
    const target = applied.items.find((item: Row) => item.id === targetId);
    assert.equal(target.recipeId, replacement.id);
    assert.deepEqual(applied.items.find((item: Row) => item.id === siblingId), sibling);
    assert.deepEqual(applied.items.find((item: Row) => item.id === peerId), peer);
    await request(`${route}/queue`, token, { version: target.version, idempotencyKey: randomUUID(), combineSameRecipe: true });
    const rows = await request("/cooking-queue", token);
    assert.equal(rows.length, 1);
    const queued = rows[0];
    assert.equal(queued.recipeId, replacement.id);
    assert.equal(queued.ingredients[0].name, "换菜测试豆");
    assert.equal(queued.plannedServings, 4);
    assert.equal(queued.ingredients[0].amount, "200g");
    const started = await request(`/cooking-queue/${queued.id}/start`, token, { version: queued.version }, 200);
    const completion = {
      idempotency_key: randomUUID(), recipe_id: replacement.id,
      inventory_consumptions: [{ item_id: newStock.id, version: newStock.version, mode: "amount", amount_value: 200, unit: "g" }],
      production: { food_name: replacement.title, produced_servings: 4, eaten_servings: 0, meal_type: "午餐",
        queue_item_id: started.id, queue_version: started.version, nutrition_per_serving: { calories: 80 } },
    };
    const made = await request("/diet-records/cooking-completions", token, completion);
    assert.equal(made.diet_record, null);
    assert.equal(made.prepared_meal.food_name, replacement.title);
    const replay = await request("/diet-records/cooking-completions", token, completion, 200);
    assert.equal(replay.prepared_meal.id, made.prepared_meal.id);
    assert.equal(made.prepared_meal.allocations.length, 2);
    const allocation = made.prepared_meal.allocations.find((row: Row) => row.targetMealId === targetId);
    assert(allocation);
    assert.equal(allocation.remainingServings, 2);
    const event = { idempotency_key: randomUUID(), version: made.prepared_meal.version, type: "eat", servings: 1,
      allocation_id: allocation.id, allocation_version: allocation.version, recorded_at: tomorrow, meal_type: "午餐" };
    const eatRoute = `/diet-records/prepared-meals/${made.prepared_meal.id}/events`;
    const eaten = await request(eatRoute, token, event);
    assert.equal((await request(eatRoute, token, event, 200)).diet_record.id, eaten.diet_record.id);
    assert.equal(eaten.diet_record.food_name, replacement.title);
    assert.equal(eaten.diet_record.calories, 80);
    assert.equal(eaten.prepared_meal.remaining_servings, 3);
    assert.equal(eaten.prepared_meal.allocations.find((row: Row) => row.targetMealId === peerId).remainingServings, 2);
    assert.deepEqual(await request(`/diet-records?date=${today}`, token), []);
    assert.deepEqual((await request(`/diet-records?date=${tomorrow}`, token)).map((row: Row) => row.id), [eaten.diet_record.id]);
    const inventory = await request("/inventory", token);
    assert.equal(inventory.find((row: Row) => row.id === oldStock.id).quantity_value, 300);
    assert.equal(inventory.find((row: Row) => row.id === newStock.id).quantity_value, 100);
    const finalPlan = await getPlan();
    assert.equal(finalPlan.items.find((item: Row) => item.id === targetId).status, "completed");
    assert.equal(finalPlan.items.find((item: Row) => item.id === peerId).status, "completed");
    assert.deepEqual(finalPlan.items.find((item: Row) => item.id === siblingId), sibling);
    return;
  }
  const token = owner.token as string;
  let stock: Row, plan: Row, queue: Row, made: Row;
  const intake = { idempotency_key: randomUUID(), source: "manual", source_reference: "core-loop-intake", items: [{
    food_name: "闭环鸡蛋", category: "蛋类", quantity: "6个", quantity_value: 6, quantity_unit: "piece",
    expiration_date: tomorrow, storage_location: "冷藏", source_item_id: "core-loop:egg", confirmed: true, source: "manual",
  }] };
  await t.test("intake retry after response loss preserves one batch across a process crash", async () => {
    await request("/inventory/bulk-intake", token, intake); // Response intentionally discarded.
    await stop();
    await assert.rejects(fetch(`${baseUrl}/api/v1/inventory`, { signal: AbortSignal.timeout(1_000) }));
    await start();
    const replay = await request("/inventory/bulk-intake", token, intake, 200);
    stock = replay.items[0];
    const inventory = await request("/inventory", token);
    assert.equal(inventory.length, 1);
    assert.equal(inventory[0].quantity_value, 6);
    assert.equal(inventory[0].id, stock.id);
    assert.deepEqual(await request("/inventory", other.token), []);
  });
  await t.test("recommendation generates two meals and activation replay preserves one plan", async () => {
    const home = await request("/ai/home-recommendations", token, { period: "晚餐", requestKey: "core-nutrition" }, 200);
    const detail = await request(`/recipes/${recipeId}`, token);
    assert.equal(detail.ingredients[0].name, "闭环鸡蛋");
    assert.equal(detail.ingredients[0].amount, "1个");
    assert.equal(home.recommendations.items[0].features.inventoryCoverage, 100);
    assert.equal(home.cards[0].calories, null);
    assert.equal(home.recommendations.items[0].recipe.protein, null);
    const draft = await request("/recommendations/cooking-plan", token, { productionDate: today, meals: [
      { id: "today", date: today, mealType: "dinner", servings: 1 },
      { id: "tomorrow", date: tomorrow, mealType: "lunch", servings: 2 },
    ] }, 200);
    assert.equal(draft.totalCookServings, 3);
    assert.equal(draft.cooking.length, 2);
    assert(draft.cooking.every((item: Row) => item.recipeId === recipeId));
    assert.equal(draft.status, "requires_validation");
    assert.equal(draft.time.incomplete, true);
    const id = randomUUID();
    await request("/meal-plans/drafts", token, { id, title: "两餐一次共做", draft });
    await request(`/meal-plans/${id}/activate`, token, { version: 1 }, 200);
    await stop();
    await start();
    const replay = await request(`/meal-plans/${id}/activate`, token, { version: 1 }, 200);
    assert.equal(replay.repeated, true);
    plan = replay.plan;
    assert.equal(plan.items.length, 2);
    assert.equal((await request("/meal-plans", token)).length, 1);
    await request(`/meal-plans/${id}`, other.token, undefined, 404);
  });
  await t.test("two meals share one queue and duplicate starts cannot deduct stock", async () => {
    const item = plan.items[0];
    const route = `/meal-plans/${plan.id}/items/${item.id}/queue`;
    const input = { version: item.version, idempotencyKey: randomUUID(), combineSameRecipe: true };
    await request(route, token, input);
    assert.equal((await request(route, token, input, 200)).repeated, true);
    const rows = await request("/cooking-queue", token);
    assert.equal(rows.length, 1);
    queue = rows[0];
    assert.equal(queue.plannedServings, 3);
    assert.equal(queue.ingredients[0].name, "闭环鸡蛋");
    assert.equal(queue.ingredients[0].amount, "3个");
    const version = queue.version;
    queue = await request(`/cooking-queue/${queue.id}/start`, token, { version }, 200);
    assert.equal((await request(`/cooking-queue/${queue.id}/start`, token, { version }, 200)).version, queue.version);
    assert.equal((await request("/inventory", token))[0].quantity_value, 6);
    assert.deepEqual(await request("/cooking-queue", other.token), []);
  });
  const production = () => ({ idempotency_key: "core-production-replay", inventory_consumptions: [
    { item_id: stock.id, version: stock.version, mode: "amount", amount_value: 3, unit: "piece" },
  ], production: { food_name: "闭环合成蒸蛋", produced_servings: 3, eaten_servings: 1,
    eaten_at: today, meal_type: "晚餐", queue_item_id: queue.id, queue_version: queue.version } });
  await t.test("lost production response and restart cannot repeat deductions or intake", async () => {
    const concurrent = await Promise.all([1, 2].map(() => request("/diet-records/cooking-completions", token, production(), [200, 201])));
    assert.deepEqual(concurrent.map(result => result.repeated).sort(), [false, true]);
    assert.equal(concurrent[0].prepared_meal.id, concurrent[1].prepared_meal.id);
    await stop();
    await start();
    made = await request("/diet-records/cooking-completions", token, production(), 200);
    assert.equal(made.repeated, true);
    assert.equal(made.prepared_meal.remaining_servings, 2);
    assert.deepEqual(made.prepared_meal.allocations.map((allocation: Row) => [allocation.plannedDate, allocation.remainingServings]), [[tomorrow, 2]]);
    assert.equal(made.diet_record.amount, "1份");
    assert.equal(made.diet_record.calories, null);
    assert.equal((await request("/inventory", token))[0].quantity_value, 3);
    assert.equal((await request("/diet-records", token)).length, 1);
    const saved = await request(`/meal-plans/${plan.id}`, token);
    assert(saved.items.every((item: Row) => item.status === "completed"));
    assert.equal((await request("/cooking-queue?includeHistory=true", token))[0].status, "completed");
  });
  await t.test("a second device cannot claim another output or deduction for a completed queue", async () => {
    const original = production();
    for (const changes of [
      { production: { ...original.production, produced_servings: 4 } },
      { production: { ...original.production, eaten_servings: 0 } },
      { inventory_consumptions: [{ ...original.inventory_consumptions[0], amount_value: 2 }] },
      { inventory_consumptions: [] },
    ]) {
      const conflict = await request("/diet-records/cooking-completions", token, {
        ...original, ...changes, idempotency_key: randomUUID(),
      }, 409);
      assert.equal(conflict.code, "COOKING_PRODUCTION_CONFLICT");
    }
    const replay = await request("/diet-records/cooking-completions", token, { ...original, idempotency_key: randomUUID() }, 200);
    assert.equal(replay.repeated, true);
    assert.equal(replay.prepared_meal.id, made.prepared_meal.id);
    assert.equal((await request("/inventory", token))[0].quantity_value, 3);
    assert.equal((await request("/diet-records/prepared-meals", token)).length, 1);
    assert.equal((await request("/diet-records", token)).length, 1);
  });
  await t.test("later eating, stale writes, account changes and old retries preserve current portions", async () => {
    const route = `/diet-records/prepared-meals/${made.prepared_meal.id}/events`;
    const input = { idempotency_key: randomUUID(), version: made.prepared_meal.version,
      type: "eat", servings: 0.5, recorded_at: tomorrow, meal_type: "午餐" };
    await request(route, other.token, input, 409);
    const [eaten, replay] = await Promise.all([1, 2].map(() => request(route, token, input, [200, 201])));
    assert.equal(eaten.diet_record.id, replay.diet_record.id);
    assert.deepEqual([eaten.repeated, replay.repeated].sort(), [false, true]);
    assert.equal(eaten.prepared_meal.remaining_servings, 1.5);
    await request(route, token, { ...input, idempotency_key: randomUUID() }, 409);
    await stop();
    await start();
    const loggedIn = await request("/auth/login", "", { identifier: "core-owner@example.invalid", password }, 200);
    assert.equal((await request(route, loggedIn.token, input, 200)).diet_record.id, eaten.diet_record.id);
    await request("/diet-records/cooking-completions", loggedIn.token, production(), 200);
    const meals = await request("/diet-records/prepared-meals", loggedIn.token);
    assert.equal(meals.length, 1);
    assert.equal(meals[0].remaining_servings, 1.5);
    assert.equal(meals[0].allocations[0].remainingServings, 1.5);
    const records = await request("/diet-records", loggedIn.token);
    assert.equal(records.length, 2);
    assert.equal(records.find((row: Row) => row.id === eaten.diet_record.id).amount, "0.5份");
    assert.equal((await request("/inventory", loggedIn.token))[0].quantity_value, 3);
    assert.deepEqual(await request("/diet-records/prepared-meals", other.token), []);
    assert.deepEqual(await request("/diet-records", other.token), []);
    assert.deepEqual(await request("/meal-plans", other.token), []);
  });
  await t.test("different event keys competing for a single allocation only debit it once", async () => {
    const before = (await request("/diet-records/prepared-meals", token))[0];
    const [allocation] = before.allocations;
    const route = `/diet-records/prepared-meals/${before.id}/events`;
    const attempts = await Promise.all(["eat", "discard"].map(type => request(route, token, {
      type, idempotency_key: randomUUID(), version: before.version, servings: 1, recorded_at: tomorrow,
      allocation_id: allocation.id, allocation_version: allocation.version,
    }, [201, 409])));
    const saved = attempts.filter(result => result.prepared_meal);
    assert.equal(saved.length, 1);
    const after = (await request("/diet-records/prepared-meals", token))[0];
    assert.equal(after.remaining_servings, 0.5);
    assert.equal(after.allocations[0].remainingServings, 0.5);
    assert.equal(after.version, before.version + 1);
    assert.equal((await request("/diet-records", token)).length, saved[0].diet_record ? 3 : 2);
    assert.equal((await request("/inventory", token))[0].quantity_value, 3);
  });
  await t.test("independent productions cannot both consume the same inventory version", async () => {
    const batch = (await request("/inventory", token))[0];
    const attempts = await Promise.all([1, 2].map(() => request("/diet-records/cooking-completions", token, {
      idempotency_key: randomUUID(),
      inventory_consumptions: [{ item_id: batch.id, version: batch.version, mode: "amount", amount_value: 2, unit: "piece" }],
      production: { food_name: "独立制作", produced_servings: 1, eaten_servings: 0 },
    }, [201, 409])));
    assert.equal(attempts.filter(result => result.prepared_meal).length, 1);
    const remaining = (await request("/inventory", token))[0];
    assert.equal(remaining.quantity_value, 1);
    assert.equal(remaining.version, batch.version + 1);
    const meals = await request("/diet-records/prepared-meals", token);
    assert.equal(meals.length, 2);
    assert.equal(meals.find((row: Row) => row.food_name === "独立制作").remaining_servings, 1);
  });
  await t.test("cook now, eat tomorrow and discard the rest without backdating intake or touching stock twice", async () => {
    const batch = (await request("/inventory", token))[0];
    const food = "跨日独立制作";
    const dailyRecords = async (date: string) => (await request(`/diet-records?date=${date}`, token))
      .filter((row: Row) => row.food_name === food);
    const input = {
      idempotency_key: randomUUID(),
      inventory_consumptions: [{ item_id: batch.id, version: batch.version, mode: "amount", amount_value: 0.5, unit: "piece" }],
      production: { food_name: food, produced_servings: 2, eaten_servings: 0, eaten_at: today, meal_type: "晚餐",
        nutrition_per_serving: { calories: 100, protein: null, carbs: 12, fat: 2 } },
    };
    const produced = await request("/diet-records/cooking-completions", token, input);
    assert.equal(produced.diet_record, null);
    assert.equal(produced.prepared_meal.remaining_servings, 2);
    assert.equal((await request("/inventory", token))[0].quantity_value, 0.5);
    assert.deepEqual(await dailyRecords(today), []);
    assert.deepEqual(await dailyRecords(tomorrow), []);
    await stop();
    await start();
    const restored = await request("/diet-records/cooking-completions", token, input, 200);
    assert.equal(restored.repeated, true);
    assert.equal(restored.prepared_meal.id, produced.prepared_meal.id);
    assert.equal(restored.diet_record, null);
    const route = `/diet-records/prepared-meals/${restored.prepared_meal.id}/events`;
    const eat = { idempotency_key: randomUUID(), version: restored.prepared_meal.version, type: "eat",
      servings: 0.5, recorded_at: tomorrow, recorded_time: "12:15", meal_type: "午餐" };
    const eaten = await request(route, token, eat);
    assert.equal(eaten.prepared_meal.remaining_servings, 1.5);
    assert.equal(eaten.diet_record.recorded_at, tomorrow);
    assert.equal(eaten.diet_record.recorded_time, "12:15");
    assert.equal(eaten.diet_record.calories, 50);
    assert.equal(eaten.diet_record.carbs, 6);
    assert.equal(eaten.diet_record.protein, null);
    assert.equal((await request(route, token, eat, 200)).diet_record.id, eaten.diet_record.id);
    const discarded = await request(route, token, {
      idempotency_key: randomUUID(), version: eaten.prepared_meal.version, type: "discard",
      servings: 1.5, recorded_at: tomorrow,
    });
    assert.equal(discarded.prepared_meal.remaining_servings, 0);
    assert.equal(discarded.diet_record, null);
    assert.deepEqual(await dailyRecords(today), []);
    assert.deepEqual((await dailyRecords(tomorrow)).map((row: Row) => row.id), [eaten.diet_record.id]);
    const remaining = (await request("/inventory", token))[0];
    assert.equal(remaining.quantity_value, 0.5);
    assert.equal(remaining.version, batch.version + 1);
  });
}
