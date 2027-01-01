export const cookingMinutesError = "制作时间请填写 1 至 1440 之间的整数分钟，或留空。";

export function isValidCookingMinutes(input: string) {
  const value = input.trim();
  return !value || (/^[1-9]\d{0,3}$/.test(value) && Number(value) <= 1440);
}
