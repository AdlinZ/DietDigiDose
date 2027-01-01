import React from "react";
import renderer, { act } from "react-test-renderer";
import { ActivityIndicator, AppState, Alert, Modal, Platform, Text, TextInput, TouchableOpacity, View } from "react-native";
import type { DietRecord } from "@/services/api";

const mockList = jest.fn();
const mockInvalidateLists = jest.fn();
const mockCreate = jest.fn();
const mockRemove = jest.fn();
const mockUpdate = jest.fn();
const mockCorrect = jest.fn();
const mockVision = jest.fn();
const mockWait = jest.fn();
const mockPick = jest.fn();
const mockAuthFetch = jest.fn();
const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn(), setParams: jest.fn(), canGoBack: () => true };
let mockUser: { id: number } | null = { id: 1 };
let mockSessionGeneration = 1;
let mockParams: Record<string, string> = {};

jest.mock("@/services/api", () => ({
  dietApi: { invalidateLists: (...args: unknown[]) => mockInvalidateLists(...args), list: (...args: unknown[]) => mockList(...args), create: (...args: unknown[]) => mockCreate(...args), update: (...args: unknown[]) => mockUpdate(...args), correctPortion: (...args: unknown[]) => mockCorrect(...args), remove: (...args: unknown[]) => mockRemove(...args) },
  aiApi: { visionFood: (...args: unknown[]) => mockVision(...args) },
  waitForAgentRun: (...args: unknown[]) => mockWait(...args),
  ApiError: class extends Error {},
}));
jest.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: mockUser, isAuthenticated: Boolean(mockUser), sessionGeneration: mockSessionGeneration }),
  useAuthFetch: () => mockAuthFetch,
}));
jest.mock("@/hooks/useSafeRouter", () => ({ useSafeRouter: () => mockRouter, useSafeSearchParams: () => mockParams }));
jest.mock("@/hooks/useHealthSummary", () => ({ useHealthSummary: () => ({ profile: null, targetCalories: 2000, targetLabel: "系统参考，尚未设置目标", error: "" }) }));
jest.mock("@/hooks/usePendingDietSave", () => ({ usePendingDietSave: () => ({ save: (input: unknown) => mockCreate(mockAuthFetch, input), pending: null, error: "", ready: true }) }));
jest.mock("expo-router", () => ({ useFocusEffect: (callback: () => void) => require("react").useEffect(callback, [callback]) }));
jest.mock("@/components/Screen", () => ({ Screen: ({ children }: { children: React.ReactNode }) => children }));
jest.mock("@/components/ThemedFontAwesome6", () => "Icon");
jest.mock("expo-image-picker", () => ({ MediaTypeOptions: { Images: "images" }, launchImageLibraryAsync: (...args: unknown[]) => mockPick(...args) }));

jest.mock("./TodayWaterCard", () => ({ __esModule: true, default: ({date}: {date: string}) => "WATER_DAY_" + date }));
jest.mock("./RecordHistoryTotals", () => ({ __esModule: true, default: () => null }));
jest.mock("@/screens/inventory", () => ({ RecipeLibraryScreen: () => null }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
import JournalRoute from "@/app/(tabs)/recipes";

import DietRecordScreen from "./index";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
function record(name: string, date = "2026-09-20"): DietRecord {
  return { id: 1, food_name: name, meal_type: "午餐", amount: "1份", calories: 345, protein: 10, carbs: 20, fat: 5, recorded_at: date, recorded_time: "12:00", image_url: null };
}
function press(tree: renderer.ReactTestRenderer, label: string) {
  const button = tree.root.findAllByType(TouchableOpacity).find(node => node.props.accessibilityLabel === label || node.findAllByType(Text).some(text => text.props.children === label));
  if (!button) throw new Error(`Missing button: ${label}`);
  button.props.onPress();
}
function output(tree: renderer.ReactTestRenderer) { return JSON.stringify(tree.toJSON()); }
function hasDayDot(tree: renderer.ReactTestRenderer, label: string) {
  const day = tree.root.findAllByType(TouchableOpacity).find(node => node.props.accessibilityLabel === label)!;
  return day.findAllByType(View).some(node => String(node.props.className).includes("absolute bottom-1") && String(node.props.className).includes("bg-brand-fill"));
}
async function renderScreen() {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<DietRecordScreen />); });
  return tree;
}

