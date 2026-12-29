import { z } from "zod";

export const TASK_POLICY_KEY = "AI_TASK_POLICY";
const guidance = z.string().trim().max(3000).default("");
export const taskPolicySchema = z.object({
  ttsModel: z.string().trim().max(200).default(""),
  mealPhotoMinConfidence: z.number().min(0).max(1).default(0.65),
  mealPhotoOutput: z.enum(["estimate", "name_only"]).default("estimate"),
  mealPhotoGuidance: guidance,
  receiptGuidance: guidance,
  inventoryPhotoGuidance: guidance,
  chatPhotoGuidance: guidance,
}).strict();
export type AITaskPolicy = z.infer<typeof taskPolicySchema>;

export function readTaskPolicy(raw?: string): AITaskPolicy {
  return taskPolicySchema.parse(raw ? JSON.parse(raw) : {});
}

export function applyMealPhotoPolicy<T extends object>(result: T, policy: AITaskPolicy) {
  return {
    ...result,
    ...(policy.mealPhotoOutput === "name_only" ? {
      estimatedWeightGrams: null, calories: null, proteinGrams: null, carbsGrams: null, fatGrams: null,
    } : {}),
    minimumConfidence: policy.mealPhotoMinConfidence,
    outputMode: policy.mealPhotoOutput,
  };
}
