import React from "react";
import renderer, { act } from "react-test-renderer";
import { ScrollView, Text, TouchableOpacity } from "react-native";
import HomeScreen from "./index";
import { useHomeData } from "./useHomeData";

const mockNavigate = jest.fn();
const mockPush = jest.fn();
let mockAuthenticated = true;
let mockLoading = false;
const mockAuthFetch = jest.fn();
const mockRefresh = jest.fn();
let mockRecords: unknown[] = [];
const mockInventory: unknown[] = [];
const mockExpiring: unknown[] = [];
let mockRecommendations: unknown;
const mockQueue: unknown[] = [];
let mockPreparedMeals: unknown[] = [];
let mockFailures: string[] = [];
const mockRecipes = [{ id: 1, title: "未知营养菜谱", calories: null, protein: null, carbs: null, fat: null,
  nutrition_basis: "unknown", tags: [], ingredients: [], category: "其他" }];
jest.mock("./useHomeData", () => ({ useHomeData: jest.fn(() => ({
  todayRecords: mockRecords, recipes: mockRecipes, inventoryItems: mockInventory,
  expiringItems: mockExpiring, failures: mockFailures, recommendations: mockRecommendations, queue: mockQueue, preparedMeals: mockPreparedMeals, healthLogs: [], loading: mockLoading, error: null, refresh: mockRefresh,
})) }));
jest.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: mockAuthenticated ? { id: 1 } : null, isAuthenticated: mockAuthenticated }), useAuthFetch: () => mockAuthFetch,
}));
jest.mock("@/hooks/useSafeRouter", () => ({ useSafeRouter: () => ({ push: mockPush, navigate: mockNavigate }) }));
jest.mock("@/hooks/useHealthSummary", () => ({ useHealthSummary: () => ({ targetCalories: 2000, targetLabel: "参考目标" }) }));
jest.mock("expo-router", () => ({ useFocusEffect: (callback: () => void) => require("react").useEffect(callback, [callback]) }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
const mockLocalRows: Array<[string, string]> = [];
jest.mock("@react-native-async-storage/async-storage", () => ({
  getItem: async () => null,
  getAllKeys: async () => mockLocalRows.map(([key]) => key),
  multiGet: async (keys: string[]) => mockLocalRows.filter(([key]) => keys.includes(key)),
}));
jest.mock("@/components/Screen", () => ({ Screen: ({ children }: { children: React.ReactNode }) => children }));
jest.mock("@expo/vector-icons/Ionicons", () => "Icon");
jest.mock("@/hooks/useAppThemeColors", () => ({ useAppThemeColors: () => ({}) }));
jest.mock("@/components/RecipeCover", () => ({ RecipeCover: () => null }));
jest.mock("@/components/OnboardingProgressCard", () => ({ OnboardingProgressCard: () => null }));
jest.mock("@/services/api", () => ({
  recommendationsApi: { event: async () => ({}) },
}));

test("focused kitchen requests the new local day without a resume event", async () => {
  jest.useFakeTimers().setSystemTime(new Date(2026, 11, 31, 23, 59, 59));
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<HomeScreen />); });
    expect(useHomeData).toHaveBeenLastCalledWith(mockAuthFetch, true, "2026-12-31");
    mockRefresh.mockClear();
    await act(async () => { jest.advanceTimersByTime(1000); });
    expect(useHomeData).toHaveBeenLastCalledWith(mockAuthFetch, true, "2027-01-01");
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  } finally {
    if (tree) act(() => tree.unmount());
    jest.useRealTimers();
  }
});

test("the kitchen summary opens the canonical food journal", async () => {
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<HomeScreen />); });
    mockNavigate.mockClear();
    act(() => { tree.root.findByProps({ accessibilityLabel: "查看饮食记录" }).props.onPress(); });
    expect(mockNavigate).toHaveBeenCalledWith("/recipes", { section: "records" });
    expect(tree.root.findAllByProps({ accessibilityLabel: "手记" })).toHaveLength(0);
  } finally { if (tree) act(() => tree.unmount()); }
});