test.each([
  { name: 'all unknown', values: [null], expected: '未知', incomplete: true },
  { name: 'known subtotal', values: [null, 120], expected: '已知 120', incomplete: true },
  { name: 'actual zero', values: [0], expected: '0', remaining: '2000 kcal', incomplete: false },
  { name: 'decimal sum', values: [0.1, 0.2], expected: '0.3', remaining: '1999.7 kcal', incomplete: false },
  { name: 'small calorie value', values: [0.04], expected: '0.04', remaining: '1999.96 kcal', incomplete: false },
])('daily totals distinguish $name from complete intake', async ({ values, expected, remaining, incomplete }) => {
  mockList.mockResolvedValue(values.map((value, i) => ({ ...record(`餐次${i}`), id: i + 1,
    calories: value, protein: value, carbs: value, fat: value })));
  const tree = await renderScreen();
  const text = output(tree);
  expect(tree.root.findAllByType(Text).some(node => node.props.children === expected)).toBe(true);
  if (incomplete) {
    expect(text).toContain('热量数据不全');
    expect(text).toContain('暂不计算剩余额度');
    expect(text).not.toContain('剩余可摄入');
    expect(text).not.toContain('目标已达成');
  } else {
    expect(text).toContain('剩余可摄入');
    expect(text).toContain(remaining!);
    expect(text).not.toContain('热量数据不全');
  }
  act(() => tree.unmount());
});

test("an empty day is not described as incomplete nutrition", async () => {
  const tree = await renderScreen();
  expect(output(tree)).not.toContain('热量数据不全');
  expect(output(tree)).not.toContain('部分记录未填写热量');
  act(() => tree.unmount());
});

// React Native transforms some native components lazily on the first render.
// Keep that cold-start work in bounded setup, outside the behavioral test timeout.
beforeAll(async () => {
  mockList.mockResolvedValue([]);
  const tree = await renderScreen();
  act(() => tree.unmount());
}, 30_000);

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers().setSystemTime(new Date(2026, 8, 20, 12));
  mockUser = { id: 1 };
  mockSessionGeneration = 1;
  mockParams = {};
  mockList.mockReset().mockResolvedValue([]);
  mockCreate.mockReset().mockResolvedValue(record("已保存"));
  mockRemove.mockReset().mockResolvedValue({});
  mockRouter.setParams.mockImplementation(() => { mockParams = {}; });
  jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
});
afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

test("a cross-midnight receipt opens the saved day and row without starting a new record", async () => {
  jest.setSystemTime(new Date(2026, 11, 14, 0, 3));
  mockParams = { view_date: "2026-12-13", view_record_id: "42" };
  mockList.mockImplementation((_fetch, date) => Promise.resolve(date === "2026-12-13"
    ? [{ ...record("已存的煲仔饭", date), id: 42, amount: "2份", recorded_time: "23:58" }]
    : []));
  const tree = await renderScreen();
  expect(mockList).toHaveBeenCalledWith(mockAuthFetch, "2026-12-13");
  expect(output(tree)).toContain("这天吃了什么");
  expect(output(tree)).toContain("已存的煲仔饭");
  expect(tree.root.findAllByType(View).some(node => node.props.className?.includes("border-brand")
    && node.findAllByType(Text).some(text => text.props.children === "已存的煲仔饭"))).toBe(true);
  expect(tree.root.findAllByType(Modal).some(modal => modal.props.visible)).toBe(false);
  expect(mockCreate).not.toHaveBeenCalled();
  act(() => tree.unmount());
});

test("a late response for another date cannot replace current records or nutrition", async () => {
  const older = deferred<DietRecord[]>();
  mockList.mockImplementation((_fetch, date) => Promise.resolve(date === "2026-09-20" ? [record("今天餐食")] : []));
  const tree = await renderScreen();
  expect(output(tree)).toContain("今天餐食");
  mockList.mockImplementation((_fetch, date) => date === "2026-09-19" ? older.promise : Promise.resolve([record("当前餐食", date)]));
  await act(async () => { press(tree, "周六 19日"); });
  expect(output(tree)).not.toContain("今天餐食");
  expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(1);
  await act(async () => { press(tree, "周五 18日"); });
  const currentOutput = output(tree);
  await act(async () => { older.resolve([record("迟到餐食", "2026-09-19")]); });
  expect(output(tree)).toBe(currentOutput);
  expect(output(tree)).toContain("当前餐食");
  act(() => tree.unmount());
});

test("an old request failure cannot stop the selected date's loading state", async () => {
  const older = deferred<DietRecord[]>();
  const current = deferred<DietRecord[]>();
  const tree = await renderScreen();
  mockList.mockImplementation((_fetch, date) => date === "2026-09-19" ? older.promise : current.promise);
  await act(async () => { press(tree, "周六 19日"); });
  await act(async () => { press(tree, "周五 18日"); });
  await act(async () => { older.reject(new Error("old request failed")); });
  expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(1);
  await act(async () => { current.resolve([record("新日期餐食", "2026-09-18")]); });
  expect(output(tree)).toContain("新日期餐食");
  act(() => tree.unmount());
});

