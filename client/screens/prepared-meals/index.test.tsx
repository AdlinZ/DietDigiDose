import React from "react";
import renderer, { act } from "react-test-renderer";
import { AppState, Alert, Modal, Text, TextInput, TouchableOpacity } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { PreparedMeal, PreparedMealEventInput } from "@dietdigidose/contracts";

let mockEatMealId: string | undefined;
const mockList = jest.fn();
const mockEvent = jest.fn();
const mockAuthFetch = jest.fn();
const mockPush = jest.fn();
const mockStore = new Map<string, string>();
let mockUser: { id: number } | null = { id: 501 };
let mockSessionGeneration = 1;
const mockRandomUUID = jest.fn(() => "stable-time-correction");
jest.mock("@/services/api", () => ({ dietApi: { preparedMeals: (...args: unknown[]) => mockList(...args), mealEvent: (...args: unknown[]) => mockEvent(...args) }, ApiError: class extends Error {} }));
jest.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: mockUser, isAuthenticated: Boolean(mockUser), sessionGeneration: mockSessionGeneration }), useAuthFetch: () => mockAuthFetch }));
jest.mock("@/hooks/useSafeRouter", () => ({ useSafeSearchParams: () => ({ eatMealId: mockEatMealId }), useSafeRouter: () => ({ back: jest.fn(), push: mockPush }) }));
jest.mock("expo-router", () => ({ useFocusEffect: (callback: () => void) => require("react").useEffect(callback, [callback]) }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
jest.mock("@/components/Screen", () => ({ Screen: ({ children }: { children: React.ReactNode }) => children }));
jest.mock("expo-file-system", () => ({ Paths: { cache: { size: 0 } } }));
jest.mock("@react-native-async-storage/async-storage", () => ({ __esModule: true, default: {
  getItem: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItem: jest.fn(async (key: string, value: string) => { mockStore.set(key, value); }),
  removeItem: jest.fn(async (key: string) => { mockStore.delete(key); }),
  getAllKeys: jest.fn(async () => [...mockStore.keys()]),
  multiRemove: jest.fn(async (keys: string[]) => { keys.forEach(key => mockStore.delete(key)); }),
} }));
jest.mock("expo-crypto",() => ({ randomUUID: () => mockRandomUUID() }));
import { activatePrivateStorage, invalidatePrivateStorage, purgeUserPrivateStorage } from "@/utils/userStorage";
import { ApiError } from "@/services/api";
import PreparedMealsScreen from "./index";
const meal = (version: number, remaining: number) => ({ id: "meal", food_name: "饭", version, remaining_servings: remaining, produced_servings: 3, nutrition_per_serving: {} }) as PreparedMeal;
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (reason: Error) => void; const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; }); return { promise, resolve, reject }; }
function button(tree: renderer.ReactTestRenderer, label: string) {
  const button = tree.root.findAllByType(TouchableOpacity).find(node => node.findAllByType(Text).some(text => text.props.children === label));
  if (!button) throw new Error(`Missing ${label}`);
  return button;
}
function press(tree: renderer.ReactTestRenderer, label: string) {
  const target = button(tree, label);
  if (target.props.disabled) throw new Error(`Disabled ${label}`);
  target.props.onPress();
}
function output(tree: renderer.ReactTestRenderer) { return JSON.stringify(tree.toJSON()); }
const storageKey = "prepared-meal-pending:user:501";
const legacyKey = "prepared-meal-pending:501";
function pendingRequest(key = "retry-202-original") {
  return { mealId: "meal", input: { idempotency_key: key, version: 1, type: "eat", servings: 1, recorded_at: "2026-09-18", recorded_time: "12:30", meal_type: " 午餐 " } as PreparedMealEventInput };
}
async function renderScreen() {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<PreparedMealsScreen />); });
  return tree;
}
// Cold Jest runs compile React Native's lazy components on first render.
// Bound that setup separately; the behavior tests retain the normal 5s timeout.
beforeAll(async () => {
  mockList.mockResolvedValue([]);
  const warmup = await renderScreen();
  act(() => warmup.unmount());
}, 30_000);
beforeEach(() => {
  mockEatMealId = undefined;
  jest.clearAllMocks(); mockStore.clear(); mockUser = { id: 501 }; mockSessionGeneration = 1;
  activatePrivateStorage(501); activatePrivateStorage(502);
  mockList.mockReset().mockResolvedValue([meal(3, 1)]);
  mockEvent.mockReset().mockResolvedValue({ prepared_meal: meal(4, 0), repeated: false });
  jest.mocked(AsyncStorage.getItem).mockReset().mockImplementation(async key => mockStore.get(key) ?? null);
  jest.mocked(AsyncStorage.setItem).mockReset().mockImplementation(async (key, value) => { mockStore.set(key, value); });
  jest.mocked(AsyncStorage.removeItem).mockReset().mockImplementation(async key => { mockStore.delete(key); });
  jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
});
afterEach(() => { jest.restoreAllMocks(); });

