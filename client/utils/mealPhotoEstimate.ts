export const MEAL_PHOTO_UNCLEAR = "这张照片没能可靠识别出餐食。可以换一张清晰照片，或手动记录。";

export function readMealPhotoEstimate(data: unknown) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const value = data as Record<string, unknown>;
  const foodName = typeof value.foodName === "string" ? value.foodName.trim() : "";
  const confidence = value.confidence;
  const threshold = typeof value.minimumConfidence === "number" && Number.isFinite(value.minimumConfidence)
    && value.minimumConfidence >= 0 && value.minimumConfidence <= 1 ? value.minimumConfidence : 0.65;
  if (!foodName || typeof confidence !== "number" || !Number.isFinite(confidence)
    || confidence < threshold || confidence > 1) return null;

  const number = (input: unknown, max: number, positive = false) =>
    typeof input === "number" && Number.isFinite(input) && input <= max && (positive ? input > 0 : input >= 0)
      ? input : null;
  return {
    foodName,
    nameOnly: value.outputMode === "name_only",
    estimatedWeightGrams: number(value.estimatedWeightGrams, 20_000, true),
    calories: number(value.calories, 100_000),
    proteinGrams: number(value.proteinGrams, 10_000),
    carbsGrams: number(value.carbsGrams, 10_000),
    fatGrams: number(value.fatGrams, 10_000),
  };
}