test.each(["account", "session"])("drops previous %s records and pending daily/weekly responses", async change => {
  mockList.mockResolvedValue([record("原账号餐食")]);
  const tree = await renderScreen();
  const older = deferred<DietRecord[]>();
  mockList.mockReturnValue(older.promise);
  await act(async () => { press(tree, "查看更早七天"); });
  const current = deferred<DietRecord[]>();
  mockList.mockReturnValue(current.promise);
  if (change === "account") mockUser = { id: 2 };
  else mockSessionGeneration += 1;
  await act(async () => { tree.update(<DietRecordScreen />); });
  expect(output(tree)).not.toContain("原账号餐食");
  await act(async () => { older.resolve([record("旧会话迟到餐食")]); });
  expect(output(tree)).not.toContain("旧会话迟到餐食");
  expect(hasDayDot(tree, "周日 13日")).toBe(false);
  expect(tree.root.findAllByType(ActivityIndicator)).toHaveLength(1);
  await act(async () => { current.resolve([record("新会话餐食")]); });
  expect(output(tree)).toContain("新会话餐食");
  expect(hasDayDot(tree, "周日 13日")).toBe(true);
  act(() => tree.unmount());
});

test("returning to a week cannot reuse its earlier pending counts", async () => {
  const firstWeek = deferred<DietRecord[]>();
  mockList.mockReturnValue(firstWeek.promise);
  const tree = await renderScreen();
  mockList.mockResolvedValue([]);
  await act(async () => { press(tree, "查看更早七天"); });
  await act(async () => { press(tree, "查看较新七天"); });
  expect(hasDayDot(tree, "今天 20日")).toBe(false);
  await act(async () => { firstWeek.resolve([record("旧周查询")]); });
  expect(hasDayDot(tree, "今天 20日")).toBe(false);
  expect(output(tree)).not.toContain("旧周查询");
  act(() => tree.unmount());
});

test("a save finishing on another date only refreshes week counts and keeps a new form", async () => {
  const save = deferred<DietRecord>();
  mockCreate.mockReturnValue(save.promise);
  const tree = await renderScreen();
  await act(async () => { press(tree, "记录一餐"); });
  await act(async () => { press(tree, "餐别、营养及其他详情"); });
  await act(async () => { press(tree, "水煮蛋"); });
  await act(async () => { press(tree, "保存这餐"); });
  expect(mockCreate.mock.calls[0][1]).toMatchObject({ recorded_at: "2026-09-20", food_name: "水煮蛋" });
  await act(async () => { press(tree, "关闭记餐弹层"); press(tree, "周六 19日"); });
  await act(async () => { press(tree, "记录一餐"); });
  await act(async () => { press(tree, "餐别、营养及其他详情"); });
  await act(async () => { press(tree, "全麦面包"); });
  const calls = mockList.mock.calls.length;
  await act(async () => { save.resolve(record("旧日期已保存")); });
  expect(mockList).toHaveBeenCalledTimes(calls + 7);
  expect(tree.root.findAllByType(Modal).find(node => node.props.animationType === "slide")!.props.visible).toBe(true);
  expect(tree.root.findAllByType(TextInput).some(node => node.props.value === "全麦面包")).toBe(true);
  act(() => tree.unmount());
});

test("an old delete confirmation cannot start a request after an account switch", async () => {
  mockList.mockResolvedValue([record("待删除餐食")]);
  const tree = await renderScreen();
  await act(async () => { press(tree, "编辑待删除餐食"); });
  await act(async () => { press(tree, "删除待删除餐食"); });
  const confirm = jest.mocked(Alert.alert).mock.calls.at(-1)![2]!.find(button => button.text === "删除")!.onPress!;
  mockUser = { id: 2 };
  mockList.mockResolvedValue([]);
  await act(async () => { tree.update(<DietRecordScreen />); });
  await act(async () => { confirm(); });
  expect(mockRemove).not.toHaveBeenCalled();
  act(() => tree.unmount());
});

test("a deletion finishing on another date refreshes week counts without changing daily records", async () => {
  const removal = deferred<unknown>();
  mockRemove.mockReturnValue(removal.promise);
  mockList.mockResolvedValue([record("删除中的餐食")]);
  const tree = await renderScreen();
  await act(async () => { press(tree, "编辑删除中的餐食"); });
  await act(async () => { press(tree, "删除删除中的餐食"); });
  const confirm = jest.mocked(Alert.alert).mock.calls.at(-1)![2]!.find(button => button.text === "删除")!.onPress!;
  await act(async () => { confirm(); });
  mockList.mockResolvedValue([record("另一天的餐食", "2026-09-19")]);
  await act(async () => { press(tree, "周六 19日"); });
  const calls = mockList.mock.calls.length;
  await act(async () => { removal.resolve({}); });
  expect(mockList).toHaveBeenCalledTimes(calls + 7);
  expect(output(tree)).toContain("另一天的餐食");
  act(() => tree.unmount());
});