test("a historical replay and delayed GET cannot revive a completed meal", async () => {
  const oldGet = deferred<PreparedMeal[]>();
  const event = deferred<unknown>();
  mockStore.set("prepared-meal-pending:user:501", JSON.stringify({ mealId: "meal", input: { idempotency_key: "retry-202-original", version: 1, type: "eat", servings: 1 } }));
  mockList.mockResolvedValueOnce([meal(3, 1)]).mockReturnValueOnce(oldGet.promise).mockResolvedValueOnce([meal(4, 0)]);
  mockEvent.mockReturnValueOnce(event.promise);
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<PreparedMealsScreen />); });
  await act(async () => { press(tree, "刷新"); });
  await act(async () => { press(tree, "重试原提交"); });
  await act(async () => { event.resolve({ prepared_meal: meal(2, 2), repeated: true }); });
  expect(output(tree)).not.toContain('剩余 ');
  await act(async () => { oldGet.resolve([meal(1, 3)]); });
  expect(output(tree)).not.toContain('剩余 ');
  expect(mockEvent).toHaveBeenCalledTimes(1);
  expect(mockStore.has("prepared-meal-pending:user:501")).toBe(false);
  act(() => tree.unmount());
});

test("newest refresh wins even when earlier requests finish later", async () => {
  const oldGet = deferred<PreparedMeal[]>();
  mockList.mockReturnValueOnce(oldGet.promise).mockResolvedValueOnce([meal(3, 1)]);
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<PreparedMealsScreen />); });
  await act(async () => { press(tree, "刷新"); });
  const freshOutput = output(tree);
  await act(async () => { oldGet.resolve([meal(1, 3)]); });
  expect(output(tree)).toBe(freshOutput);
  act(() => tree.unmount());
});

test("finished production history permits clearing time without changing its date or portions",async () => {
  const meal = { id: "meal",food_name: "已吃完的饭",remaining_servings: 0,produced_servings: 1,reported_cooking_minutes: 27,version: 1,nutrition_per_serving: {},planned_date: "2026-09-12" };
  mockList.mockResolvedValue([meal]); mockEvent.mockResolvedValue({ prepared_meal: { ...meal,reported_cooking_minutes: null,version: 2 } });
  jest.spyOn(Alert,"alert").mockImplementation(() => undefined);
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<PreparedMealsScreen />); });
  await act(async () => { press(tree, "查看记录"); });
  await act(async () => { press(tree, "详情与更多"); });
  await act(async () => { press(tree,"纠正制作用时"); });
  for (const value of ["1e2", "0", "1.5", "1441"]) {
    act(() => tree.root.findAllByType(TextInput).find(node => node.props.accessibilityLabel === "纠正实际制作分钟")!.props.onChangeText(value));
    await act(async () => { press(tree, "确认保存"); });
    expect(mockEvent).not.toHaveBeenCalled();
    expect(output(tree)).toContain("制作时间请填写 1 至 1440 之间的整数分钟，或留空。");
  }
  await act(async () => { tree.root.findAllByType(TextInput).find(node => node.props.accessibilityLabel === "纠正实际制作分钟")!.props.onChangeText(""); });
  await act(async () => { press(tree,"确认保存"); });
  expect(mockEvent).toHaveBeenCalledWith(mockAuthFetch,"meal",{ idempotency_key: "prepared-meal:stable-time-correction",version: 1,type: "reschedule",reported_cooking_minutes: null });
  act(() => tree.unmount());
});

test("multiple meal allocations require explicit selection and send its version", async () => {
  const batch = { ...meal(1, 2), planned_date: "2099-09-09", meal_type: "加餐", allocations: ["one", "two"].map((id, index) => ({ id, planId: "plan", targetMealId: id, preparedMealId: "meal", plannedDate: `2099-09-${10+index}`, mealType: "dinner", servings: 1, remainingServings: 1, status: "active" as const, version: 3 })) };
  mockList.mockResolvedValue([batch]); mockEvent.mockResolvedValue({ prepared_meal: { ...batch, version: 2, remaining_servings: 1 } });
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<PreparedMealsScreen />); });
  expect(output(tree)).not.toContain("计划 2099-09-09 加餐");
  expect(output(tree)).toContain("2099-09-11");
  await act(async () => { press(tree, "我吃了"); });
  await act(async () => { press(tree, "确认保存"); });
  expect(mockEvent).not.toHaveBeenCalled();
  await act(async () => { tree.root.findAllByType(TouchableOpacity).find(node => node.props.accessibilityLabel === "选择餐次 2099-09-11 晚餐")!.props.onPress(); });
  await act(async () => { press(tree, "确认保存"); });
  expect(mockEvent.mock.calls[0][2]).toMatchObject({ allocation_id: "two", allocation_version: 3, version: 1, servings: 1 });
  act(() => tree.unmount());
});

test("opening yesterday's meal after midnight dates both half portions to the new day", async () => {
  jest.useFakeTimers().setSystemTime(new Date(2026, 11, 31, 23, 59, 59));
  const batch = (version: number, remaining: number) => ({
    ...meal(version, remaining), produced_servings: 1, food_name: "番茄豆腐菌菇汤",
  });
  mockList.mockResolvedValueOnce([batch(1, 1)]).mockResolvedValueOnce([batch(2, 0.5)]).mockResolvedValue([]);
  mockEvent.mockResolvedValueOnce({ prepared_meal: batch(2, 0.5), repeated: false })
    .mockResolvedValueOnce({ prepared_meal: batch(3, 0), repeated: false });
  mockRandomUUID.mockReturnValueOnce("eat").mockReturnValueOnce("discard");
  let tree!: renderer.ReactTestRenderer;
  try {
    tree = await renderScreen();
    jest.setSystemTime(new Date(2027, 0, 1, 0, 1));
    expect(mockEvent).not.toHaveBeenCalled();
    await act(async () => press(tree, "我吃了"));
    await act(async () => press(tree, "半份"));
    await act(async () => press(tree, "确认保存"));
    await act(async () => press(tree, "详情与更多"));
    await act(async () => press(tree, "丢弃"));
    await act(async () => press(tree, "确认保存"));
    expect(mockEvent.mock.calls.map(([, , input]) => input)).toEqual([
      expect.objectContaining({ type: "eat", version: 1, servings: 0.5, recorded_at: "2027-01-01" }),
      expect.objectContaining({ type: "discard", version: 2, servings: 0.5, recorded_at: "2027-01-01" }),
    ]);
  } finally {
    if (tree) act(() => tree.unmount());
    jest.useRealTimers();
  }
});