test.each([
  { value: null, expected: "未知", macro: "未知", progress: "热量待补全" },
  { value: 0, expected: "0", macro: "0g", progress: "0%" },
])("home distinguishes nutrient value $value from zero", async ({ value, expected, macro, progress }) => {
  jest.useFakeTimers();
  mockRecords = [{ id: 1, food_name: "测试餐", calories: value, protein: value, carbs: value, fat: value }];
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<HomeScreen />); });
    const labels = tree.root.findAllByType(Text).map(node =>
      React.Children.toArray(node.props.children).filter(child => typeof child === "string" || typeof child === "number").join(""));
    expect(labels).toContain(expected);
    expect(labels).toContain(macro);
    expect(labels).toContain(progress);
    if (value === null) {
      expect(labels).toContain("营养待补全");
      expect(tree.root.findByProps({ accessibilityLabel: "蛋白质未知" })).toBeTruthy();
    }
  } finally {
    if (tree) act(() => tree.unmount());
    jest.useRealTimers();
  }
});

test("home counts unconfirmed locations once without displaying an invented quantity", async () => {
  jest.useFakeTimers();
  const locations = ["", "冷藏", "冷冻", "常温", null, undefined, "未知", "柜子"];
  mockInventory.push(...locations.map((storage_location, id) => ({ id, food_name: `食材${id}`, storage_location, quantity: "" })));
  let tree!: renderer.ReactTestRenderer;
  const labels = () => tree.root.findAllByType(Text).map(node =>
    React.Children.toArray(node.props.children).filter(child => typeof child === "string" || typeof child === "number").join(""));
  try {
    await act(async () => { tree = renderer.create(<HomeScreen />); });
    const storage = labels();
    expect(storage).toEqual(expect.arrayContaining(["8 样食材", "冷藏 1", "冷冻 1", "常温 1", "位置待确认 5"]));
    expect(storage).not.toContain("库存分布");
    expect(storage.join(" ")).not.toContain("1份");
    expect(mockInventory.map(item => (item as { storage_location?: string | null }).storage_location)).toEqual(locations);
  } finally {
    if (tree) act(() => tree.unmount());
    mockInventory.length = 0;
    jest.useRealTimers();
  }
});

test("only the calorie ring is capped when intake exceeds the target", async () => {
  mockRecords = [{ calories: 2500, protein: 0, carbs: 0, fat: 0 }];
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<HomeScreen />); });
    expect(tree.root.findAllByType(Text).map(node => node.props.children)).toContain("125%");
    expect(tree.root.findAll(node => node.props.strokeDashoffset === 0).length).toBeGreaterThan(0);
  } finally {
    if (tree) act(() => tree.unmount());
    mockRecords = [];
  }
});

test.each([true, false])("kitchen shortcuts preserve the intended destination (signed in: %s)", async signedIn => {
  jest.useFakeTimers();
  mockAuthenticated = signedIn;
  mockPush.mockClear();
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<HomeScreen />); });
    for (const [label, target] of [
      ["录入食材", { pathname: "/inventory", params: { action: "add" } }],
      ["拍照入库", { pathname: "/inventory", params: { action: "photo" } }],
      ["采购清单", { pathname: "/shopping-list" }],
      ["烹饪队列", { pathname: "/cooking-queue" }],
      ["记一餐", { pathname: "/diet-record", params: { action: "add" } }],
    ] as const) {
      const shortcut = tree.root.findByProps({ accessibilityRole: "button", accessibilityLabel: label });
      act(() => shortcut.props.onPress());
      if (signedIn) expect(mockPush).toHaveBeenLastCalledWith(target);
      else expect(mockPush).toHaveBeenLastCalledWith("/login", { returnTo: target });
    }
    expect(mockPush).toHaveBeenCalledTimes(5);
  } finally {
    if (tree) act(() => tree.unmount());
    mockAuthenticated = true;
    jest.useRealTimers();
  }
});

