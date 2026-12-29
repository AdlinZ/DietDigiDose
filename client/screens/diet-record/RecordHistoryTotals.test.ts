jest.mock("@/contexts/AuthContext", () => ({ useAuthFetch: jest.fn() }));
jest.mock("@/services/api", () => ({ dietApi: { list: jest.fn() } }));
jest.mock("expo-router", () => ({ useFocusEffect: jest.fn() }));
import { summarizeHistory } from "./RecordHistoryTotals";
import type { DietRecord } from "@/services/api";

test("counts real meals and consecutive dates without duplicating same-day meals or counting the future", () => {
  const rows = ["2026-12-19", "2026-12-19", "2026-12-18", "2026-12-16", "2026-12-20"].map(recorded_at => ({ recorded_at } as DietRecord));
  expect(summarizeHistory(rows, "2026-12-19")).toEqual({ count: 4, streak: 2 });
  expect(summarizeHistory([], "2026-12-19")).toEqual({ count: 0, streak: 0 });
});