test("half-portion shortcut previews the remainder and saves only after confirmation", async () => {
  mockList.mockResolvedValue([meal(3, 2)]);
  const tree = await renderScreen();
  await act(async () => { press(tree, "我吃了"); });
  await act(async () => { press(tree, "半份"); });
  expect(button(tree, "半份").props.accessibilityState.selected).toBe(true);
  expect(output(tree)).toContain("吃半份 · 还剩 1.5 份");
  expect(tree.root.findAllByType(TextInput)).toHaveLength(0);
  expect(mockEvent).not.toHaveBeenCalled();
  await act(async () => { press(tree, "确认保存"); });
  expect(mockEvent.mock.calls[0][2]).toMatchObject({ type: "eat", servings: 0.5 });
  act(() => tree.unmount());
});

test("eating shortcuts can't exceed the selected allocation, and custom decimals remain available", async () => {
  mockList.mockResolvedValue([{ ...meal(3, 2), allocations: [
    { id: "small", plannedDate: "2026-12-21", mealType: "lunch", remainingServings: 0.25, status: "active", version: 2 },
  ] }]);
  const tree = await renderScreen();
  await act(async () => { press(tree, "我吃了"); });
  expect(output(tree)).not.toContain("半份");
  expect(output(tree)).not.toContain("一份");
  const input = () => tree.root.findAllByType(TextInput).find(node => node.props.accessibilityLabel === "食用或丢弃份量")!;
  await act(async () => { input().props.onChangeText("0.5"); });
  expect(output(tree)).not.toContain(" · 还剩");
  await act(async () => { input().props.onChangeText("0.125"); });
  expect(output(tree)).toContain("吃 0.125 份 · 还剩 1.875 份");
  await act(async () => { press(tree, "确认保存"); });
  expect(mockEvent.mock.calls[0][2]).toMatchObject({ allocation_id: "small", allocation_version: 2, servings: 0.125 });
  act(() => tree.unmount());
});

test("offline startup restores the original submission and retries it without a new operation id", async () => {
  const request = pendingRequest();
  mockStore.set(storageKey, JSON.stringify(request));
  mockList.mockRejectedValue(new Error("网络不可用"));
  mockEvent.mockResolvedValue({ prepared_meal: meal(2, 2), repeated: true });
  const tree = await renderScreen();
  expect(output(tree)).toContain("网络不可用");
  expect(button(tree, "重试原提交").props.disabled).toBe(false);
  await act(async () => { press(tree, "重试原提交"); });
  expect(mockEvent).toHaveBeenCalledWith(mockAuthFetch, request.mealId, request.input);
  expect(mockRandomUUID).not.toHaveBeenCalled();
  expect(mockStore.has(storageKey)).toBe(false);
  expect(output(tree)).not.toContain("剩余 ");
  expect(output(tree)).not.toContain("重试原提交");
  act(() => tree.unmount());
});

test("local recovery can finish and retry while the initial list request is still pending", async () => {
  const oldGet = deferred<PreparedMeal[]>();
  mockStore.set(storageKey, JSON.stringify(pendingRequest()));
  mockList.mockReturnValueOnce(oldGet.promise).mockResolvedValue([meal(4, 0)]);
  mockEvent.mockResolvedValue({ prepared_meal: meal(2, 2), repeated: true });
  const tree = await renderScreen();
  await act(async () => { press(tree, "重试原提交"); });
  await act(async () => { oldGet.resolve([meal(1, 3)]); });
  expect(output(tree)).not.toContain("剩余 ");
  expect(mockEvent).toHaveBeenCalledTimes(1);
  act(() => tree.unmount());
});

test("a local read failure does not hide current meals and blocks new writes until recovery succeeds", async () => {
  jest.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error("storage unavailable"));
  const tree = await renderScreen();
  expect(output(tree)).toContain("剩余 ");
  expect(output(tree)).toContain("无法恢复本地待确认记录");
  expect(button(tree, "我吃了").props.disabled).toBe(true);
  await act(async () => press(tree, "详情与更多"));
  expect(button(tree, "这份留着，暂不参与规划").props.disabled).toBe(true);
  await act(async () => { button(tree, "这份留着，暂不参与规划").props.onPress(); });
  expect(mockEvent).not.toHaveBeenCalled();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  await act(async () => { press(tree, "刷新"); });
  expect(output(tree)).not.toContain("无法恢复本地待确认记录");
  expect(button(tree, "我吃了").props.disabled).toBe(false);
  act(() => tree.unmount());
});