test.each([
  { name: "confirmed", overrides: {}, action: "开始做饭", target: "/cooking-mode", params: { recipeId: 1 } },
  { name: "missing", overrides: { missingIngredients: [{ name: "油" }] }, action: "看做法", target: "/recipe-detail", params: { id: 1, recommendationRequestId: "home-1" } },
  { name: "quantity unknown", overrides: { uncertainIngredients: [{ name: "油" }] }, action: "看做法", target: "/recipe-detail", params: { id: 1, recommendationRequestId: "home-1" } },
  { name: "no evidence", overrides: { matchedIngredients: [] }, action: "看做法", target: "/recipe-detail", params: { id: 1, recommendationRequestId: "home-1" } },
  { name: "queued", overrides: {}, action: "查看队列", target: "/cooking-queue", params: { highlightRecipeId: 1 } },
  { name: "in progress", overrides: {}, action: "继续做饭", target: "/cooking-mode", params: { recipeId: 1, queueItemId: "queue-1", queueVersion: 3, fromQueue: true } },
])("kitchen recommendation action respects ingredients and queue status ($name)", async ({ name, overrides, action, target, params }) => {
  mockPush.mockClear();
  mockRecommendations = {
    requestId: "home-1",
    items: [{ recipeId: 1, hardConstraints: { unmet: [] }, features: {
      inventoryCoverage: 100, missingIngredients: [], matchedIngredients: [{ name: "米" }], ...overrides,
    } }],
  };
  if (name === "queued" || name === "in progress") mockQueue.push({
    id: "queue-1", version: 3, recipeId: 1, recipeAvailable: true, title: "米饭", status: name === "queued" ? "waiting" : "cooking",
  });
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<HomeScreen />); });
    const buttons = tree.root.findAllByType(TouchableOpacity).filter(node =>
      node.props.accessibilityLabel === action && node.findAllByType(Text).some(label => label.props.children === action));
    expect(buttons).toHaveLength(1);
    act(() => buttons[0].props.onPress());
    expect(mockPush).toHaveBeenCalledWith(target, params);
  } finally {
    if (tree) act(() => tree.unmount());
    mockQueue.length = 0;
    mockRecommendations = undefined;
  }
});

test("recommendations and kitchen notes stay together above shortcuts, and swipes update pagination", async () => {
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<HomeScreen />); });
    const labels = tree.root.findAllByType(Text).map(node => node.props.children);
    expect(labels.filter(label => ["未知营养菜谱", "记一餐"].includes(label)))
      .toEqual(["未知营养菜谱", "记一餐"]);
    expect(labels.filter(label => ["做饭", "库存", "下一餐", "家里还有什么", "常用操作"].includes(label))).toEqual([]);
    expect(labels).not.toContain("问食语：");
    expect(tree.root.findAllByProps({ accessibilityLabel: "切换到未知营养菜谱" })).toHaveLength(0);

    mockRecipes.push({ ...mockRecipes[0], id: 2, title: "番茄面" });
    await act(async () => { tree.update(<HomeScreen />); });
    const selected = (title: string) => tree.root.findByProps({ accessibilityLabel: `切换到${title}` }).props.accessibilityState.selected;
    expect(selected("未知营养菜谱")).toBe(true);
    const carousel = tree.root.findAllByType(ScrollView).find(node => node.props.pagingEnabled)!;
    const width = carousel.props.children[0].props.style.width;
    act(() => carousel.props.onScroll({ nativeEvent: { contentOffset: { x: width } } }));
    expect(selected("番茄面")).toBe(true);
    expect(selected("未知营养菜谱")).toBe(false);
  } finally {
    mockRecipes.length = 1;
    if (tree) act(() => tree.unmount());
  }
});

test("kitchen keeps three section tabs without duplicating the food journal", async () => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<HomeScreen />); });
  try {
    const tabs = tree.root.findAllByType(TouchableOpacity).filter(node => node.props.accessibilityRole === "tab");
    expect(tabs.map(node => node.props.accessibilityLabel)).toEqual(["今日", "保鲜库", "备餐"]);
    expect(tree.root.findAllByType(Text).some(node => node.props.children === "我的厨房")).toBe(false);
    act(() => tabs[2].props.onPress());
    expect(mockNavigate).toHaveBeenLastCalledWith("/prep");
  } finally {
    act(() => tree.unmount());
  }
});

