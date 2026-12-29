import { COMMON_INGREDIENTS, inferIngredientDefaults } from "@/utils/ingredientRules";
import { blankIntakeEntry, changeManualEntry, type IntakeEntry } from "./intakeEntry";
import type { InventoryItem } from "./types";

export type CatalogFood = { key: string; name: string; category: string; storage: IntakeEntry["storageLocation"]; imageUrl?: string; label?: string; icon?: string; unit?: string };
export type RemoteFood = { id?: number | null; name: string; category?: string | null; image_url?: string | null; brands?: string | null; concept_id?: string | null };
export const quantityUnits = ["个", "克", "公斤", "斤", "毫升", "升", "袋", "盒", "把", "瓶", "枚", "包", "块", "份", "罐", "只", "片", "根", "颗", "串"] as const;
export function splitIntakeQuantity(quantity: string) {
  const match = quantity.trim().match(/^\d+(?:\.\d+)?/);
  const amount = match ? Number(match[0]) : null;
  const raw = match ? quantity.trim().slice(match[0].length).trim() : "";
  const unit = ({ g: "克", kg: "公斤", ml: "毫升", l: "升", L: "升", 千克: "公斤" } as Record<string, string>)[raw] ?? raw;
  const recognized = Boolean(match && raw && quantityUnits.includes(unit as typeof quantityUnits[number])); return { amount: recognized && amount && Number.isFinite(amount) && amount > 0 ? amount : null, unit: recognized ? unit : "个", recognized };
}
export const catalogKey = (name: string) => name.trim().replace(/\s+/g, "").toLocaleLowerCase();
const knownCategories = new Set(["蔬菜", "肉食", "水果", "乳制品", "粮油干货", "水产海鲜", "调味品", "休闲零食", "熟食面点", "其他"]);
export function normalizeCatalogFood(food: RemoteFood): CatalogFood {
  const defaults = inferIngredientDefaults(food.name);
  const common = COMMON_INGREDIENTS.find(c => c.name === food.name);
  const category = food.category && knownCategories.has(food.category) ? food.category : defaults.category;
  return { key: catalogKey(food.name), name: food.name, category, storage: defaults.storageLocation,
    imageUrl: food.image_url || undefined, label: food.brands || undefined, icon: common?.icon,
    unit: common ? splitIntakeQuantity(common.defaultQuantity).unit : undefined };
}
export function inventoryCatalog(items: InventoryItem[] = []): CatalogFood[] {
  const rows = COMMON_INGREDIENTS.map(c => ({ ...normalizeCatalogFood(c), storage: c.storageLocation, category: c.category, icon: c.icon, unit: splitIntakeQuantity(c.defaultQuantity).unit }));
  const byName = new Map<string, CatalogFood>(rows.map(c => [c.key, c]));
  for (const item of items) {
    const key = catalogKey(item.food_name);
    if (!key || byName.has(key)) continue;
    byName.set(key, { ...normalizeCatalogFood({ name: item.food_name, category: item.category }), storage: item.storage_location as IntakeEntry["storageLocation"] });
  }
  return [...byName.values()];
}
export function mergeCatalog(local: CatalogFood[], remote: RemoteFood[]) {
  const result = new Map(local.map(f => [f.key, f]));
  for (const food of remote) if (food.name?.trim()) {
    const next = normalizeCatalogFood(food);
    const old = result.get(next.key);
    result.set(next.key, { ...next, icon: next.icon ?? old?.icon, unit: next.unit ?? old?.unit });
  }
  return [...result.values()];
}
export const catalogGroups = ["常用", "蔬菜豆品", "肉禽蛋", "水果", "乳品烘焙", "海鲜水产", "粮油调味", "其他"] as const;
export type CatalogGroup = typeof catalogGroups[number];
export function kind(food: CatalogFood): [CatalogGroup, string] {
  const name = food.name;
  if (/面包|蛋糕|吐司/.test(name)) return ["乳品烘焙", "烘焙"];
  if (/蛋$|鸡蛋|鸭蛋|鹌鹑蛋/.test(name)) return ["肉禽蛋", "蛋类"];
  if (food.category === "蔬菜") return ["蔬菜豆品", /豆腐|豆干|豆皮|腐竹/.test(name) ? "豆制品" : /土豆|萝卜|[瓜茄芋姜蒜]|洋葱/.test(name) ? "根茎瓜果" : /[菇菌]|木耳/.test(name) ? "菌菇" : "叶菜及其他"];
  if (food.category === "肉食") return ["肉禽蛋", /[鸡鸭鹅]/.test(name) ? "禽类" : "猪牛羊肉"];
  if (food.category === "水果") return ["水果", /[柑橙柚]|柠檬/.test(name) ? "柑橘" : "其他水果"];
  if (food.category === "乳制品") return ["乳品烘焙", "奶制品"];
  if (food.category === "水产海鲜") return ["海鲜水产", /[虾蟹贝]/.test(name) ? "虾蟹贝" : "鱼类及其他"];
  if (food.category === "粮油干货" || food.category === "调味品") return ["粮油调味", food.category];
  return ["其他", food.category];
}
export function chooseCatalogFood(food: CatalogFood): IntakeEntry {
  // A tap chooses an ingredient, not a guessed weight or expiration date.
  const unit = food.unit;
  const countUnit = unit && !["克","公斤","斤","毫升","升"].includes(unit) ? unit : "";
  const initial = changeManualEntry(blankIntakeEntry, { foodName: food.name, category: food.category, storageLocation: food.storage, imageUrl: food.imageUrl || "" }, "rule");
  return countUnit ? changeManualEntry(initial, { quantity: "1" + countUnit }) : initial;
}
