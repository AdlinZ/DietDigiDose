import { createHash } from "node:crypto";
import { z } from "zod";
import { recipeSubmissionSchema } from "../../validation/schemas.js";
import { RecipesError } from "./errors.js";

const text = z.string().trim().min(1).max(8000);
export const previewSchema = z.object({ text }).strict();
export const draft = z.object({
  title: recipeSubmissionSchema.shape.title,
  ingredients: z.array(z.object({
    name: z.string().trim().min(1).max(100),
    amount: z.string().trim().max(80),
  }).strict()).min(1).max(50),
  steps: z.array(z.string().trim().min(1).max(600)).min(1).max(30),
  serving_size: z.number().int().min(1).max(100).nullable(),
  cook_time: z.number().int().min(1).max(1440).nullable(),
  required_kitchenware: z.array(z.string().trim().min(1).max(60)).max(12),
}).strict();
export const confirmSchema = z.union([
  previewSchema.extend({ confirmed: z.literal(true), draft }),
  z.object({ receipt: z.string().min(1).max(1024), confirmed: z.literal(true), draft }).strict(),
]);
export type Confirmation = z.infer<typeof confirmSchema>;

export function importKey(userId: number, source: string) {
  return userId + "-" + createHash("sha256").update(source.trim().replace(/\s+/gu, " ")).digest("hex");
}

// A deterministic text provider. No network, model, media or tool access.
export function parseRecipeText(source: string) {
  if (/(?:[a-z][\w+.-]*:\/\/|www\.|localhost\b)/iu.test(source)) {
    throw new RecipesError(400, "暂不读取链接，请粘贴有权使用的菜谱正文。");
  }
  const lines = source.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const title = lines.shift()?.replace(/^(?:菜名|标题)[:：]\s*/, "");
  const ingredients = [];
  const steps = [];
  let readingSteps = false;
  let serving_size = null, cook_time = null;
  let required_kitchenware: string[] = [];
  for (let line of lines) {
    if (/^(做法|步骤)[:：]?$|^(做法|步骤)[:：]/.test(line)) {
      readingSteps = true;
      line = line.replace(/^(做法|步骤)[:：]?\s*/, "");
    }
    if (!line) continue;
    if (readingSteps) {
      steps.push(line.replace(/^\d+[、.]\s*/, ""));
      continue;
    }
    const servings = line.match(/^份数[:：]\s*(\d+)\s*份?$/);
    const minutes = line.match(/^用时[:：]\s*(\d+)\s*分钟$/);
    if (servings) serving_size = Number(servings[1]);
    else if (minutes) cook_time = Number(minutes[1]);
    else if (/^厨具[:：]/.test(line)) required_kitchenware = line.slice(3).split(/[，,、]/);
    else if (/^(用时|份数)[:：]/.test(line)) steps.push(line);
    else {
      for (const item of line.replace(/^(食材|材料|用料)[:：]?\s*/, "").split(/[,，、]/)) {
        if (!item.trim()) continue;
        const [name, ...amount] = item.trim().split(/\s+|[:：]/);
        ingredients.push({ name, amount: amount.join(" ").trim() });
      }
    }
  }
  const result = draft.safeParse({ title, ingredients, steps, serving_size, cook_time, required_kitchenware });
  if (!readingSteps || !result.success) throw new RecipesError(400, "未识别完整菜谱，请按示例填写菜名、食材和步骤。");
  return result.data;
}

/** Only race the read-only preview. A commit must never be retried as a new recipe. */
export async function boundedPreview<T>(work: Promise<T>, ms: number, signal: AbortSignal) {
  signal.throwIfAborted();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel: () => void = () => undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      cancel = () => reject(new RecipesError(408, "整理已取消"));
      signal.addEventListener("abort", cancel, { once: true });
      timer = setTimeout(() => reject(new RecipesError(504, "整理超时，请重试")), ms);
    });
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
  }
}
