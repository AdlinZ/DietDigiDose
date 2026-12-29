import { normalizeIngredientName } from "@/utils/ingredients";

export function recipeDefaultServings(recipe: { serving_size?: number | null }): number | undefined {
  return typeof recipe.serving_size === "number" && Number.isFinite(recipe.serving_size) && recipe.serving_size > 0
    ? recipe.serving_size : undefined;
}

/** Only explicit advance-prep text, never infer from a usual cooking step. */
export function advancePrepSteps(steps: string[]) {
  return steps.filter(step => {
    const text = step.normalize("NFKC");
    return /(?:提前|预先|事先|隔夜|前一晚|前一天).{0,28}(?:腌制|腌渍|腌|解冻|静置|浸泡|冷藏|醒发|醒面)|(?:腌制|腌渍|解冻|静置|浸泡|醒发|醒面).{0,20}(?:提前|预先|事先|隔夜|前一晚|前一天)/u.test(text) &&
      !/无需|不必|不用|不需要|不要|避免|如需|如果|可选/u.test(text);
  });
}

export function cookingIngredientKey(item: {name:string; amount:string}, index: number) {
  return JSON.stringify([index,item.name,item.amount]);
}

/** Conservative literal/alias association; use recipe amounts only as a reference, not step dosage. */
export function stepIngredientIndexes(step: string, rows: Array<{ name: string }>): number[] {
  const text = normalizeIngredientName(step);
  const names = rows.map(row => normalizeIngredientName(row.name));
  return names.flatMap((name,index) => {
    if (!name || !text.includes(name)) return [];
    const longer = names.filter(other => other.length > name.length && other.includes(name) && text.includes(other));
    if (longer.some(other => !text.replaceAll(other, "").includes(name))) return [];
    // Multiple rows with the same name/group cannot be assigned to a single step safely.
    if (names.filter(other => other === name).length > 1) return [];
    return [index];
  });
}