test("direct cooking can resume from home even after the recipe leaves recommendations", async () => {
  mockPush.mockClear();
  const row = (title: string, touchedAt: number) => JSON.stringify({ version: 1, signature: JSON.stringify(["备料", "下锅", "出锅"]),
    step: 1, completed: [0], title, touchedAt });
  mockLocalRows.push(["cooking-progress:recipe:42:user:1", row("本机正在做的汤", 100)],
    ["cooking-progress:recipe:99:user:2", row("其他账号的汤", 200)],
    ["cooking-progress:queue:not-direct:user:1", row("不是直接开做的汤", 300)]);
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<HomeScreen />); });
    const labels = tree.root.findAllByType(Text).map(node => React.Children.toArray(node.props.children).join(""));
    expect(labels).toContain("本机正在做的汤");
    expect(labels).toContain("第 2 / 3 步");
    expect(labels).not.toContain("其他账号的汤");
    const [button] = tree.root.findAllByType(TouchableOpacity).filter(node =>
      node.props.accessibilityLabel === "继续做饭" && node.findAllByType(Text).some(label => label.props.children === "继续做饭"));
    act(() => button.props.onPress());
    expect(mockPush).toHaveBeenCalledWith("/cooking-mode", { recipeId: 42 });
  } finally {
    mockLocalRows.length = 0;
    if (tree) act(() => tree.unmount());
  }
});

test("ongoing queue entries stay visible without swiping; overlapping local progress is not duplicated", async () => {
  const progress = JSON.stringify({ version: 1, signature: JSON.stringify(["备料", "下锅"]), step: 1,
    completed: [0], title: "重复本机进度", touchedAt: 100 });
  mockLocalRows.push(["cooking-progress:recipe:1:user:1", progress]);
  mockQueue.push(
    { id: "a", version: 3, recipeId: 1, status: "cooking", recipeAvailable: true, title: "队列的汤" },
    { id: "b", version: 4, recipeId: 7, status: "cooking", recipeAvailable: true, title: "队列的面" },
    { id: "c", version: 1, recipeId: 8, status: "waiting", recipeAvailable: true, title: "尚未开做" },
  );
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<HomeScreen />); });
    const resume = tree.root.findAllByType(TouchableOpacity).filter(node => node.props.accessibilityLabel === "继续做饭");
    expect(resume.map(node => node.props.accessibilityHint)).toEqual(["队列的汤", "队列的面"]);
    act(() => resume[1].props.onPress());
    expect(mockPush).toHaveBeenLastCalledWith("/cooking-mode", { recipeId: 7, queueItemId: "b", queueVersion: 4, fromQueue: true });
    expect(tree.root.findAllByProps({ accessibilityLabel: "查看未知营养菜谱做法" })).toHaveLength(0);
    const browse = tree.root.findAllByType(TouchableOpacity).find(node => node.props.accessibilityLabel === "浏览其他菜谱");
    act(() => browse!.props.onPress());
    expect(mockNavigate).toHaveBeenLastCalledWith("/recipes");
    mockQueue.length = 0;
    mockLocalRows.length = 0;
    await act(async () => { tree.unmount(); });
    await act(async () => { tree = renderer.create(<HomeScreen />); });
    expect(tree.root.findAllByProps({ accessibilityLabel: "查看未知营养菜谱做法" }).length).toBeGreaterThan(0);
    expect(tree.root.findAllByType(TouchableOpacity).filter(node => node.props.accessibilityLabel === "继续做饭")).toHaveLength(0);
  } finally {
    if (tree) act(() => tree.unmount());
    mockQueue.length = 0;
    mockLocalRows.length = 0;
  }
});

test.each([false, true])("pending meal shortcut does not open stale portions on a failed refresh (%s)", async failed => {
  mockPreparedMeals = [{ id: 12, food_name: "豆腐汤", remaining_servings: 1.5 }];
  mockFailures = failed ? ["待吃餐"] : [];
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<HomeScreen />); });
    const label = failed ? "查看待吃餐" : "记录食用";
    const btn = tree.root.findAllByType(TouchableOpacity).find(node =>
      node.findAllByType(Text).some(text => text.props.children === label));
    expect(btn).toBeDefined();
    act(() => btn!.props.onPress());
    expect(mockPush).toHaveBeenLastCalledWith("/prepared-meals", failed ? {} : { eatMealId: 12 });
  } finally {
    if (tree) act(() => tree.unmount());
    mockPreparedMeals = [];
    mockFailures = [];
  }
});