test.each(["{", "", "{}", JSON.stringify({ mealId: "meal", input: { idempotency_key: "damaged-original", type: "eat", version: 1, servings: -1 } })])("damaged pending data is retained without falling back or enabling a replacement: %s", async stored => {
  mockStore.set(storageKey, stored);
  mockStore.set(legacyKey, JSON.stringify(pendingRequest("legacy-must-not-replace")));
  const tree = await renderScreen();
  expect(output(tree)).toContain("本地待确认记录损坏");
  expect(output(tree)).not.toContain("重试原提交");
  expect(button(tree, "我吃了").props.disabled).toBe(true);
  expect(tree.root.findByType(Modal).props.visible).toBe(false);
  expect(mockStore.get(storageKey)).toBe(stored);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  expect(AsyncStorage.removeItem).not.toHaveBeenCalled();
  expect(mockEvent).not.toHaveBeenCalled();
  expect(mockRandomUUID).not.toHaveBeenCalled();
  act(() => tree.unmount());
});

test("offline legacy migration preserves the exact payload and removes the fallback before retrying", async () => {
  const request = pendingRequest();
  const stored = JSON.stringify(request, null, 2);
  mockStore.set(legacyKey, stored);
  mockList.mockRejectedValue(new Error("网络不可用"));
  const tree = await renderScreen();
  expect(mockStore.get(storageKey)).toBe(stored);
  expect(mockStore.has(legacyKey)).toBe(false);
  await act(async () => { press(tree, "重试原提交"); });
  expect(mockEvent).toHaveBeenCalledWith(mockAuthFetch, request.mealId, request.input);
  expect(mockRandomUUID).not.toHaveBeenCalled();
  expect(mockStore.has(storageKey)).toBe(false);
  act(() => tree.unmount());
});

test("different current and legacy submissions are preserved and blocked instead of reviving the older operation", async () => {
  const currentStored = JSON.stringify(pendingRequest("current-original-request"));
  const legacyStored = JSON.stringify(pendingRequest("legacy-original-request"));
  mockStore.set(storageKey, currentStored);
  mockStore.set(legacyKey, legacyStored);
  const tree = await renderScreen();
  expect(output(tree)).toContain("本地待确认记录存在冲突");
  expect(output(tree)).not.toContain("重试原提交");
  expect(button(tree, "我吃了").props.disabled).toBe(true);
  await act(async () => { press(tree, "刷新"); });
  act(() => tree.unmount());
  const reopened = await renderScreen();
  expect(output(reopened)).toContain("本地待确认记录存在冲突");
  expect(output(reopened)).not.toContain("重试原提交");
  expect(mockStore.get(storageKey)).toBe(currentStored);
  expect(mockStore.get(legacyKey)).toBe(legacyStored);
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  expect(AsyncStorage.removeItem).not.toHaveBeenCalled();
  expect(mockEvent).not.toHaveBeenCalled();
  expect(mockRandomUUID).not.toHaveBeenCalled();
  act(() => reopened.unmount());
});

test("equivalent current and legacy payloads finish migration despite different field order and formatting", async () => {
  const request = pendingRequest();
  const stored = JSON.stringify(request, null, 2);
  mockStore.set(storageKey, stored);
  mockStore.set(legacyKey, JSON.stringify({ input: Object.fromEntries(Object.entries(request.input).reverse()), mealId: request.mealId }));
  const tree = await renderScreen();
  expect(mockStore.get(storageKey)).toBe(stored);
  expect(mockStore.has(legacyKey)).toBe(false);
  await act(async () => { press(tree, "重试原提交"); });
  await act(async () => { press(tree, "刷新"); });
  expect(mockEvent).toHaveBeenCalledWith(mockAuthFetch, request.mealId, request.input);
  expect(output(tree)).not.toContain("重试原提交");
  act(() => tree.unmount());
});

test.each(["write", "remove"])("a failed migration %s preserves the original and can recover without resurrecting it", async step => {
  const request = pendingRequest();
  const stored = JSON.stringify(request);
  mockStore.set(legacyKey, stored);
  if (step === "write") jest.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error("cannot migrate"));
  else jest.mocked(AsyncStorage.removeItem).mockRejectedValueOnce(new Error("cannot remove legacy"));
  const tree = await renderScreen();
  expect(output(tree)).toContain("无法恢复本地待确认记录");
  expect(button(tree, "我吃了").props.disabled).toBe(true);
  expect(mockStore.get(legacyKey)).toBe(stored);
  await act(async () => { press(tree, "刷新"); });
  expect(mockStore.has(legacyKey)).toBe(false);
  await act(async () => { press(tree, "重试原提交"); });
  await act(async () => { press(tree, "刷新"); });
  expect(mockEvent).toHaveBeenCalledWith(mockAuthFetch, request.mealId, request.input);
  expect(output(tree)).not.toContain("重试原提交");
  expect(mockStore.has(storageKey)).toBe(false);
  expect(mockStore.has(legacyKey)).toBe(false);
  act(() => tree.unmount());
});

test("a delayed migration and another refresh cannot recreate a successfully cleared pending request", async () => {
  const migrating = deferred<void>();
  const stored = JSON.stringify(pendingRequest());
  mockStore.set(legacyKey, stored);
  jest.mocked(AsyncStorage.setItem).mockImplementationOnce(async (key, value) => { await migrating.promise; mockStore.set(key, value); });
  const tree = await renderScreen();
  expect(button(tree, "我吃了").props.disabled).toBe(true);
  await act(async () => { press(tree, "刷新"); });
  await act(async () => { migrating.resolve(); });
  expect(mockStore.get(storageKey)).toBe(stored);
  expect(mockStore.has(legacyKey)).toBe(false);
  await act(async () => { press(tree, "重试原提交"); });
  await act(async () => { press(tree, "刷新"); });
  expect(output(tree)).not.toContain("重试原提交");
  expect(mockStore.has(storageKey)).toBe(false);
  act(() => tree.unmount());
});

