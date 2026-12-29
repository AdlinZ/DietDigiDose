import { randomInt } from "node:crypto";
import { deflateSync } from "node:zlib";
import { thinkingParameters, type ModelPolicy } from "./policy.js";
import { fetchWithTimeout } from "../../utils/fetchWithTimeout.js";

const colors = [
  ["red", 231, 33, 35], ["blue", 29, 80, 229], ["green", 20, 158, 51],
  ["yellow", 255, 225, 35], ["purple", 136, 49, 181], ["black", 6, 6, 6],
] as const;

function pngChunk(type: string, data: Buffer) {
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  let crc = 0xffffffff;
  for (const byte of body) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  const length = Buffer.alloc(4), checksum = Buffer.alloc(4);
  length.writeUInt32BE(data.length); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, body, checksum]);
}

function syntheticVisionChallenge() {
  const available = [...colors];
  const bands = Array.from({ length: 4 }, () => available.splice(randomInt(available.length), 1)[0]);
  const width = 256, height = 96, stride = 1 + width * 3;
  const pixels = Buffer.alloc(height * stride), header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  for (let x = 0; x < width; x++) {
    const [, r, g, b] = bands[Math.floor(x / 64)];
    const offset = 1 + x * 3;
    pixels[offset] = r; pixels[offset + 1] = g; pixels[offset + 2] = b;
  }
  for (let y = 1; y < height; y++) pixels.copy(pixels, y * stride, 0, stride);
  const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(pixels)), pngChunk("IEND", Buffer.alloc(0))]);
  return { dataUrl: "data:image/png;base64," + png.toString("base64"), answer: bands.map(([color]) => color).join(",") };
}

export async function testVisionConnection(config: { apiKey: string; baseUrl: string; model: string }, policy: ModelPolicy, signal: AbortSignal) {
  const { dataUrl, answer } = syntheticVisionChallenge();
  const baseUrl = config.baseUrl.replace(/\/$/, "");
  const clock = Date.now();
  const response = await fetchWithTimeout(baseUrl + "/chat/completions", {
    method: "POST",
    signal: AbortSignal.any([signal, AbortSignal.timeout(Math.min(policy.timeoutMs, 20_000))]),
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + config.apiKey },
    body: JSON.stringify({
      model: config.model,
      messages: [{ role: "user", content: [
        { type: "text", text: "Identify the four vertical bands in the attached image from left to right. Choose from red, blue, green, yellow, purple, black. Return only the four English color names separated by commas." },
        { type: "image_url", image_url: { url: dataUrl } },
      ] }],
      max_tokens: policy.maxTokens,
      ...thinkingParameters(baseUrl, config.model, policy),
    }),
  });
  if (!response.ok) throw new Error("Vision probe unavailable");
  const result = await response.json() as { choices?: Array<{ message?: { content?: unknown } }> };
  const text = result.choices?.[0]?.message?.content;
  if (typeof text !== "string" || text.trim().toLowerCase().replace(/\s+/g, "") !== answer) {
    throw new Error("Vision probe image did not match");
  }
  return { latencyMs: Date.now() - clock };
}
