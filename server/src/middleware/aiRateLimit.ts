import type { AuthRequest } from "./auth.js";
import { sharedRateLimit } from "./sharedRateLimit.js";

export const aiRateLimit = sharedRateLimit({
  namespace: "ai-user",
  limit: Math.max(1, Number(process.env.AI_RATE_LIMIT) || 30),
  windowMs: 15 * 60 * 1000,
  key: (req) => String((req as AuthRequest).userId || "unknown"),
  message: "AI 请求过于频繁，请稍后重试",
  code: "AI_RATE_LIMITED",
});