test("a superseded storage read cannot replace the most recently recovered original submission", async () => {
  const oldRead = deferred<string | null>();
  jest.mocked(AsyncStorage.getItem).mockReturnValueOnce(oldRead.promise);
  const newer = pendingRequest("newer-original-request");
  mockStore.set(storageKey, JSON.stringify(newer));
  const tree = await renderScreen();
  await act(async () => { press(tree, "刷新"); });
  await act(async () => { oldRead.resolve(JSON.stringify(pendingRequest("older-original-request"))); });
  await act(async () => { press(tree, "重试原提交"); });
  expect(mockEvent).toHaveBeenCalledWith(mockAuthFetch, newer.mealId, newer.input);
  expect(mockEvent).toHaveBeenCalledTimes(1);
  act(() => tree.unmount());
});

test.each(["account-roundtrip", "session", "private-storage"])("%s changes discard delayed local recovery and old form state", async change => {
  const tree = await renderScreen();
  await act(async () => { press(tree, "我吃了"); });
  expect(tree.root.findByType(Modal).props.visible).toBe(true);
  const oldRead = deferred<string | null>();
  jest.mocked(AsyncStorage.getItem).mockReturnValueOnce(oldRead.promise);
  await act(async () => { press(tree, "刷新"); });
  const newer = pendingRequest("new-session-original");
  mockStore.set(storageKey, JSON.stringify(newer));
  if (change === "account-roundtrip") {
    mockUser = { id: 502 };
    await act(async () => { tree.update(<PreparedMealsScreen />); });
    mockUser = { id: 501 };
  } else if (change === "session") mockSessionGeneration += 1;
  else { invalidatePrivateStorage(501); activatePrivateStorage(501); }
  await act(async () => { tree.update(<PreparedMealsScreen />); });
  expect(tree.root.findByType(Modal).props.visible).toBe(false);
  await act(async () => { oldRead.resolve(JSON.stringify(pendingRequest("old-session-original"))); });
  await act(async () => { press(tree, "重试原提交"); });
  expect(mockEvent).toHaveBeenCalledWith(mockAuthFetch, newer.mealId, newer.input);
  expect(mockEvent).toHaveBeenCalledTimes(1);
  act(() => tree.unmount());
});

test.each(["account-roundtrip", "session"])("a late mutation from an earlier %s cannot remove or unlock the new pending request", async change => {
  const oldSave = deferred<unknown>();
  const newSave = deferred<unknown>();
  mockStore.set(storageKey, JSON.stringify(pendingRequest("old-session-original")));
  mockEvent.mockReturnValueOnce(oldSave.promise).mockReturnValueOnce(newSave.promise);
  const tree = await renderScreen();
  await act(async () => { press(tree, "重试原提交"); });
  if (change === "account-roundtrip") {
    mockUser = { id: 502 };
    await act(async () => { tree.update(<PreparedMealsScreen />); });
    mockUser = { id: 501 };
  } else mockSessionGeneration += 1;
  const newer = pendingRequest("new-session-original");
  mockStore.set(storageKey, JSON.stringify(newer));
  await act(async () => { tree.update(<PreparedMealsScreen />); });
  await act(async () => { press(tree, "重试原提交"); });
  await act(async () => { oldSave.resolve({ prepared_meal: meal(2, 2), repeated: false }); });
  expect(mockStore.get(storageKey)).toBe(JSON.stringify(newer));
  expect(button(tree, "重试原提交").props.disabled).toBe(true);
  expect(Alert.alert).not.toHaveBeenCalled();
  await act(async () => { newSave.resolve({ prepared_meal: meal(4, 0), repeated: false }); });
  expect(mockEvent.mock.calls[1]).toEqual([mockAuthFetch, newer.mealId, newer.input]);
  expect(mockStore.has(storageKey)).toBe(false);
  act(() => tree.unmount());
});

test("logging out during a migration cannot revive private data after the purge", async () => {
  const migrating = deferred<void>();
  mockStore.set(legacyKey, JSON.stringify(pendingRequest()));
  jest.mocked(AsyncStorage.setItem).mockImplementationOnce(async (key, value) => { await migrating.promise; mockStore.set(key, value); });
  const tree = await renderScreen();
  const purge = purgeUserPrivateStorage(501);
  mockUser = null;
  await act(async () => { tree.update(<PreparedMealsScreen />); });
  await act(async () => { migrating.resolve(); await purge; });
  expect(output(tree)).toContain("登录后查看待吃餐");
  expect(output(tree)).not.toContain("重试原提交");
  expect(output(tree)).not.toContain("剩余 ");
  expect(mockStore.has(storageKey)).toBe(false);
  expect(mockStore.has(legacyKey)).toBe(false);
  expect(mockEvent).not.toHaveBeenCalled();
  act(() => tree.unmount());
});

