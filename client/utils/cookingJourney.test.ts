import { advancePrepSteps, cookingIngredientKey, recipeDefaultServings, stepIngredientIndexes } from "./cookingJourney";
import { changeTimer, parseTimer } from "./cookingTimer";

test("uses only explicit recipe servings and advance preparation", () => {
  expect(recipeDefaultServings({ serving_size: 2 })).toBe(2);
  expect(recipeDefaultServings({})).toBeUndefined();
  expect(advancePrepSteps(["洗鸡腿，切番茄。","提前腌制鸡腿20分钟。","无需提前解冻。","小火炖煮20分钟。"])).toEqual(["提前腌制鸡腿20分钟。"]);
});
test("only associates mentioned ingredients, not speculative amounts or duplicate names", () => {
  const rows = [{name:"番茄"}, {name:"葱"}, {name:"食用油"}, {name:"油"}, {name:"盐"}, {name:"盐"}];
  expect(stepIngredientIndexes("加入西红柿，倒食用油。",rows)).toEqual([0,2]);
  expect(stepIngredientIndexes("继续收汁。",rows)).toEqual([]);
  expect(stepIngredientIndexes("加入盐。",rows)).toEqual([]);
  expect(cookingIngredientKey({name:"盐",amount:"1g"},0)).not.toBe(cookingIngredientKey({name:"盐",amount:"1g"},1));
});
test("timer retains the originating step across pause and resume and reads legacy state",()=>{
  const timer=changeTimer({mode:"countdown",seconds:480,startedAt:1000,originStep:2},{startedAt:null},61000);
  expect(parseTimer(JSON.stringify(timer))?.originStep).toBe(2);
  expect(parseTimer('{"mode":"countdown","seconds":480,"startedAt":null}')?.originStep).toBeUndefined();
});
