import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { PreparedMeal } from "@dietdigidose/contracts";

type MealResult = { prepared_meal: PreparedMeal; diet_record: { id: number } | null };

test("Shanghai midnight separates cooking from half a serving eaten and half discarded", async t => {
  const dir = mkdtempSync(path.join(tmpdir(), "ddd-meal-midnight-"));
  Object.assign(process.env, {
    NODE_ENV: "test", APP_TIME_ZONE: "Asia/Shanghai", TZ: "UTC",
    DATABASE_DRIVER: "sqlite", DATABASE_URL: "", DATABASE_PATH: path.join(dir, "fixture.db"),
    ENABLE_DEMO_SEED: "0", MEDIA_LOCAL_ROOT: path.join(dir, "media"),
    JWT_SECRET: randomUUID() + randomUUID(), ADMIN_INITIAL_PASSWORD: "Test1!" + randomUUID(),
  });
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-31T23:59:00+08:00") });
  const { createApp } = await import("../src/app.js");
  const { db } = await import("../src/storage/db.js");
  const app = await createApp();
  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await app.locals.closeRuntime?.();
    if (db.open) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  await once(server, "listening");
  // SQLite defaults have a separate clock. Only override this fixture connection.
  db.function("current_timestamp", () => new Date().toISOString().slice(0, 19).replace("T", " "));
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api/v1";
  let token = "";
  async function request<T>(route: string, body?: object): Promise<T> {
    const response = await fetch(base + route, {
      method: body ? "POST" : "GET", body: body && JSON.stringify(body),
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    });
    assert.equal(response.status, body ? 201 : 200, route);
    return await response.json() as T;
  }
  const account = await request<{ token: string; user: { id: number } }>("/auth/register", {
    username: "跨日试吃员", identifier: "meal-midnight@example.invalid", password: "Test1!" + randomUUID(),
  });
  token = account.token;
  const rows = (sql: string) => db.prepare(sql).all(account.user.id);
  const stock = await request<{ items: { id: number; version: number }[] }>("/inventory/bulk-intake", {
    idempotency_key: randomUUID(), source: "manual", source_reference: "midnight",
    items: [{ food_name: "嫩豆腐", category: "豆制品", quantity: "300g", quantity_value: 300, quantity_unit: "g",
      expiration_date: "2027-01-07", storage_location: "冷藏", source_item_id: "midnight:tofu", confirmed: true, source: "manual" }],
  });
  const [item] = stock.items;
  const checkStock = () => assert.deepEqual(rows("SELECT quantity_value, quantity_unit, version FROM inventory_items WHERE user_id=?"),
    [{ quantity_value: 100, quantity_unit: "g", version: item.version + 1 }]);
  const journal = (day: string) => request<{ id: number; amount: string }[]>("/diet-records?date=" + day);
  const made = await request<MealResult>("/diet-records/cooking-completions", {
    idempotency_key: randomUUID(),
    inventory_consumptions: [{ item_id: item.id, version: item.version, mode: "amount", amount_value: 200, unit: "g" }],
    production: { food_name: "番茄豆腐菌菇汤", produced_servings: 1, eaten_servings: 0, meal_type: "晚餐",
      nutrition_per_serving: { calories: 218 } },
  });
  assert.equal(made.diet_record, null);
  assert.equal(made.prepared_meal.remaining_servings, 1);
  assert.deepEqual(rows("SELECT produced_at FROM prepared_meals WHERE user_id=?"), [{ produced_at: "2026-12-31 15:59:00" }]);
  checkStock();
  assert.deepEqual(await journal("2026-12-31"), []);

  // No explicit event dates. The default must come from Shanghai time, even though UTC is still Dec 31.
  t.mock.timers.tick(120_000);
  assert.deepEqual(await journal("2027-01-01"), []);
  checkStock();
  const event = (type: "eat" | "discard", version: number) =>
    request<MealResult>("/diet-records/prepared-meals/" + made.prepared_meal.id + "/events", {
      idempotency_key: randomUUID(), type, version, servings: 0.5,
    });
  const eaten = await event("eat", made.prepared_meal.version);
  assert.equal(eaten.prepared_meal.remaining_servings, 0.5);
  assert.ok(eaten.diet_record);
  checkStock();
  const discarded = await event("discard", eaten.prepared_meal.version);
  assert.equal(discarded.prepared_meal.remaining_servings, 0);
  assert.equal(discarded.diet_record, null);
  checkStock();
  assert.deepEqual(await journal("2026-12-31"), []);
  assert.deepEqual((await journal("2027-01-01")).map(({ id, amount }) => ({ id, amount })),
    [{ id: eaten.diet_record.id, amount: "0.5份" }]);
  assert.deepEqual(rows(`SELECT action, quantity_before, quantity_after FROM inventory_change_logs
    WHERE user_id=? AND action='consume_partial'`), [
    { action: "consume_partial", quantity_before: 300, quantity_after: 100 },
  ]);
  assert.deepEqual(rows(`SELECT event_type, servings, recorded_at, diet_record_id
    FROM prepared_meal_events WHERE user_id=? ORDER BY rowid`), [
    { event_type: "eat", servings: 0.5, recorded_at: "2027-01-01", diet_record_id: eaten.diet_record.id },
    { event_type: "discard", servings: 0.5, recorded_at: "2027-01-01", diet_record_id: null },
  ]);
});
