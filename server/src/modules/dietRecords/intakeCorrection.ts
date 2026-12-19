import type { PreparedMeal, PreparedMealAllocation } from "@dietdigidose/contracts";
import { InventoryQuantityError } from "../../services/inventoryQuantity.js";
import { prepareEating } from "../households/eating.js";
import { HouseholdsError } from "../households/errors.js";
import { restoredAllocation } from "../mealAllocations/model.js";
import { mealConsumptionRecord, roundServings, undoMealIntake, undoHouseholdMealIntake } from "./preparedMeals.js";

type Row = Record<string, unknown>;
export type PortionCorrection = { servings: number; expected_servings: number };
type Correction = { servings: number; version: number; reservedUsed?: number; allocation?: PreparedMealAllocation | null };

const receipt = (event: Row) => (typeof event.result_json === "string" ? JSON.parse(event.result_json) : event.result_json) as Row;
export function conflict(message = "食用记录已变化，请刷新后重试") {
  return new InventoryQuantityError("PREPARED_MEAL_CORRECTION_CONFLICT", message);
}
export function effectiveIntake(event: Row) {
  const saved = receipt(event);
  const correction = saved.portion_correction as Correction | undefined;
  return {
    ...event,
    servings: Number(correction?.servings ?? event.servings),
    reserved_servings_used: Number(correction?.reservedUsed ?? event.reserved_servings_used ?? 0),
    result_json: correction ? {
      ...saved,
      prepared_meal: { ...(saved.prepared_meal as Row | undefined), version: correction.version },
      meal: { ...(saved.meal as Row | undefined), version: correction.version },
      allocation: correction.allocation ?? null,
    } : saved,
  };
}
export function correctedReceipt(event: Row, correction: Correction) {
  // The original event fields and response identity remain unchanged for retries.
  return JSON.stringify({ ...receipt(event), portion_correction: correction });
}
export function unchangedOrStale(event: Row, change: PortionCorrection) {
  const current = effectiveIntake(event).servings;
  if (current === change.servings) return true;
  if (current !== change.expected_servings) throw conflict();
  return false;
}
export function correctPreparedPortion(meal: PreparedMeal, event: Row, record: Row, servings: number, allocations: PreparedMealAllocation[]) {
  const before = effectiveIntake(event);
  const restored = undoMealIntake(meal, before);
  const former = restoredAllocation(allocations, before.result_json, before.servings);
  const unallocated = roundServings(restored.remaining_servings - allocations.filter(x => x.status === "active" || x.status === "conflict").reduce((sum, x) => sum + x.remainingServings, 0));
  if (servings > restored.remaining_servings || servings > (former?.remainingServings ?? unallocated))
    throw conflict("可用待吃份量不足，不能占用其他餐次");
  const allocation = former ? { ...former, remainingServings: roundServings(former.remainingServings - servings), status: former.remainingServings === servings ? "settled" as const : "active" as const } : null;
  return {
    remaining: roundServings(restored.remaining_servings - servings),
    version: restored.version, allocation,
    record: mealConsumptionRecord({ ...meal, meal_type: String(record.meal_type ?? "") }, servings, String(record.recorded_at), record.recorded_time == null ? null : String(record.recorded_time)),
  };
}
export function correctHouseholdPortion(meal: Row, event: Row, record: Row, servings: number, totals: {total: number; mine: number}) {
  const before = effectiveIntake(event);
  const restored = undoHouseholdMealIntake(meal, before);
  const mine = roundServings(totals.mine + before.reserved_servings_used);
  const total = roundServings(totals.total + before.reserved_servings_used);
  try {
    const next = prepareEating({ ...meal, remaining_servings: restored }, {
      membershipId: Number(event.membership_id), version: Number(meal.version), idempotencyKey: String(event.idempotency_key), servings,
      recordedDate: String(record.recorded_at), recordedTime: record.recorded_time == null ? null : String(record.recorded_time),
      mealType: "dinner",
    }, {total, mine});
    return { ...next, record: { ...next.record, meal_type: String(record.meal_type ?? "") }, version: Number(meal.version) + 1,
      reservation: roundServings(mine - next.reservedUsed) };
  } catch (error) {
    if (error instanceof HouseholdsError) throw conflict(error.message);
    throw error;
  }
}
