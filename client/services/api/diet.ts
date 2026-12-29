import type { MealProduction, PreparedMeal, PreparedMealEventInput } from "@dietdigidose/contracts";
import { invalidateDietRecordLists } from "./cache";
import { requestJson, type ApiFetch } from "./client";
import type { DietRecord } from "./types";

export type DietRecordInput = Omit<DietRecord, "id" | "prepared_meal_id" | "household_meal_id"> & { idempotency_key?: string };

export const dietApi = {
  invalidateLists: invalidateDietRecordLists,
  list: (apiFetch: ApiFetch, date?: string) => requestJson<DietRecord[]>(apiFetch, `/api/v1/diet-records${date ? `?date=${encodeURIComponent(date)}` : ""}`),
  create: (apiFetch: ApiFetch, input: DietRecordInput) => requestJson<DietRecord & {repeated?:boolean}>(apiFetch, "/api/v1/diet-records", {
    method: "POST", body: JSON.stringify(input),
  }),
  completeCooking: (apiFetch: ApiFetch, input: {
    idempotency_key: string;
    recipe_id?: number | null;
    recommendation_start_event_id?: string;
    inventory_item_ids?: number[];
    inventory_consumptions?: Array<{
      item_id: number;
      version: number;
      mode: "amount" | "all";
      amount_value?: number;
      unit?: string;
    }>;
    diet_record?: DietRecordInput;
    production?: MealProduction;
  }) => requestJson<{ diet_record: DietRecord | null; prepared_meal?: PreparedMeal; consumed_inventory_item_ids: number[]; repeated: boolean }>(
    apiFetch,
    "/api/v1/diet-records/cooking-completions",
    { method: "POST", body: JSON.stringify(input) },
  ),
  preparedMeals: (apiFetch: ApiFetch, options: Pick<RequestInit, "cache"> = {}) =>
    requestJson<PreparedMeal[]>(apiFetch, "/api/v1/diet-records/prepared-meals", options),
  mealEvent: (apiFetch: ApiFetch, id: string, input: PreparedMealEventInput) => requestJson<{ prepared_meal: PreparedMeal; diet_record: DietRecord | null; repeated: boolean }>(apiFetch, `/api/v1/diet-records/prepared-meals/${encodeURIComponent(id)}/events`, { method: "POST", body: JSON.stringify(input) }),
  correctPortion: (apiFetch: ApiFetch, id: number, servings: number, expected_servings: number) =>
    requestJson<DietRecord>(apiFetch, `/api/v1/diet-records/${id}/portion`, {
      method: "PUT", body: JSON.stringify({ servings, expected_servings }),
    }),
  update: (apiFetch: ApiFetch, id: number, input: Omit<DietRecordInput, "idempotency_key">) =>
    requestJson<DietRecord>(apiFetch, `/api/v1/diet-records/${id}`, { method: "PUT", body: JSON.stringify(input) }),
  remove: (apiFetch: ApiFetch, id: number, mode?: "undo_eating" | "delete_intake") => requestJson<{ message: string }>(apiFetch, `/api/v1/diet-records/${id}${mode ? `?mode=${mode}` : ""}`, { method: "DELETE" }),
};
