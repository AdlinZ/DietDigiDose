import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { isIPv4 } from "node:net";
import { z } from "zod";
import { RecipesError } from "./errors.js";
import { draft } from "./importDraft.js";

const limit = 64 * 1024;
const fallback = "该链接未开放或无法读取，请粘贴有权使用的菜谱正文";
const unavailable = () => new RecipesError(400, fallback, "RECIPE_LINK_UNAVAILABLE");

// Only exact administrator-approved public recipe documents. No user-controlled
// paths, ports, queries, credentials, URL canonicalization or wildcard hosts.
export function approvedRecipeLink(raw: string) {
  if (raw.length > 384 || !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\/recipes\/[a-z0-9_-]{1,96}\.json$/.test(raw)) throw unavailable();
  const url = new URL(raw);
  if (url.href !== raw || url.hostname.length > 253 || /\.(?:localhost|local|internal|home|lan|arpa|onion|corp|invalid)$/.test(url.hostname)) throw unavailable();
  let pins: unknown;
  try { pins = JSON.parse(process.env.RECIPE_IMPORT_PUBLIC_PINS || "{}"); } catch { throw unavailable(); }
  if (!pins || typeof pins !== "object" || !Object.hasOwn(pins, raw)) throw unavailable();
  const address = (pins as Record<string, unknown>)[raw];
  if (typeof address !== "string" || !isIPv4(address)) throw unavailable();
  const [a, b, c] = address.split(".").map(Number);
  if ([0, 10, 127].includes(a) || a >= 224 || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && [0, 31, 52, 88, 168, 175].includes(b))
    || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100)))
    || (a === 203 && b === 0 && c === 113) || address === "168.63.129.16") throw unavailable();
  return { url, address };
}

type Target = ReturnType<typeof approvedRecipeLink>;
type Reply = {
  status: number; type?: string; encoding?: string; length?: string; peer?: string;
  body: AsyncIterable<Uint8Array>; close: () => void;
};
export type RecipeTransport = {
  resolve: (host: string) => Promise<string[]>;
  open: (target: Target, signal: AbortSignal) => Promise<Reply>;
};

export const publicRecipeTransport: RecipeTransport = {
  async resolve(host) {
    return (await lookup(host, { all: true })).map(record => record.address);
  },
  open({ url, address }, signal) {
    return new Promise((resolve, reject) => {
      // Connect to the literal pin, preserving the approved name for TLS and Host.
      // Fresh socket, no proxy, ambient cookies, auth, decompression or redirect handling.
      const req = request({
        hostname: address, servername: url.hostname, family: 4, port: 443,
        method: "GET", path: url.pathname, rejectUnauthorized: true, agent: false,
        signal, maxHeaderSize: 8192,
        headers: { Host: url.hostname, Accept: "application/ld+json, application/json", "Accept-Encoding": "identity" },
      }, response => resolve({
        status: response.statusCode ?? 0, peer: response.socket.remoteAddress,
        type: response.headers["content-type"], length: response.headers["content-length"],
        encoding: response.headers["content-encoding"], body: response, close: () => response.destroy(),
      }));
      req.once("error", reject);
      req.end();
    });
  },
};

const line = z.string().trim().min(1).max(600).refine(value => !/[<>\u0000-\u001f]|:\/\//.test(value));
const recipeSchema = z.object({
  "@context": z.literal("https://schema.org"), "@type": z.literal("Recipe"),
  name: line, recipeIngredient: z.array(line).min(1).max(50),
  recipeInstructions: z.array(z.union([line, z.object({ "@type": z.literal("HowToStep"), text: line })])).min(1).max(30),
});
// Only a direct Recipe, never crawl a context, media, or nested URL.
async function readRecipe(target: Target, signal: AbortSignal, transport: RecipeTransport) {
  const answers = await transport.resolve(target.url.hostname);
  signal.throwIfAborted();
  if (!answers.length || answers.some(ip => ip !== target.address)) throw unavailable();
  const reply = await transport.open(target, signal);
  try {
    if (reply.status !== 200 || reply.peer !== target.address ||
      !/^application\/(?:ld\+)?json(?:\s*;\s*charset=utf-8)?$/i.test(reply.type || "") ||
      (reply.encoding && reply.encoding !== "identity") || (reply.length && Number(reply.length) > limit)) throw unavailable();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of reply.body) {
      signal.throwIfAborted();
      size += chunk.byteLength;
      if (size > limit) throw unavailable();
      chunks.push(chunk);
    }
    const data = recipeSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))));
    return draft.parse({
      title: data.name,
      ingredients: data.recipeIngredient.map(item => {
        const [name, ...amount] = item.split(/[:：]/);
        return { name, amount: amount.join("：") };
      }),
      steps: data.recipeInstructions.map(step => typeof step === "string" ? step : step.text),
      serving_size: null, cook_time: null, required_kitchenware: [],
    });
  } finally { reply.close(); }
}

export async function loadRecipeLink(target: Target, cancelled: AbortSignal, transport = publicRecipeTransport, timeoutMs = 4500) {
  const signal = AbortSignal.any([cancelled, AbortSignal.timeout(timeoutMs)]);
  let abort = () => {};
  try {
    signal.throwIfAborted();
    const stopped = new Promise<never>((_, reject) => {
      abort = () => reject(unavailable());
      signal.addEventListener("abort", abort, { once: true });
    });
    return await Promise.race([readRecipe(target, signal, transport), stopped]);
  } catch {
    throw unavailable();
  } finally { signal.removeEventListener("abort", abort); }
}