test("home prioritizes expiring names but hides stale stock on failure", async () => {
  mockInventory.push({ id: 7, food_name: "豆腐", storage_location: "冷藏" });
  mockExpiring.push(...mockInventory);
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<HomeScreen />); });
    const priority = tree.root.findByProps({ accessibilityRole: "button", accessibilityLabel: "查看临期食材" });
    expect(priority.findAllByType(Text).some(node => React.Children.toArray(node.props.children).join("").includes("豆腐"))).toBe(true);
    mockNavigate.mockClear();
    act(() => priority.props.onPress());
    expect(mockNavigate).toHaveBeenLastCalledWith("/inventory", { segment: "inventory" });
    mockFailures = ["库存"];
    await act(async () => { tree.update(<HomeScreen />); });
    expect(tree.root.findAllByProps({ accessibilityLabel: "查看临期食材" })).toHaveLength(0);
    expect(tree.root.findAllByType(Text).map(node => node.props.children)).toContain("库存未更新 · 打开保鲜库重试");
    expect(tree.root.findAllByType(Text).map(node => node.props.children)).not.toContain("1 样食材");
  } finally {
    if (tree) act(() => tree.unmount());
    mockInventory.length = 0;
    mockExpiring.length = 0;
    mockFailures = [];
  }
});

test("editorial kitchen has a direct food assistant entry and a real stock preview", async () => {
  mockInventory.push({ id: 21, food_name: "青菜", quantity: "200g", storage_location: "冷藏" });
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<HomeScreen />); });
    const assistant = tree.root.findByProps({ accessibilityRole: "button", accessibilityLabel: "打开食语" });
    act(() => assistant.props.onPress());
    expect(mockPush).toHaveBeenLastCalledWith("/shiyu");
    expect(tree.root.findAllByType(Text).map(node => React.Children.toArray(node.props.children).join(""))).toEqual(expect.arrayContaining(["青菜", "200g · 冷藏"]));
    mockFailures = ["库存"];
    await act(async () => { tree.update(<HomeScreen />); });
    expect(tree.root.findAllByType(Text).map(node => node.props.children)).not.toContain("青菜");
  } finally {
    if (tree) act(() => tree.unmount());
    mockInventory.length = 0;
    mockFailures = [];
  }
});
test("home counts only available batches after cooking uses up the last ingredient", async () => {
  const egg = { id: 22, food_name: "鸡蛋", quantity: "2个", storage_location: "冷藏", is_available: true };
  mockInventory.push(egg, { ...egg, id: 23, quantity: "0个", is_available: false });
  let tree!: renderer.ReactTestRenderer;
  const labels = () => tree.root.findAllByType(Text).map(t => React.Children.toArray(t.props.children).join(""));
  try {
    await act(async () => { tree = renderer.create(<HomeScreen />); });
    expect(labels()).toEqual(expect.arrayContaining(["1 样食材", "冷藏 1", "鸡蛋"]));
    mockInventory[0] = { ...egg, quantity: "0个", is_available: false };
    await act(async () => { tree.update(<HomeScreen />); });
    expect(labels()).toContain("还没有食材");
    expect(labels()).not.toContain("鸡蛋");
    expect(labels().some(value => /^冷藏 |样食材$/.test(value))).toBe(false);
  } finally {
    if (tree) act(() => tree.unmount());
    mockInventory.length = 0;
  }
});

test("returning with cached recipes never starts a native pull gesture", async () => {
  let tree!: renderer.ReactTestRenderer;
  let finish!: () => void;
  mockLoading = true;
  try {
    await act(async () => { tree = renderer.create(<HomeScreen />); });
    const control = () => tree.root.findAllByType(ScrollView).find(node => node.props.refreshControl)!.props.refreshControl.props;
    expect(control().refreshing).toBe(false);
    const pending = new Promise<void>(resolve => { finish = resolve; });
    mockRefresh.mockReturnValueOnce(pending);
    await act(async () => { control().onRefresh(); });
    expect(control().refreshing).toBe(true);
    await act(async () => { finish(); await pending; });
    expect(control().refreshing).toBe(false);
  } finally {
    mockLoading = false;
    if (tree) act(() => tree.unmount());
  }
});