test.each(["save", "delete"])("a completed %s refreshes its date after leaving and returning", async action => {
  const mutation = deferred<unknown>();
  mockCreate.mockReturnValue(mutation.promise);
  mockRemove.mockReturnValue(mutation.promise);
  mockList.mockResolvedValue([record("变更前餐食")]);
  const tree = await renderScreen();
  if (action === "save") {
    await act(async () => { press(tree, "记录一餐"); });
    await act(async () => { press(tree, "餐别、营养及其他详情"); });
  await act(async () => { press(tree, "水煮蛋"); });
    await act(async () => { press(tree, "保存这餐"); });
    await act(async () => { press(tree, "关闭记餐弹层"); });
  } else {
    await act(async () => { press(tree, "编辑变更前餐食"); });
  await act(async () => { press(tree, "删除变更前餐食"); });
    const confirm = jest.mocked(Alert.alert).mock.calls.at(-1)![2]!.find(button => button.text === "删除")!.onPress!;
    await act(async () => { confirm(); });
  }
  await act(async () => { press(tree, "周六 19日"); });
  await act(async () => { press(tree, "今天 20日"); });
  expect(output(tree)).toContain("变更前餐食");
  const calls = mockList.mock.calls.length;
  mockList.mockResolvedValue(action === "save" ? [record("变更后餐食")] : []);
  await act(async () => { mutation.resolve({}); });
  expect(mockList).toHaveBeenCalledTimes(calls + 8);
  expect(output(tree)).not.toContain("变更前餐食");
  expect(hasDayDot(tree, "今天 20日")).toBe(action === "save");
  if (action === "save") expect(output(tree)).toContain("变更后餐食");
  act(() => tree.unmount());
});

test("a late photo recognition cannot overwrite a newly opened meal form", async () => {
  const vision = deferred<unknown>();
  mockPick.mockResolvedValue({ canceled: false, assets: [{ uri: "photo.jpg", base64: "image" }] });
  mockVision.mockReturnValue(vision.promise);
  const tree = await renderScreen();
  await act(async () => { press(tree, "拍照识别第一餐"); });
  await act(async () => { press(tree, "关闭记餐弹层"); });
  await act(async () => { press(tree, "记录一餐"); });
  await act(async () => { press(tree, "餐别、营养及其他详情"); });
  await act(async () => { press(tree, "水煮蛋"); });
  await act(async () => { vision.resolve({ data: { foodName: "旧照片餐食" }, run: { id: "old", status: "completed" } }); });
  expect(mockWait).not.toHaveBeenCalled();
  expect(tree.root.findAllByType(TextInput).some(node => node.props.value === "水煮蛋")).toBe(true);
  expect(tree.root.findAllByType(TextInput).some(node => node.props.value === "旧照片餐食")).toBe(false);
  act(() => tree.unmount());
});

test("prefilling a historical date keeps the meal form and local calendar label", async () => {
  mockParams = { prefill_food: "预填餐食", recorded_at: "2026-09-18", prefill_calories: "321" };
  const tree = await renderScreen();
  expect(output(tree)).toContain("9月18日 周五");
  expect(tree.root.findAllByType(Modal).find(node => node.props.animationType === "slide")!.props.visible).toBe(true);
  expect(tree.root.findAllByType(TextInput).some(node => node.props.value === "预填餐食")).toBe(true);
  await act(async () => { press(tree, "保存这餐"); });
  expect(mockCreate.mock.calls[0][1]).toMatchObject({ recorded_at: "2026-09-18", food_name: "预填餐食", calories: 321 });
  act(() => tree.unmount());
});

test("photo nutrition replaces a preset with actual zero, decimals and unknown values", async () => {
  mockPick.mockResolvedValue({ canceled: false, assets: [{ uri: "water.jpg", base64: "image" }] });
  mockVision.mockResolvedValue({ data: { foodName: "识别饮品", confidence: 0.97, calories: 0, proteinGrams: null, carbsGrams: 0.04 }, run: { id: "photo", status: "completed" } });
  mockWait.mockResolvedValue({ id: "photo", status: "completed" });
  const tree = await renderScreen();
  await act(async () => { press(tree, "记录一餐"); });
  await act(async () => { press(tree, "餐别、营养及其他详情"); });
  await act(async () => { press(tree, "水煮蛋"); });
  await act(async () => { press(tree, "AI 智能拍照识菜"); });
  await act(async () => { press(tree, "保存这餐"); });
  expect(mockCreate.mock.calls[0][1]).toMatchObject({
    food_name: "识别饮品", amount: "", calories: 0, protein: null, carbs: 0.04, fat: null,
  });
  act(() => tree.unmount());
});

