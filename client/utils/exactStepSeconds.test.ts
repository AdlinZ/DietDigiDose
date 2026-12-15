import { exactStepSeconds } from "./cookingTimer";
test.each([
  ["煮 9 分钟", 540],
  ["水开后煮9分钟即可。", 540],
  ["静置 1.5 小时", 5400],
  ["加热40秒", 40],
  ["切配", undefined],
  ["水开后按包装标注时间煮", undefined],
  ["回锅加热 40–60 秒", undefined],
  ["煮约9分钟", undefined],
  ["煮9分钟左右", undefined],
  ["煮2分钟，捞出后炒匀", undefined],
  ["加热30秒再静置1分钟", undefined],
  ["加热0秒", undefined],
])("uses only a single exact duration: %s", (step, expected) => {
  expect(exactStepSeconds(step)).toBe(expected);
});
