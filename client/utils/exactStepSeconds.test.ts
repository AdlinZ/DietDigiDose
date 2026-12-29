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
  ["至少再焖8分钟", undefined],
  ["如果米心仍硬，再焖3分钟", undefined],
  ["大概煮8分钟", undefined],
  ["约焖8分钟", undefined],
  ["最多煮5分钟", undefined],
  ["低火加热不超过8分钟", undefined],
  ["煮2-3分钟", undefined],
  ["若仍未熟，再烤5分钟", undefined],
  ["将近焖8分钟", undefined],
  ["小火煮8分钟", 480],
  ["继续焖8分钟", 480],
  ["如果颜色偏浅，加热30秒", undefined],
])("uses only a single exact duration: %s", (step, expected) => {
  expect(exactStepSeconds(step)).toBe(expected);
});
