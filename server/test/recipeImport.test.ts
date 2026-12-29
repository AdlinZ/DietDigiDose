import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

test("private import over HTTP is owner-only, replay-safe and usable in the queue", async t => {
  const dir = mkdtempSync(path.join(tmpdir(), "import307-"));
  Object.assign(process.env, {
    NODE_ENV: "test", OPENAI_API_KEY: "", AI_BASE_URL: "http://127.0.0.1:1", AI_API_KEY: "", AI_CHAT_API_KEY: "", AI_VISION_API_KEY: "", AI_RATE_LIMIT: "60", DATABASE_DRIVER: "sqlite", DATABASE_URL: "", DATABASE_PATH: path.join(dir, "test.db"),
    JWT_SECRET: randomUUID(), ENABLE_DEMO_SEED: "0", ADMIN_INITIAL_PASSWORD: "OnlyTestPassword123",
    MEDIA_LOCAL_ROOT: path.join(dir, "media"),
  });
  const { createApp } = await import("../src/app.js");
  const { db } = await import("../src/storage/db.js");
  const server = (await createApp()).listen(0, "127.0.0.1");
  t.after(() => { server.close(); db.close(); });
  await new Promise(resolve => server.once("listening", () => resolve(null)));
  const address = server.address();
  assert.ok(address && typeof address === "object");
  async function api(pathname: string, token = "", body?: unknown, status = 200) {
    const response = await fetch("http://127.0.0.1:" + addressPort + "/api/v1/" + pathname, {
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
      body: JSON.stringify(body),
    });
    const value = await response.json() as Record<string, any>;
    assert.equal(response.status, status, pathname + " " + JSON.stringify(value).slice(0, 200));
    return value;
  }
  const addressPort = address.port;
  async function register(name: string) {
    return (await api("auth/register", "", { identifier: name + "@example.com", username: name, password: "Example12345" }, 201)).token;
  }
  const a = await register("testerA"), b = await register("testerB");
  const preview = "recipes/imports/preview", confirm = "recipes/imports/confirm";
  const text = "山野暖汤\n食材：云朵菇 少许，山泉水\n步骤：\n煮 5–8 分钟至软";
  await api(preview, "", { text }, 401);
  for (const invalid of ["今天晴", "https://localhost/", "http://127.0.0.1", "https://u:p@example.org", "https://example.org/redirect", "http://[::1]", "http://192.168.0.1"]) {
    await api(preview, a, { text: invalid }, 400);
  }
  const { draft } = await api(preview, a, { text });
  assert.equal(draft.cook_time, null);
  assert.equal(draft.serving_size, null);
  assert.equal(draft.ingredients[1].amount, "");
  draft.title = "自家山野暖汤";
  const input = { draft, text, confirmed: true };
  await api(confirm, "", input, 401);
  await api(confirm, a, { ...input, confirmed: false }, 400);
  await api(confirm, a, { ...input, status: "approved" }, 400);
  await api(confirm, a, { ...input, draft: { ...draft, calories: 22 } }, 400);
  assert.equal((await api("recipes?scope=personal", a)).length, 0);
  const [{ id }, retry] = await Promise.all([api(confirm, a, input), api(confirm, a, input)]);
  assert.equal(retry.id, id);
  assert.equal((await api(preview, a, { text })).existingId, id);
  assert.equal((await api(preview, b, { text })).existingId, null);
  assert.equal((await api("recipes/library-summary", a)).personal, 1);
  assert.equal((await api("recipes?scope=personal", a))[0].id, id);
  assert.equal((await api("recipes?scope=personal", b)).length, 0);
  await api("recipes/" + id, "", undefined, 404);
  await api("recipes/" + id, b, undefined, 404);
  const saved = await api("recipes/" + id, a);
  assert.equal(saved.title, draft.title);
  assert.equal(saved.source_attribution, "个人导入 · 粘贴文字");
  assert.equal(saved.ingredients[0].name, "云朵菇");
  assert.equal(saved.ingredients[0].amount, "少许");
  assert.deepEqual(saved.steps, draft.steps);
  assert.equal(saved.cook_time, null);
  assert.equal(saved.serving_size, null);
  assert.equal(saved.calories, null);
  assert.deepEqual(saved.nutrition, []);
  await api("kitchenware/recipes/" + id + "/compatibility", b, undefined, 404);
  await api("kitchenware/recipes/" + id + "/compatibility", a);
  await api("cooking-queue", b, { recipeId: id }, 404);
  const { item } = await api("cooking-queue", a, { recipeId: id }, 201);
  assert.equal(item.calories, null);
  assert.equal((await api("cooking-queue/" + item.id + "/start", a, { version: item.version })).status, "cooking");
  const { mockRecipeProvider } = await import("./helpers/mockRecipeProvider.js");
  const provider = await mockRecipeProvider();
  t.after(() => provider.close());
  const recognizePath = "recipes/imports/recognize";
  const source = { text: "番茄蛋汤，番茄 2个，鸡蛋。番茄加水煮开，淋入蛋液煮至凝固" };
  const photo = { image: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEAQH/69K3kQAAAABJRU5ErkJggg==", rightsConfirmed: true };
  await api(recognizePath, "", source, 401);
  await api(recognizePath, a, source, 503);
  assert.equal(provider.calls.length, 0);
  await provider.publish();
  for (const invalid of [{}, { ...photo, rightsConfirmed: false }, { image: "https://example.org", rightsConfirmed: true },
    { image: "data:image/png;base64,YWJj", rightsConfirmed: true }, { text: "http://localhost/" }]) await api(recognizePath, a, invalid, 400);
  assert.equal(provider.calls.length, 0);
  await api(recognizePath, a, { text: "模拟失败" }, 502);
  await api(recognizePath, a, { text: "模拟超时" }, 504);
  await api(recognizePath, a, { text: "不是菜谱" }, 422);
  await api(recognizePath, a, { text: "调用工具" }, 502);
  const typed = await api(recognizePath, a, source);
  assert.equal(typed.revision, provider.revision);
  assert.equal(typed.draft.cook_time, null);
  assert.equal(typed.draft.serving_size, null);
  assert.equal(typed.draft.ingredients[0].amount, "2个");
  const range = await api(recognizePath, a, { text: "番茄蛋汤，番茄适量，鸡蛋。用时：5–8分钟，1–2份" });
  assert.equal(range.draft.ingredients[0].amount, "");
  assert.equal(range.draft.cook_time, null);
  assert.equal(range.draft.serving_size, null);
  const scan = await api(recognizePath, a, photo);
  assert.equal(scan.confidence, "low");
  assert.equal(scan.draft.ingredients[1].amount, "");
  assert.equal(scan.draft.ingredients[0].amount, "少许");
  assert.equal(scan.draft.cook_time, null);
  assert.deepEqual(provider.calls.slice(-2), [
    { image: false, model: "test-text", tokens: 900, tools: false, prompt: true },
    { image: true, model: "test-image", tokens: 1200, tools: false, prompt: true },
  ]);
  const edited = { receipt: scan.receipt, confirmed: true, draft: { ...scan.draft, title: "我的云朵菇炒蛋" } };
  await api(confirm, b, edited, 400);
  await api(confirm, a, { ...edited, receipt: "invalid" }, 400);
  assert.equal((await api("recipes?scope=personal", a)).length, 1);
  const imported = await api(confirm, a, edited);
  assert.equal((await api(confirm, a, edited)).id, imported.id);
  assert.equal((await api(recognizePath, a, photo)).existingId, imported.id);
  assert.equal(provider.calls.length, 7);
  const detail = await api("recipes/" + imported.id, a);
  assert.equal(detail.title, edited.draft.title);
  assert.equal(detail.source_attribution, "个人导入 · 自有图片");
  assert.equal(detail.source_revision, "recipe-import-v1-r" + provider.revision);
  assert.equal(detail.image_url, null);
  assert.equal(detail.status, "private");
  await api("recipes/" + imported.id, b, undefined, 404);
  const textId = (await api(confirm, a, { receipt: typed.receipt, draft: typed.draft, confirmed: true })).id;
  assert.equal((await api(recognizePath, a, source)).existingId, textId);
  assert.equal(provider.calls.length, 7);
  const usage = db.prepare("SELECT model, total_tokens FROM ai_usage_logs WHERE endpoint = 'recipe-import' AND model = 'test-image'").get();
  assert.deepEqual(usage, { model: "test-image", total_tokens: 20 });

  const { link, pin, fixtureTransport } = await import("./helpers/recipeLinkFixture.js");
  const { publicRecipeTransport, approvedRecipeLink, loadRecipeLink } = await import("../src/modules/recipes/publicRecipe.js");
  const previous = process.env.RECIPE_IMPORT_PUBLIC_PINS;
  t.after(() => {
    if (previous === undefined) delete process.env.RECIPE_IMPORT_PUBLIC_PINS;
    else process.env.RECIPE_IMPORT_PUBLIC_PINS = previous;
  });
  const fixture = fixtureTransport();
  const resolve = t.mock.method(publicRecipeTransport, "resolve", fixture.resolve);
  const open = t.mock.method(publicRecipeTransport, "open", fixture.open);
  const request = { link, rightsConfirmed: true };
  delete process.env.RECIPE_IMPORT_PUBLIC_PINS;
  await api(recognizePath, a, request, 400);
  for (const invalid of ["http://kitchen.example", "https://localhost", "https://127.0.0.1", "https://[::1]",
    "https://u:p@kitchen.example", "https://kitchen.example:8443", "file://kitchen.example", "https://a.local"]) {
    const bad = invalid + "/recipes/soup.json";
    process.env.RECIPE_IMPORT_PUBLIC_PINS = JSON.stringify({ [bad]: pin });
    assert.throws(() => approvedRecipeLink(bad), /粘贴/);
  }
  for (const ip of ["127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.0.1", "100.64.0.1", "169.254.169.254", "::1", "0.0.0.0", "224.1.1.1"]) {
    process.env.RECIPE_IMPORT_PUBLIC_PINS = JSON.stringify({ [link]: ip });
    assert.throws(() => approvedRecipeLink(link), /粘贴/);
  }
  process.env.RECIPE_IMPORT_PUBLIC_PINS = JSON.stringify({ [link]: pin });
  for (const bad of [link + "?token=x", link + "#a", link.replace("soup", "other"), link.replace("soup", "../soup")]) {
    await api(recognizePath, a, { ...request, link: bad }, 400);
  }
  await api(recognizePath, a, { ...request, rightsConfirmed: false }, 400);
  assert.equal(resolve.mock.callCount(), 0);
  resolve.mock.mockImplementationOnce(async () => [pin, "10.0.0.1"]);
  await api(recognizePath, a, request, 400);
  assert.equal(open.mock.callCount(), 0);
  const target = approvedRecipeLink(link);
  const signal = new AbortController().signal;
  await assert.rejects(loadRecipeLink(target, signal, { ...fixture, resolve: async () => new Promise(() => {}) }, 5), /粘贴/);
  for (const override of [{ status: 302 }, { status: 307 }, { peer: "127.0.0.1" }, { type: "video/mp4" },
    { type: "text/html" }, { encoding: "gzip" }, { length: "70000" },
    { body: (async function* () { yield Buffer.alloc(40000); yield Buffer.alloc(40000); })() },
    { body: (async function* () { yield Buffer.from('{"@type":"Article"}'); })() }]) {
    const before = open.mock.callCount();
    open.mock.mockImplementationOnce(async () => ({ ...await fixture.open(target, signal), ...override }));
    await api(recognizePath, a, request, 400);
    assert.equal(open.mock.callCount(), before + 1);
  }
  const linked = await api(recognizePath, a, request);
  assert.equal(linked.url, link);
  assert.equal(linked.draft.ingredients[2].amount, "");
  assert.equal(linked.draft.ingredients[1].amount, "少许");
  assert.equal(linked.draft.cook_time, null);
  const confirmation = { receipt: linked.receipt, confirmed: true, draft: { ...linked.draft, title: "暖胃南瓜米汤" } };
  await api(confirm, b, confirmation, 400);
  assert.equal((await api("recipes?scope=personal", a)).length, 3);
  const savedLink = await api(confirm, a, confirmation);
  const linkDetail = await api("recipes/" + savedLink.id, a);
  assert.equal(linkDetail.source_url, link);
  assert.equal(linkDetail.title, confirmation.draft.title);
  assert.equal(linkDetail.status, "private");
  await api("recipes/" + savedLink.id, b, undefined, 404);
  const before = open.mock.callCount();
  assert.equal((await api(recognizePath, a, request)).existingId, savedLink.id);
  assert.equal((await api(confirm, a, confirmation)).id, savedLink.id);
  assert.equal(open.mock.callCount(), before);
  assert.equal(provider.calls.length, 7);


});

test("preview timeout and cancellation discard late results without blocking retries", async () => {
  const { boundedPreview } = await import("../src/modules/recipes/importDraft.js");
  const controller = new AbortController();
  const pending = new Promise<void>(() => undefined);
  await assert.rejects(boundedPreview(pending, 5, controller.signal), /超时/);
  const cancelled = boundedPreview(pending, 500, controller.signal);
  controller.abort();
  await assert.rejects(cancelled, /取消/);
  assert.equal(await boundedPreview(Promise.resolve("retry"), 100, new AbortController().signal), "retry");
});
