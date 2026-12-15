import { getExpiringItems } from "./inventory";

test("priority reminders include available foods due today through day three, earliest first", () => {
  const items = ["14", "09", "13", "10", "12", "11"].map(day => ({
    expiration_date: `2026-12-${day}`, is_available: true,
  }));
  items.push({ expiration_date: "2026-12-11", is_available: false });
  expect(getExpiringItems(items, new Date(2026, 11, 10)).map(item => item.expiration_date)).toEqual([
    "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13",
  ]);
});
