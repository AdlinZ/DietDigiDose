import type { PreparedMeal } from "@dietdigidose/contracts";
import type { CookingQueueItem, MealPlan } from "@/services/api";
import type { DirectCookingResume } from "@/utils/cookingProgress";
import type { ShoppingItem } from "@/utils/shoppingList";
import { resolvePreparedNames } from "@/utils/ingredients";

const statusLabel = {
  waiting: "待安排", preparing: "备料中", ready: "可开火", cooking: "烹饪中", completed: "已完成", cancelled: "已取消",
} as const;
const priority = { cooking: 0, ready: 1, preparing: 2, waiting: 3, completed: 4, cancelled: 5 } as const;
const mealOrder: Record<string, number> = { 早餐: 0, 午餐: 1, 晚餐: 2, 加餐: 3, breakfast: 0, lunch: 1, dinner: 2, snack: 3 };

export function summarizePreparation(data: {
  queue?: CookingQueueItem[];
  direct?: DirectCookingResume | null;
  prepared?: PreparedMeal[];
  shopping?: ShoppingItem[];
  plans?: MealPlan[];
}, today: string) {
  const queue = (data.queue ?? []).filter(item => item.status !== "completed" && item.status !== "cancelled")
    .sort((a, b) => priority[a.status] - priority[b.status] || a.position - b.position);
  const direct = data.direct && !queue.some(item => item.recipeId === data.direct?.recipeId && item.status === "cooking") ? data.direct : null;
  const next = queue[0];
  let prep: { completed: number; total: number; percent: number } | null = null;
  if (next?.ingredients.length && next.recipeAvailable) {
    const names = resolvePreparedNames(next.ingredients, next.preparedIngredientNames);
    const total = next.ingredients.length;
    const completed = next.ingredients.filter(item => names.has(item.name)).length;
    prep = { completed, total, percent: Math.round(completed / total * 100) };
  }
  const ready = (data.prepared ?? []).filter(item => Number.isFinite(item.remaining_servings) && item.remaining_servings > 0);
  const pendingShopping = (data.shopping ?? []).filter(item => !item.checked);
  const currentPlans = (data.plans ?? []).filter(plan => !plan.archived && plan.undoState !== "undone" && (plan.status === "active" || plan.status === "draft"));
  const nextMeals = currentPlans.filter(plan => plan.status === "active")
    .flatMap(plan => plan.items)
    .filter(item => item.plannedDate >= today && item.status !== "completed" && item.status !== "skipped")
    .sort((a, b) => a.plannedDate.localeCompare(b.plannedDate) || (mealOrder[a.mealType] ?? 4) - (mealOrder[b.mealType] ?? 4))
    .slice(0, 2);
  return { queue, direct, ready, pendingShopping, currentPlans, nextMeals, prep, queueStatus: next ? statusLabel[next.status] : "",
    hasWork: Boolean(queue.length || direct || ready.length || pendingShopping.length || currentPlans.length) };
}