test("returning to the journal gets fresh records and weekly counts from another device", async () => {
  const listener = jest.spyOn(AppState, "addEventListener");
  const tree = await renderScreen();
  try {
    mockList.mockClear().mockResolvedValue([record("另一端吃的双茄")]);
    await act(async () => { for (const [event, handler] of listener.mock.calls) if (event === "change") handler("active"); });
    expect(output(tree)).toContain("另一端吃的双茄");
    expect(new Set(mockList.mock.calls.map(call => call[1])).size).toBe(7);
    expect(mockInvalidateLists).toHaveBeenCalledWith(mockAuthFetch);
    expect(mockInvalidateLists.mock.invocationCallOrder[0]).toBeLessThan(mockList.mock.invocationCallOrder[0]);
  } finally { act(() => tree.unmount()); }
});


test("history expands the seven-day trend with separate unknown, zero and failed states", async () => {
  const { addLocalDays, toLocalDateKey } = require("@/utils/date") as typeof import("@/utils/date");
  const current = toLocalDateKey();
  const yesterday = toLocalDateKey(addLocalDays(-1));
  const twoDaysAgo = toLocalDateKey(addLocalDays(-2));
  const threeDaysAgo = toLocalDateKey(addLocalDays(-3));
  mockList.mockImplementation(async (_fetch: unknown, date: string) => {
    if (date === threeDaysAgo) throw new Error("isolated offline day");
    if (date === current) return [{ ...record("未知份量", date), calories: null }];
    if (date === yesterday) return [{ ...record("无热量", date), calories: 0 }];
    if (date === twoDaysAgo) return [{ ...record("测试餐", date), calories: 200 }];
    return [];
  });
  const tree = await renderScreen();
  try {
    expect(output(tree)).not.toContain("热量齐全的");
    act(() => press(tree, "7 日热量趋势"));
    const labels = tree.root.findAllByType(Text).map(node =>
      React.Children.toArray(node.props.children).filter(child => typeof child === "string" || typeof child === "number").join(""));
    expect(labels).toContain("热量齐全的 2 天均值 100 kcal");
    expect(labels).toContain("0 kcal");
    expect(labels).toContain("热量未知");
    expect(labels).toContain("未读取");
    expect(labels).toContain("未记录");
  } finally { act(() => tree.unmount()); }
});


test("edits the original manual entry without creating another", async () => {
  const original = record("测试午餐");
  mockList.mockResolvedValue([original]);
  mockUpdate.mockResolvedValue({ ...original, food_name: "已修正午餐" });
  const tree = await renderScreen();
  await act(async () => { press(tree, "编辑测试午餐"); });
  const name = tree.root.findAllByType(TextInput).find(node => node.props.value === "测试午餐")!;
  act(() => name.props.onChangeText("已修正午餐"));
  await act(async () => { press(tree, "保存修改"); });
  expect(mockUpdate).toHaveBeenCalledWith(mockAuthFetch, original.id, expect.objectContaining({ food_name: "已修正午餐" }));
  expect(mockCreate).not.toHaveBeenCalled();
  act(() => tree.unmount());
});

test("linked intake offers a portion correction, not a manual overwrite", async () => {
  mockList.mockResolvedValue([{ ...record("关联餐"), prepared_meal_id: "test-meal" }]);
  const tree = await renderScreen();
  expect(tree.root.findAllByProps({ accessibilityLabel: "编辑关联餐" })).toHaveLength(0);
  mockCorrect.mockResolvedValue({ ...record("关联餐"), amount: "0.5份" });
  await act(async () => { press(tree, "更正份量关联餐"); });
  const field = tree.root.findAllByType(TextInput).find(node => node.props.accessibilityLabel === "实际食用份量")!;
  act(() => field.props.onChangeText("0.5"));
  await act(async () => { press(tree, "保存修改"); });
  expect(mockCorrect).toHaveBeenCalledWith(mockAuthFetch, 1, 0.5, 1);
  expect(mockUpdate).not.toHaveBeenCalled();
  await act(async () => { press(tree, "更正份量关联餐"); });
  expect(tree.root.findAllByProps({ accessibilityLabel: "删除关联餐" }).length).toBeGreaterThan(0);
  act(() => tree.unmount());
});

test("web deletion presents explicit cancel and delete choices", async () => {
  const original = Platform.OS;
  const originalWindow = globalThis.window;
  Object.defineProperty(globalThis, "window", { value: { addEventListener: jest.fn(), removeEventListener: jest.fn() }, configurable: true });
  Object.defineProperty(Platform, "OS", { value: "web", configurable: true });
  let tree: renderer.ReactTestRenderer | undefined;
  try {
    mockList.mockResolvedValue([record("网页验收餐")]);
    tree = await renderScreen();
    await act(async () => { press(tree!, "编辑网页验收餐"); });
  await act(async () => { press(tree!, "删除网页验收餐"); });
    expect(output(tree)).toContain("确认删除");
    await act(async () => { press(tree!, "取消"); });
    expect(mockRemove).not.toHaveBeenCalled();
    await act(async () => { press(tree!, "编辑网页验收餐"); });
  await act(async () => { press(tree!, "删除网页验收餐"); });
    await act(async () => { press(tree!, "删除"); });
    expect(mockRemove).toHaveBeenCalledTimes(1);
    expect(mockRemove).toHaveBeenCalledWith(mockAuthFetch, 1, undefined);
  } finally {
    if (tree) act(() => tree!.unmount());
    Object.defineProperty(Platform, "OS", { value: original, configurable: true });
    Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true });
  }
});


