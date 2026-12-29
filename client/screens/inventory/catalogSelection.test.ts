jest.mock("uniwind", () => ({ useCSSVariable: () => ["#FFFCF6"] }));
import { catalogKey, chooseCatalogFood, inventoryCatalog, kind, mergeCatalog, splitIntakeQuantity } from "./catalogSelection";
import { buildIntake, quantityFields } from "./intakeEntry";
import { quantityPresets } from "./QuantityWheel";

test("local catalog has actual common ingredients and stable names across categories", () => {
  const rows=inventoryCatalog();
  expect(rows.find(row=>row.name==="鸡蛋")).toBeDefined();
  expect(kind(rows.find(row=>row.name==="鸡蛋")!)).toEqual(["肉禽蛋","蛋类"]);
  expect(new Set(rows.map(row=>row.key)).size).toBe(rows.length);
  const merged=mergeCatalog(rows,[{name:"鸡蛋",id:42,category:"乳制品",image_url:"https://example.test/egg.png"}]);
  expect(merged.filter(row=>row.key===catalogKey("鸡蛋"))).toHaveLength(1);
  expect(merged.find(row=>row.name==="鸡蛋")?.imageUrl).toBe("https://example.test/egg.png");
});
test("choosing weighted food never guesses its weight or expiry", () => {
  const rows=inventoryCatalog();
  const meat=chooseCatalogFood(rows.find(r=>r.name==="鸡胸肉")!);
  expect(meat.quantity).toBe("");expect(meat.expirationDate).toBe("");
  expect(buildIntake([meat],"test-key-0123456789").items[0]).toMatchObject({food_name:"鸡胸肉",quantity_value:null,expiration_date:""});
  const egg=chooseCatalogFood(rows.find(r=>r.name==="鸡蛋")!);
  expect(egg.quantity).toBe("1个");
  expect(egg.fieldEvidence?.quantity).toMatchObject({status:"known",source:"user"});
});
test("wheel quantity preserves decimals and arbitrary weights; mass conversion is explicit",()=>{
  expect(quantityPresets(680.25)).toContain(680.25);
  expect(splitIntakeQuantity("680.25g")).toMatchObject({amount:680.25,unit:"克"});
  expect(quantityFields("1.5斤")).toMatchObject({quantity:"1.5斤",quantity_value:750,quantity_unit:"g"});
  expect(quantityFields("1把")).toMatchObject({quantity:"1把",quantity_value:null,quantity_unit:null});
  expect(quantityFields("")).toMatchObject({quantity_value:null,quantity_unit:null});
});