test("unmounting while a retry is running leaves the original pending request recoverable", async () => {
  const saving = deferred<unknown>();
  const original = JSON.stringify(pendingRequest());
  mockStore.set(storageKey, original);
  mockEvent.mockReturnValueOnce(saving.promise);
  const tree = await renderScreen();
  await act(async () => { press(tree, "重试原提交"); });
  act(() => tree.unmount());
  await act(async () => { saving.resolve({ prepared_meal: meal(4, 0), repeated: true }); });
  expect(mockStore.get(storageKey)).toBe(original);
  expect(Alert.alert).not.toHaveBeenCalled();
  const restored = await renderScreen();
  await act(async () => { press(restored, "重试原提交"); });
  expect(mockEvent.mock.calls[1]).toEqual(mockEvent.mock.calls[0]);
  expect(mockStore.has(storageKey)).toBe(false);
  act(() => restored.unmount());
});

test.each([
  ["我吃了", "eat", 0.0005], ["丢弃", "discard", 0.0005],
  ["我吃了", "eat", 0.000001], ["丢弃", "discard", 0.000001],
] as const)("%s (%s) submits exactly %s servings and removes the emptied meal", async (label, type, remaining) => {
  const tinyMeal = { ...meal(1, remaining), produced_servings: 1 };
  const emptied = { ...tinyMeal, version: 2, remaining_servings: 0 };
  mockList.mockResolvedValueOnce([tinyMeal]).mockResolvedValue([emptied]);
  mockEvent.mockResolvedValue({ prepared_meal: emptied, repeated: false });
  const tree = await renderScreen();
  if (label === "丢弃") await act(async () => press(tree, "详情与更多"));
  await act(async () => { press(tree, label); });
  expect(tree.root.findAllByType(TextInput).find(node => node.props.accessibilityLabel === "食用或丢弃份量")!.props.value).toBe(String(remaining));
  await act(async () => { press(tree, "确认保存"); });
  expect(mockEvent).toHaveBeenCalledTimes(1);
  expect(mockEvent.mock.calls[0]).toEqual([mockAuthFetch, tinyMeal.id, expect.objectContaining({
    idempotency_key: "prepared-meal:stable-time-correction", version: 1, type, servings: remaining,
  })]);
  expect(output(tree)).not.toContain("剩余 ");
  expect(output(tree)).not.toContain("重试原提交");
  expect(mockStore.has(storageKey)).toBe(false);
  act(() => tree.unmount());
});

test("kitchen opens only the requested portion for confirmation, without recording it", async () => {
  mockEatMealId = "meal";
  mockList.mockResolvedValueOnce([{ ...meal(1, 2), id: "other" }, meal(3, 0.5)]);
  const tree = await renderScreen();
  expect(tree.root.findByType(Modal).props.visible).toBe(true);
  expect(button(tree, "半份").props.accessibilityState.selected).toBe(true);
  act(() => tree.root.findByType(Modal).props.onRequestClose());
  await act(async () => { press(tree, "刷新"); });
  expect(tree.root.findByType(Modal).props.visible).toBe(false);
  expect(mockEvent).not.toHaveBeenCalled();
  act(() => tree.unmount());
});

test.each(["pending", "finished"])("kitchen does not reopen an unavailable portion (%s)", async state => {
  mockEatMealId = "meal";
  if (state === "pending") mockStore.set(storageKey, JSON.stringify(pendingRequest()));
  else mockList.mockResolvedValueOnce([meal(4, 0)]);
  const tree = await renderScreen();
  expect(tree.root.findByType(Modal).props.visible).toBe(false);
  expect(mockEvent).not.toHaveBeenCalled();
  act(() => tree.unmount());
});

test.each([
  ["我吃了", "0x1"], ["我吃了", "0.99999999999999999"], ["丢弃", "1e-1"],
])("%s rejects pasted non-decimal or over-precision portions (%s) before saving", async (action, raw) => {
  mockList.mockResolvedValue([meal(1, 1)]);
  const tree = await renderScreen();
  if (action === "丢弃") await act(async () => press(tree, "详情与更多"));
  await act(async () => { press(tree, action); });
  if (action === "我吃了") await act(async () => { press(tree, "自定义"); });
  act(() => tree.root.findByProps({ accessibilityLabel: "食用或丢弃份量" }).props.onChangeText(raw));
  await act(async () => { press(tree, "确认保存"); });
  expect(mockEvent).not.toHaveBeenCalled();
  expect(mockStore.has(storageKey)).toBe(false);
  expect(output(tree)).toContain("份量最多保留六位小数");
  act(() => tree.root.findByProps({ accessibilityLabel: "食用或丢弃份量" }).props.onChangeText("0.000001"));
  expect(output(tree)).not.toContain("份量最多保留六位小数");
  expect(button(tree, "确认保存").props.disabled).toBe(false);
  act(() => tree.unmount());
});

test("an oversized portion keeps the editor open and sends no mutation", async () => {
  mockList.mockResolvedValue([meal(1, 1)]);
  const tree = await renderScreen();
  await act(async () => { press(tree, "我吃了"); });
  await act(async () => { press(tree, "自定义"); });
  act(() => tree.root.findByProps({ accessibilityLabel: "食用或丢弃份量" }).props.onChangeText("2"));
  await act(async () => { press(tree, "确认保存"); });
  expect(output(tree)).toContain("不超过 1 份");
  expect(mockEvent).not.toHaveBeenCalled();
  expect(mockStore.has(storageKey)).toBe(false);
  expect(button(tree, "确认保存").props.disabled).toBe(false);
  act(() => tree.unmount());
});