test.each([
  { choice: "12月31日，今天", expected: "12月31日 周四" },
  { choice: "今天 31日", expected: "12月31日 周四" },
  { choice: "选择今天", expected: "1月1日 周五" },
])("date selection distinguishes a specific day from the Today shortcut: $choice", async ({ choice, expected }) => {
  jest.setSystemTime(new Date(2026, 11, 31, 23, 59, 59));
  mockParams = { view_date: "2026-12-30" };
  const tree = await renderScreen();
  try {
    if (choice !== "今天 31日") await act(async () => press(tree, "打开月历选择日期"));
    await act(async () => press(tree, choice));
    expect(output(tree)).toContain("12月31日 周四");
    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(output(tree)).toContain(expected);
  } finally { act(() => tree.unmount()); }
});

test("the first date in the seven-day strip stays selected and visible after midnight", async () => {
  jest.setSystemTime(new Date(2026, 11, 31, 23, 59, 59));
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<DietRecordScreen embedded />); });
  try {
    await act(async () => press(tree, "周五 25日"));
    await act(async () => { jest.advanceTimersByTime(1000); });
    const day = tree.root.findAllByType(TouchableOpacity).find(node => node.props.accessibilityLabel === "周五 25日");
    expect(day?.props.accessibilityState.selected).toBe(true);
    expect(output(tree)).toContain("12月25日 周五");
    await act(async () => press(tree, "回今天"));
    expect(output(tree)).toContain("1月1日 周五");
  } finally { act(() => tree.unmount()); }
});

test.each(["default", "manual", "draft"])("focused journal crosses New Year without a resume event: %s", async mode => {
  jest.setSystemTime(new Date(2026, 11, 31, 23, 59, 59));
  mockList.mockImplementation((_auth, date) => Promise.resolve([record("meal-" + date, date)]));
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<DietRecordScreen embedded />); });
  try {
    if (mode === "manual") await act(async () => press(tree, "周三 30日"));
    if (mode === "draft") await act(async () => press(tree, "编辑meal-2026-12-31"));
    const original = mode === "manual" ? "2026-12-30" : "2026-12-31";
    expect(output(tree)).toContain("meal-" + original);
    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(tree.root.findAllByProps({ accessibilityLabel: "今天 1日" }).length).toBeGreaterThan(0);
    expect(output(tree)).toContain("meal-" + (mode === "default" ? "2027-01-01" : original));
    if (mode === "manual") await act(async () => press(tree, "回今天"));
    if (mode === "draft") {
      const form = tree.root.findAllByType(Modal).find(m => m.props.visible)!;
      await act(async () => form.props.onRequestClose());
    }
    expect(output(tree)).toContain("meal-2027-01-01");
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  } finally { act(() => tree.unmount()); }
});

test.each([{mode:"default", expected:"NEW_DAY_MEAL"}, {mode:"history", expected:"HISTORY_MEAL"}, {mode:"draft", expected:"OLD_DAY_MEAL"}])("embedded journal across midnight: $mode", async ({mode, expected}) => {
  jest.setSystemTime(new Date(2026, 11, 19, 23, 59));
  if (mode === "history") mockParams = { view_date: "2026-12-18", view_record_id: "1" };
  const listener = jest.spyOn(AppState, "addEventListener");
  mockList.mockImplementation((_fetch, date) => Promise.resolve(date === "2026-12-19" ? [record("OLD_DAY_MEAL", date)] : date === "2026-12-20" ? [record("NEW_DAY_MEAL", date)] : date === "2026-12-18" ? [record("HISTORY_MEAL", date)] : []));
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<DietRecordScreen embedded />); });
  try {
    expect(output(tree)).toContain(mode === "history" ? "HISTORY_MEAL" : "OLD_DAY_MEAL");
    if (mode === "draft") {
      await act(async () => { press(tree, "编辑OLD_DAY_MEAL"); });
      expect(tree.root.findAllByType(Modal).some(m => m.props.visible)).toBe(true);
    }
    jest.setSystemTime(new Date(2026, 11, 20, 0, 1));
    await act(async () => {
      for (const [event, handler] of [...listener.mock.calls]) if (event === "change") handler("active");
    });
    expect(output(tree)).toContain(expected);
    expect(output(tree)).not.toContain("WATER_DAY_");
    if (mode === "draft") {
      const openModal = tree.root.findAllByType(Modal).find(m => m.props.visible)!;
      expect(openModal).toBeDefined();
      await act(async () => { openModal.props.onRequestClose(); });
      expect(output(tree)).toContain("NEW_DAY_MEAL");
    }
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  } finally { act(() => tree.unmount()); }
});

