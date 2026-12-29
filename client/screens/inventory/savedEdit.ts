import type { InventoryUpdateInput } from "@dietdigidose/contracts";
import { dateKeyAfterDays } from "@/utils/date";
import { inferShelfLifeDays } from "@/utils/ingredientRules";
import { quantityFields } from "./intakeEntry";
import type { InventoryItem, StorageLocation } from "./types";

type EditFields = {
  foodName: string;
  category: string;
  quantity: string;
  expirationDate: string;
  storageLocation: StorageLocation;
  imageUrl: string;
};

/** A location correction must not implicitly edit the expiry of saved stock. */
export function storageLocationChange(
  current: string, next: StorageLocation, foodName: string, isEditing: boolean,
): { storageLocation: StorageLocation; expirationDate?: string } | null {
  if (next === current) return null;
  return {
    storageLocation: next,
    ...(!isEditing && foodName.trim() ? {
      expirationDate: dateKeyAfterDays(inferShelfLifeDays(foodName.trim(), next)),
    } : {}),
  };
}

/** Send only explicitly changed fields; don't reparse an unchanged quantity label. */
export function buildSavedInventoryPatch(
  item: InventoryItem, fields: EditFields, household: boolean,
): InventoryUpdateInput | null {
  const patch: InventoryUpdateInput = {};
  if (fields.foodName !== item.food_name) patch.food_name = fields.foodName;
  if (fields.category !== item.category) patch.category = fields.category;
  if (fields.storageLocation !== item.storage_location) patch.storage_location = fields.storageLocation;
  if (fields.expirationDate !== item.expiration_date) patch.expiration_date = fields.expirationDate;
  const quantity = fields.quantity.trim() || "数量未知";
  if (fields.quantity !== item.quantity && quantity !== item.quantity) {
    Object.assign(patch, household ? { quantity } : quantityFields(fields.quantity));
    // Cooking leaves a versioned zero balance. Correct it in one manual adjustment,
    // without reopening independently disabled stock or replaying consumption.
    if (!household && item.version && item.is_available === false && item.quantity_value === 0 &&
        patch.quantity_value != null && patch.quantity_value > 0) {
      patch.is_available = true;
    }
  }
  const imageUrl = fields.imageUrl.trim() || null;
  if (imageUrl !== (item.image_url || null)) patch.image_url = imageUrl;
  if (Object.keys(patch).length === 0) return null;
  return { ...patch, ...(item.version ? { version: item.version } : {}) };
}