test("a lost eating response dismisses the editor and exposes a single replay and the saved record", async () => {
  mockList.mockResolvedValue([meal(1, 1)]);
  mockEvent.mockRejectedValueOnce(new Error("网络连接不可用")).mockResolvedValueOnce({
    repeated: true, prepared_meal: meal(2, 0), diet_record: { id: 81, recorded_at: "2026-12-16", food_name: "饭", amount: "1份" },
  });
  const tree = await renderScreen();
  await act(async () => { press(tree, "我吃了"); });
  await act(async () => { press(tree, "确认保存"); });
  expect(tree.root.findByType(Modal).props.visible).toBe(false);
  expect(output(tree)).toContain("网络连接不可用");
  expect(mockStore.has(storageKey)).toBe(true);
  await act(async () => { press(tree, "重试原提交"); });
  expect(mockEvent.mock.calls[1]).toEqual(mockEvent.mock.calls[0]);
  expect(mockRandomUUID).toHaveBeenCalledTimes(1);
  expect(mockStore.has(storageKey)).toBe(false);
  expect(output(tree)).toContain("查看饮食记录");
  act(() => tree.unmount());
});

test("eating a previously prepared meal opens the record on its actual eating date", async () => {
  mockList.mockResolvedValue([{ ...meal(1, 1), planned_date: "2026-12-16" }]);
  mockEvent.mockResolvedValueOnce({
    repeated: false, prepared_meal: meal(2, 0),
    diet_record: { id: 92, recorded_at: "2026-12-17", food_name: "饭", amount: "1份" },
  });
  const tree = await renderScreen();
  try {
    await act(async () => { press(tree, "我吃了"); });
    expect(mockEvent).not.toHaveBeenCalled();
    expect(tree.root.findAllByType(TextInput)).toHaveLength(0);
    act(() => tree.root.findAllByType(TouchableOpacity).find(node => node.props.accessibilityLabel === "修改食用日期")!.props.onPress());
    act(() => tree.root.findByProps({ accessibilityLabel: "日期" }).props.onChangeText("2026-12-17"));
    await act(async () => { press(tree, "确认保存"); });
    expect(mockEvent).toHaveBeenCalledWith(mockAuthFetch, "meal", expect.objectContaining({
      type: "eat", recorded_at: "2026-12-17", servings: 1,
    }));
    await act(async () => { press(tree, "查看饮食记录"); });
    expect(mockPush).toHaveBeenCalledWith("/recipes", { section: "records", view_date: "2026-12-17", view_record_id: 92 });
  } finally { act(() => tree.unmount()); }
});

test("a stale second screen cannot overwrite a lost eating response or replace its key", async () => {
  const first = await renderScreen();
  const second = await renderScreen();
  try {
    mockRandomUUID.mockReturnValueOnce("original-eating-key");
    mockEvent.mockRejectedValueOnce(new Error("断网"));
    await act(async () => press(second, "详情与更多"));
    await act(async () => { press(first, "我吃了"); press(second, "丢弃"); });
    await act(async () => { press(first, "确认保存"); });
    const original = mockStore.get(storageKey);
    expect(original).toContain("original-eating-key");
    await act(async () => { press(second, "确认保存"); });
    expect(mockEvent).toHaveBeenCalledTimes(1);
    expect(mockStore.get(storageKey)).toBe(original);
    expect(second.root.findByType(Modal).props.visible).toBe(false);
    await act(async () => { press(second, "重试原提交"); });
    expect(mockEvent.mock.calls[1]).toEqual(mockEvent.mock.calls[0]);
    expect(mockStore.has(storageKey)).toBe(false);
    await act(async () => { press(first, "重试原提交"); });
    expect(mockEvent).toHaveBeenCalledTimes(2);
  } finally { act(() => { first.unmount(); second.unmount(); }); }
});

test("unallocated servings exclude reserved portions and keep exact decimal precision", async () => {
  mockList.mockResolvedValue([{ ...meal(1, 0.3), allocations: [
    { id: "one", status: "active", remainingServings: 0.1, plannedDate: "2099-09-10", mealType: "dinner", version: 1 },
  ] }]);
  const tree = await renderScreen();
  try {
    await act(async () => { press(tree, "我吃了"); });
    await act(async () => { press(tree, "未安排的份量"); });
    const field = tree.root.findByProps({ accessibilityLabel: "食用或丢弃份量" });
    expect(field.props.value).toBe("0.2");
    act(() => field.props.onChangeText("0.3"));
    await act(async () => { press(tree, "确认保存"); });
    expect(mockEvent).not.toHaveBeenCalled();
    expect(output(tree)).toContain("不超过 0.2 份");
    act(() => field.props.onChangeText("0.2"));
    await act(async () => { press(tree, "确认保存"); });
    expect(mockEvent.mock.calls[0][2]).toMatchObject({ allocation_id: null, servings: 0.2 });
  } finally { act(() => tree.unmount()); }
});

test("a late eating receipt cannot clear a newer pending operation", async () => {
  const event = deferred<unknown>();
  mockEvent.mockReturnValueOnce(event.promise);
  const tree = await renderScreen();
  try {
    await act(async () => { press(tree, "我吃了"); });
    await act(async () => { press(tree, "确认保存"); });
    const newer = JSON.stringify(pendingRequest("newer-unconfirmed-event"));
    mockStore.set(storageKey, newer);
    await act(async () => { event.resolve({ prepared_meal: meal(4, 0), repeated: true }); });
    expect(mockStore.get(storageKey)).toBe(newer);
    expect(output(tree)).toContain("重试原提交");
  } finally { act(() => tree.unmount()); }
});

