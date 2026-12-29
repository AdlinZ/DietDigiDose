import { createServer } from "node:http";
import { once } from "node:events";
import { legacyResourceDocument } from "../../src/modules/aiRuntime/resources.js";
import { aiRuntimeService } from "../../src/modules/aiRuntime/runtime.js";

export async function mockRecipeProvider() {
  if (process.env.NODE_ENV !== "test" || process.env.DATABASE_DRIVER !== "sqlite") throw new Error("Test SQLite only");
  const calls: Array<{ model: string; tokens: number; image: boolean; tools: boolean; prompt: boolean }> = [];
  const server = createServer(async (req, res) => {
    if (req.url !== "/v1/chat/completions" || req.headers.authorization !== "Bearer synthetic-only") {
      res.writeHead(403).end(); return;
    }
    let raw = "";
    req.setEncoding("utf8");
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const input = body.messages.at(-1).content;
    const image = Array.isArray(input) && input[1]?.image_url?.url?.startsWith("data:image/png;base64,");
    calls.push({ image, model: body.model, tokens: body.max_tokens, tools: !!body.tools,
      prompt: body.messages[0].content.includes("307-test-policy") });
    if (input === "模拟失败") { res.writeHead(503).end("private response"); return; }
    if (input === "模拟超时") { setTimeout(() => res.end(), 1800); return; }
    const draft = image ? {
      title: "云朵菇炒蛋", ingredients: [{ name: "云朵菇", amount: "少许" }, { name: "鸡蛋", amount: "3个" }],
      steps: ["炒熟鸡蛋，盛出备用", "云朵菇炒软，加入鸡蛋翻匀"], serving_size: 2, cook_time: 15, required_kitchenware: ["炒锅"],
    } : {
      title: "番茄蛋汤", ingredients: [{ name: "番茄", amount: "2个" }, { name: "鸡蛋", amount: "" }],
      steps: ["番茄加水煮开", "淋入蛋液煮至凝固"], serving_size: 2, cook_time: 8, required_kitchenware: [],
    };
    const message = input === "调用工具" ? { tool_calls: [{ function: { name: "record_diet_meal", arguments: "{}" } }] }
      : { content: JSON.stringify(input === "不是菜谱" ? { confidence: "none" } : { confidence: image ? "low" : "high", draft }) };
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ model: body.model, choices: [{ message }], usage: { prompt_tokens: 8, completion_tokens: 12 } }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error();
  const runtime = aiRuntimeService();
  const original = legacyResourceDocument();
  const draft = await runtime.saveResourceConfiguration({ ...original,
    services: { ...original.services, recipe: { resourceId: "fixture", model: "test-text" },
      vision: { resourceId: "fixture", model: "test-image" } },
    resources: [...original.resources, { id: "fixture", kind: "connection", protocol: "openai-compatible",
      name: "Synthetic fixture", baseUrl: "http://127.0.0.1:" + address.port + "/v1",
      models: [{ id: "test-text", capabilities: ["chat"] }, { id: "test-image", capabilities: ["vision"] }],
      credential: { action: "replace", value: "synthetic-only" } }],
  });
  await runtime.saveValidatedSettings([
    { key: "AI_SYSTEM_PROMPT", value: "307-test-policy" },
    { key: "AI_RUNTIME_POLICY", value: JSON.stringify({ maxModelCalls: 1, main: { maxTokens: 900, timeoutMs: 1000 }, vision: { maxTokens: 1200, timeoutMs: 3000 } }) },
  ], await runtime.draftSettings(), draft.revision);
  const { revision } = await runtime.draftSettingsSnapshot();
  const publish = async () => { await runtime.testDraft(revision); await runtime.publishDraft(revision); };
  return { calls, revision, publish, close() { server.closeAllConnections(); server.close(); } };
}
