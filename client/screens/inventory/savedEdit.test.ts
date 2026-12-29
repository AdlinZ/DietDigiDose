import { inventoryUpdateSchema } from "@dietdigidose/contracts";
import { dateKeyAfterDays } from "@/utils/date";
import { inferShelfLifeDays } from "@/utils/ingredientRules";
import { buildSavedInventoryPatch, storageLocationChange } from "./savedEdit";
import type { InventoryItem } from "./types";

const item: InventoryItem = {
  id: 1, food_name: "测试番茄", category: "蔬菜", quantity: "一盒",
  quantity_value: 400, quantity_unit: "g", expiration_date: "2027-01-08",
  storage_location: "冷藏", image_url: null, is_available: true, version: 7,
};
const fields = {
  foodName: item.food_name, category: item.category, quantity: item.quantity,
  expirationDate: item.expiration_date, storageLocation: item.storage_location, imageUrl: "",
};

test.each([false, true])("saved stock: selected location is a no-op; moving preserves date and quantity (household=%s)", household => {
  expect(storageLocationChange("冷藏", "冷藏", item.food_name, true)).toBeNull();
  expect(buildSavedInventoryPatch(item, fields, household)).toBeNull();
  const moved = { ...fields, ...storageLocationChange("冷藏", "冷冻", item.food_name, true) };
  expect(moved.expirationDate).toBe(item.expiration_date);
  expect(buildSavedInventoryPatch(item, fields, household)).toBeNull(); // cancel/reopen
  const patch = buildSavedInventoryPatch(item, moved, household);
  expect(patch).toEqual({ version: 7, storage_location: "冷冻" });
  expect(inventoryUpdateSchema.parse(patch)).toEqual(patch);
  const reloaded = { ...item, storage_location: moved.storageLocation, version: 8 };
  expect(reloaded.expiration_date).toBe(item.expiration_date);
  expect(reloaded.quantity_value).toBe(400);
  expect(buildSavedInventoryPatch(reloaded, moved, household)).toBeNull();
});

test("unknown dates stay unknown; explicit calendar edit or clear still saves", () => {
  const unknown = { ...item, expiration_date: "" };
  const moved = { ...fields, expirationDate: "", ...storageLocationChange("冷藏", "常温", item.food_name, true) };
  expect(buildSavedInventoryPatch(unknown, moved, false)).toEqual({ version: 7, storage_location: "常温" });
  expect(buildSavedInventoryPatch(item, { ...fields, expirationDate: "" }, false)).toEqual({ version: 7, expiration_date: "" });
  expect(buildSavedInventoryPatch(item, { ...fields, expirationDate: "2027-01-10" }, false)).toEqual({ version: 7, expiration_date: "2027-01-10" });
});

test("explicit quantity changes still use structured quantity rules", () => {
  expect(buildSavedInventoryPatch(item, { ...fields, quantity: "250g" }, false)).toEqual({ version: 7, quantity: "250g", quantity_value: 250, quantity_unit: "g" });
  expect(buildSavedInventoryPatch(item, { ...fields, quantity: "250g" }, true)).toEqual({ version: 7, quantity: "250g" });
});

test("new household entry retains existing shelf-life suggestion behavior", () => {
  const next = storageLocationChange("冷藏", "冷冻", "番茄", false);
  expect(next).toEqual({ storageLocation: "冷冻", expirationDate: dateKeyAfterDays(inferShelfLifeDays("番茄", "冷冻")) });
});

const depleted = { ...item, quantity: "0个", quantity_value: 0, quantity_unit: "piece" as const, is_available: false };

test("correcting a depleted personal batch to an exact positive amount restores it in the same versioned update", () => {
  const patch = buildSavedInventoryPatch(depleted, { ...fields, quantity: "2个" }, false);
  expect(patch).toEqual({ version: 7, quantity: "2个", quantity_value: 2, quantity_unit: "piece", is_available: true });
  expect(inventoryUpdateSchema.parse(patch)).toEqual(patch);
  expect(buildSavedInventoryPatch({ ...depleted, ...patch, version: 8 }, { ...fields, quantity: "2个" }, false)).toBeNull();
});

test.each(["0个", "0克", "", "约2个", "一袋", "2"])("no implicit restoration for ambiguous or zero stock %s", quantity => {
  const patch = buildSavedInventoryPatch(depleted, { ...fields, quantity, storageLocation: "冷冻" }, false);
  expect(patch).not.toHaveProperty("is_available");
});

test("a quantity edit does not override independent availability flags or household stock", () => {
  const next = { ...fields, quantity: "2个" };
  expect(buildSavedInventoryPatch(depleted, next, true)).toEqual({ version: 7, quantity: "2个" });
  expect(buildSavedInventoryPatch({ ...depleted, quantity_value: null, quantity_unit: null }, next, false)).not.toHaveProperty("is_available");
  expect(buildSavedInventoryPatch({ ...depleted, quantity_value: 1, quantity: "1个" }, next, false)).not.toHaveProperty("is_available");
});