test("a confirmed replay supersedes known older portions even if refreshing then fails", async () => {
  mockList.mockResolvedValueOnce([meal(1, 1)]).mockRejectedValue(new Error("断网"));
  mockStore.set(storageKey, JSON.stringify(pendingRequest()));
  mockEvent.mockResolvedValue({ prepared_meal: meal(2, 0), repeated: true });
  const tree = await renderScreen();
  try {
    await act(async () => { press(tree, "重试原提交"); });
    expect(output(tree)).toContain("断网");
    expect(output(tree)).not.toContain("我吃了");
  } finally { act(() => tree.unmount()); }
});

test("a version conflict reloads the other device's portions without retrying a rejected meal event", async () => {
  mockList.mockResolvedValueOnce([meal(1, 2)]).mockResolvedValue([meal(2, 1.5)]);
  mockEvent.mockRejectedValueOnce(Object.assign(new ApiError("待吃餐已变化，请刷新后重试", 409),
    { status: 409, code: "PREPARED_MEAL_VERSION_CONFLICT" }));
  const tree = await renderScreen();
  try {
    await act(async () => { press(tree, "我吃了"); });
    await act(async () => { press(tree, "确认保存"); });
    expect(output(tree)).toContain("本次操作未保存");
    expect(output(tree)).toContain("1.5");
    expect(mockStore.has(storageKey)).toBe(false);
    await act(async () => { press(tree, "刷新"); });
    expect(mockList).toHaveBeenLastCalledWith(mockAuthFetch, { cache: "no-store" });
    expect(output(tree)).not.toContain("本次操作未保存");
    expect(mockEvent).toHaveBeenCalledTimes(1);
  } finally { act(() => tree.unmount()); }
});

test("resuming supersedes a slow list response and preserves an unconfirmed event without replay", async () => {
  const listener = jest.spyOn(AppState, "addEventListener");
  const stale = deferred<PreparedMeal[]>();
  const request = JSON.stringify(pendingRequest());
  mockStore.set(storageKey, request);
  mockList.mockReturnValueOnce(stale.promise).mockResolvedValue([meal(4, 0.625)]);
  const tree = await renderScreen();
  try {
    await act(async () => { for (const [event, handler] of listener.mock.calls) if (event === "change") handler("active"); });
    await act(async () => { stale.resolve([meal(3, 1)]); });
    expect(output(tree)).toContain("0.625");
    expect(output(tree)).toContain("重试原提交");
    expect(mockStore.get(storageKey)).toBe(request);
    expect(mockEvent).not.toHaveBeenCalled();
  } finally { act(() => tree.unmount()); }
});

test("each disclosure belongs to its meal and history never offers another serving", async () => {
  mockList.mockResolvedValue([
    { ...meal(2, 1), food_name: "豆腐", storage_location: "冷藏", nutrition_per_serving: { calories: 0, protein: 12 } },
    { ...meal(3, 0.5), id: "soup", food_name: "菌菇汤" },
    { ...meal(4, 0), id: "done", food_name: "炒饭" },
  ]);
  const tree = await renderScreen();
  const actions = (label: string) => tree.root.findAllByType(TouchableOpacity)
    .filter(node => node.findAllByType(Text).some(text => text.props.children === label));
  expect(actions("我吃了")).toHaveLength(2);
  expect(actions("丢弃")).toHaveLength(0);
  expect(output(tree)).toContain("冷藏");
  expect(output(tree)).not.toContain("炒饭");
  await act(async () => press(tree, "详情与更多"));
  expect(output(tree)).toContain("0 kcal · 蛋白质 12g");
  await act(async () => actions("详情与更多")[0].props.onPress());
  expect(output(tree)).toContain("营养未记录");
  expect(output(tree)).not.toContain("蛋白质 12g");
  await act(async () => press(tree, "用这次制作晒饭"));
  expect(mockPush).toHaveBeenCalledWith("/post-create", { source: "meal:soup" });
  await act(async () => press(tree, "查看记录"));
  expect(output(tree)).toContain("炒饭");
  expect(actions("我吃了")).toHaveLength(2);
  expect(mockEvent).not.toHaveBeenCalled();
  act(() => tree.unmount());
});

test("discard and reschedule wait for confirmation, and rescheduling never presents an eating receipt", async () => {
  mockEvent.mockResolvedValue({ prepared_meal: meal(4, 1), repeated: false });
  const tree = await renderScreen();
  await act(async () => press(tree, "详情与更多"));
  await act(async () => press(tree, "丢弃"));
  await act(async () => tree.root.findByType(Modal).props.onRequestClose());
  await act(async () => press(tree, "延期"));
  expect(mockEvent).not.toHaveBeenCalled();
  expect(AsyncStorage.setItem).not.toHaveBeenCalled();
  await act(async () => press(tree, "确认保存"));
  expect(mockEvent).toHaveBeenCalledTimes(1);
  expect(mockEvent.mock.calls[0][2]).toMatchObject({ type: "reschedule" });
  expect(mockEvent.mock.calls[0][2]).not.toHaveProperty("servings");
  expect(output(tree)).toContain("已调整计划日期");
  expect(output(tree)).not.toContain("查看饮食记录");
  act(() => tree.unmount());
});