test("journal statistics owns water and trends; record editing remains on records for the same selected date", async () => {
  mockList.mockImplementation((_auth, date) => Promise.resolve(date === "2026-09-19" ? [record("统计测试餐", date)] : []));
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<DietRecordScreen embedded />); });
  try {
    await act(async () => press(tree, "周六 19日"));
    expect(output(tree)).toContain("统计测试餐");
    expect(output(tree)).not.toContain("WATER_DAY_");
    expect(output(tree)).not.toContain("7 日热量趋势");
    await act(async () => tree.update(<DietRecordScreen embedded panel="stats" />));
    expect(output(tree)).toContain("WATER_DAY_2026-09-20");
    expect(output(tree)).toContain("7 日热量趋势");
    expect(output(tree)).toContain("24 小时饮食时间图");
    expect(output(tree)).not.toContain("编辑统计测试餐");
    await act(async () => tree.update(<DietRecordScreen embedded panel="records" />));
    expect(output(tree)).toContain("编辑统计测试餐");
    expect(output(tree)).not.toContain("WATER_DAY_");
    expect(mockCreate).not.toHaveBeenCalled();
  } finally { act(() => tree.unmount()); }
});
test("create form defaults to dish, amount and time; optional values remain hidden until disclosed", async () => {
  const tree = await renderScreen();
  try {
    await act(async () => { press(tree, "记录一餐"); });
    const fields = () => tree.root.findAllByType(TextInput).map(node => node.props.accessibilityLabel);
    expect(fields()).toEqual(["食物名称","份量","进食时间"]);
    await act(async () => { press(tree, "餐别、营养及其他详情"); });
    expect(fields()).toEqual(expect.arrayContaining(["餐别","卡路里","蛋白质","碳水化合物","脂肪"]));
    const calories=tree.root.findAllByType(TextInput).find(node=>node.props.accessibilityLabel==="卡路里")!;
    act(()=>calories.props.onChangeText("0"));
    await act(async()=>{press(tree,"餐别、营养及其他详情");});
    const name=tree.root.findAllByType(TextInput).find(node=>node.props.accessibilityLabel==="食物名称")!;
    act(()=>name.props.onChangeText("牛肉面"));
    await act(async()=>{press(tree,"保存这餐");});
    expect(mockCreate).toHaveBeenCalledWith(mockAuthFetch,expect.objectContaining({food_name:"牛肉面",calories:0,protein:null,carbs:null,fat:null,recorded_at:"2026-09-20"}));
  }finally { act(()=>tree.unmount());}
});
test.each([null,"12:00"])("editing an existing time %s preserves the original time without guessing",async recordedTime=>{
  const original={...record("老记录"),recorded_time:recordedTime,calories:null,protein:null,carbs:null,fat:null};
  mockList.mockResolvedValue([original]);
  mockUpdate.mockResolvedValue(original);
  const tree=await renderScreen();
  try{
    await act(async()=>{press(tree,"编辑老记录");});
    const time=tree.root.findAllByType(TextInput).find(n=>n.props.accessibilityLabel==="进食时间")!;
    expect(time.props.value).toBe(recordedTime??"");
    const amount=tree.root.findAllByType(TextInput).find(n=>n.props.accessibilityLabel==="份量")!;
    act(()=>amount.props.onChangeText("2份"));
    await act(async()=>press(tree,"保存修改"));
    expect(mockUpdate).toHaveBeenCalledWith(mockAuthFetch,original.id,expect.objectContaining({amount:"2份",recorded_time:recordedTime,calories:null,protein:null}));
    expect(mockCreate).not.toHaveBeenCalled();
  }finally{act(()=>tree.unmount());}
});
test("quick add route always targets today even if the diary has selected yesterday",async()=>{
  mockList.mockResolvedValue([]);
  const tree=await renderScreen();
  try{
    await act(async()=>press(tree,"周六 19日"));
    mockParams={action:"add"};
    await act(async()=>tree.update(<DietRecordScreen/>));
    expect(output(tree)).toContain("记入今天");
    const name=tree.root.findAllByType(TextInput).find(n=>n.props.accessibilityLabel==="食物名称")!;
    act(()=>name.props.onChangeText("牛肉面"));
    await act(async()=>press(tree,"保存这餐"));
    expect(mockCreate).toHaveBeenCalledWith(mockAuthFetch,expect.objectContaining({recorded_at:"2026-09-20",food_name:"牛肉面",calories:null}));
  }finally{act(()=>tree.unmount());}
});
test("failed daily read remains distinct from empty, and retry restores records",async()=>{
  mockList.mockRejectedValue(new Error("isolated offline"));
  const tree=await renderScreen();
  try{
    expect(output(tree)).toContain("未能读取当日食记");
    expect(output(tree)).not.toContain("还没有饮食记录");
    mockList.mockResolvedValue([record("恢复后的记录")]);
    await act(async()=>press(tree,"重新加载"));
    expect(output(tree)).toContain("恢复后的记录");
  }finally{act(()=>tree.unmount());}
});

