import { getStepActionTag } from "./cookingStepPresentation";

test.each([
  ["将食材洗净并按用量切配。", "切配准备"],
  ["按食材特性加热、拌匀或组合，确保肉类和蛋类彻底熟透。", "加热处理"],
  ["装盘后按口味加入少量盐、黑胡椒或柠檬汁即可。", "装盘收尾"],
  ["第 2 步：加盖煮 1 分钟。", "煮炖"],
  ["1、上锅蒸，出锅后拌匀。", "蒸煮"],
  ["焯水，不要久煮。", "焯水"],
  ["将鸡肉加料腌制。", "腌制"],
  ["无需加热，直接拌匀。", "烹饪步骤"],
  ["把食材放在备好的盘里。", "烹饪步骤"],
  ["小心切勿煮沸。", "烹饪步骤"],
  ["", "烹饪步骤"],
])("labels %s without guessing", (step, expected) => {
  expect(getStepActionTag(step).label).toBe(expected);
});