test("web journal correction shows invalid input and network failures, then retries the same half serving", async () => {
  const os = Platform.OS;
  const originalWindow = globalThis.window;
  Object.defineProperty(globalThis, "window", { value: { addEventListener: jest.fn(), removeEventListener: jest.fn() }, configurable: true });
  Object.defineProperty(Platform, "OS", { value: "web", configurable: true });
  let tree!: renderer.ReactTestRenderer;
  try {
    const linked = { ...record("待吃餐测试"), prepared_meal_id: "meal", recorded_time: null, calories: null, protein: null, carbs: null, fat: null };
    mockList.mockResolvedValue([linked]);
    mockCorrect.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ ...linked, amount: "0.5份" });
    await act(async () => { tree = renderer.create(<JournalRoute />); });
    await act(async () => { press(tree, "饮食记录"); });
    expect(output(tree)).toContain("时间未记");
    expect(output(tree)).toContain("未记录营养");
    await act(async () => { press(tree, "更正份量待吃餐测试"); });
    const field = () => tree.root.findByType(TextInput);
    act(() => field().props.onChangeText("0"));
    await act(async () => { press(tree, "保存修改"); });
    expect(mockCorrect).not.toHaveBeenCalled();
    expect(output(tree)).toContain("份量无效");
    act(() => press(tree, "确定"));
    act(() => field().props.onChangeText("0.5"));
    await act(async () => { press(tree, "保存修改"); });
    expect(output(tree)).toContain("未能更正食用份量");
    act(() => press(tree, "确定"));
    expect(field().props.value).toBe("0.5");
    mockList.mockResolvedValue([{ ...linked, amount: "0.5份" }]);
    await act(async () => { press(tree, "保存修改"); });
    expect(mockCorrect.mock.calls).toEqual([[mockAuthFetch, 1, 0.5, 1], [mockAuthFetch, 1, 0.5, 1]]);
    expect(output(tree)).toContain("0.5份");
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  } finally {
    if (tree) act(() => tree.unmount());
    Object.defineProperty(Platform, "OS", { value: os, configurable: true });
    Object.defineProperty(globalThis, "window", { value: originalWindow, configurable: true });
  }
});

test.each([
  ["仅删除摄入", "delete_intake"],
  ["撤销误记食用", "undo_eating"],
])("journal deletion routes %s to the explicit linked-meal operation", async (choice, mode) => {
  mockParams = { section: "records" };
  mockList.mockResolvedValue([{ ...record("半份餐"), prepared_meal_id: "meal", amount: "0.5份" }]);
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<JournalRoute />); });
    await act(async () => { press(tree, "操作半份餐"); });
    await act(async () => { press(tree, "删除半份餐"); });
    expect(mockRemove).not.toHaveBeenCalled();
    const options = jest.mocked(Alert.alert).mock.calls.at(-1)![2]!;
    const confirm = options.find(button => button.text === choice)!.onPress!;
    mockList.mockResolvedValue([]);
    await act(async () => { confirm(); });
    expect(mockRemove).toHaveBeenCalledTimes(1);
    expect(mockRemove).toHaveBeenCalledWith(mockAuthFetch, 1, mode);
    expect(output(tree)).not.toContain("操作半份餐");
  } finally {
    if (tree) act(() => tree.unmount());
  }
});
test("unreliable meal photo leaves a manually entered meal intact and does not save", async () => {
  mockPick.mockResolvedValue({ canceled: false, assets: [{ uri: "unclear.jpg", base64: "image" }] });
  const run = { id: "unclear", status: "completed", artifacts: [{ type: "vision", data: { foodName: "模糊餐食", confidence: 0.24, calories: 0 } }] };
  mockVision.mockResolvedValue({ run });
  mockWait.mockResolvedValue(run);
  const tree = await renderScreen();
  await act(async () => { press(tree, "记录一餐"); });
  await act(async () => { press(tree, "餐别、营养及其他详情"); });
  await act(async () => { press(tree, "水煮蛋"); });
  await act(async () => { press(tree, "AI 智能拍照识菜"); });
  expect(tree.root.findAllByType(TextInput).some(node => node.props.value === "水煮蛋")).toBe(true);
  expect(tree.root.findAllByType(TextInput).some(node => node.props.value === "模糊餐食")).toBe(false);
  expect(Alert.alert).toHaveBeenCalledWith("未能识别餐食", expect.stringContaining("手动记录"));
  expect(mockCreate).not.toHaveBeenCalled();
  act(() => tree.unmount());
});
