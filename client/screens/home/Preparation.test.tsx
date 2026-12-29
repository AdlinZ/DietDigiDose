import React from "react";
import renderer, { act } from "react-test-renderer";
import { Text, TouchableOpacity } from "react-native";
import type { PreparedMeal } from "@dietdigidose/contracts";
import type { CookingQueueItem, MealPlan, MealPlanItem } from "@/services/api";
import { summarizePreparation } from "./preparationSummary";
import Preparation from "./Preparation";

const mockPush = jest.fn();
const mockQueue = jest.fn();
const mockPrepared = jest.fn();
const mockShopping = jest.fn();
const mockPlans = jest.fn();
const mockDirect = jest.fn();
const mockAuthFetch = jest.fn();
const mockSession = jest.fn(() => true);
let mockId = 1;
let mockAuth = true;
jest.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: mockAuth ? { id: mockId } : null, isAuthenticated: mockAuth, isLoading: false, sessionGeneration: mockId, isSessionCurrent: mockSession }),
  useAuthFetch: () => mockAuthFetch,
}));
jest.mock("@/hooks/useSafeRouter", () => ({ useSafeRouter: () => ({ push: mockPush }) }));
jest.mock("@/hooks/useRefreshOnResume", () => ({ useRefreshOnResume: () => null }));
jest.mock("expo-router", () => ({ useFocusEffect: (callback: () => void) => require("react").useEffect(callback, [callback]) }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock("@/components/KitchenHeader", () => ({ KitchenHeader: () => null }));
jest.mock("@/components/Screen", () => ({ Screen: ({ children }: { children: React.ReactNode }) => children }));
jest.mock("@expo/vector-icons", () => ({ Ionicons: "Icon" }));
jest.mock("@/hooks/useAppThemeColors", () => ({ useAppThemeColors: () => ({}) }));
jest.mock("@/services/api", () => ({
  cookingQueueApi: { list: (...args: unknown[]) => mockQueue(...args) },
  dietApi: { preparedMeals: (...args: unknown[]) => mockPrepared(...args) },
  shoppingListApi: { list: (...args: unknown[]) => mockShopping(...args) },
  mealPlansApi: { list: (...args: unknown[]) => mockPlans(...args) },
}));
jest.mock("@/utils/cookingProgress", () => ({ readLatestDirectCooking: (...args: unknown[]) => mockDirect(...args) }));
jest.mock("@/utils/userStorage", () => ({ getPrivateStorageGeneration: () => 1 }));

const cooking = (id: string, status: CookingQueueItem["status"], position = 1) => ({
  id, title: id, recipeId: 1, recipeAvailable: true, status, position,
  ingredients: [{ name: "番茄" }, { name: "鸡蛋" }], preparedIngredientNames: ["番茄"],
} as CookingQueueItem);
const item = (title: string, plannedDate: string, status: MealPlanItem["status"]) => ({ id: title, title, plannedDate, status, mealType: "晚餐" } as MealPlanItem);
const plan = (id: string, status: MealPlan["status"], archived = false) => ({ id, status, title: id, archived, undoState: "active",
  items: [item("已做好", "2026-12-24", "completed"), item("过去", "2026-12-23", "planned"), item("今天的菜", "2026-12-24", "planned")],
} as MealPlan);

beforeEach(() => {
  mockId = 1; mockAuth = true;
  jest.clearAllMocks();
  mockQueue.mockResolvedValue([]); mockPrepared.mockResolvedValue([]); mockShopping.mockResolvedValue([]);
  mockPlans.mockResolvedValue([]); mockDirect.mockResolvedValue(null);
});

test("summarizes only real actionable items, preserves cooking priority and ingredient based progress", () => {
  const summary = summarizePreparation({
    queue: [cooking("晚点做", "waiting"), cooking("正烹饪", "cooking", 2), cooking("旧菜", "completed")],
    direct: { recipeId: 1, title: "重复恢复", step: 1, total: 2 },
    prepared: [{ id: "empty", remaining_servings: 0 }, { id: "ready", remaining_servings: 0.5 }] as PreparedMeal[],
    shopping: [{ id: "a", name: "盐", checked: true }, { id: "b", name: "米", checked: false }] as import("@/utils/shoppingList").ShoppingItem[],
    plans: [plan("当前", "active"), plan("草稿", "draft"), plan("旧", "active", true)],
  }, "2026-12-24");
  expect(summary.queue.map(row => row.id)).toEqual(["正烹饪", "晚点做"]);
  expect(summary.direct).toBeNull();
  expect(summary.prep).toEqual({ completed: 1, total: 2, percent: 50 });
  expect(summary.ready.map(row => row.id)).toEqual(["ready"]);
  expect(summary.pendingShopping.map(row => row.id)).toEqual(["b"]);
  expect(summary.currentPlans.map(row => row.id)).toEqual(["当前", "草稿"]);
  expect(summary.nextMeals.map(row => row.title)).toEqual(["今天的菜"]);
  expect(summarizePreparation({ queue: [{ ...cooking("未知", "waiting"), ingredients: [] }] }, "2026-12-24").prep).toBeNull();
});
function renderedText(tree: renderer.ReactTestRenderer) {
  return tree.root.findAllByType(Text).map(node => React.Children.toArray(node.props.children).filter(child => typeof child === "string" || typeof child === "number").join("")).join("|");
}
function press(tree: renderer.ReactTestRenderer, name: string) {
  const target = tree.root.findAllByType(TouchableOpacity).find(row => row.props.accessibilityLabel === name);
  expect(target).toBeDefined();
  act(() => target!.props.onPress());
}
test("loaded screen exposes existing flows with fresh private reads and no fake counts", async () => {
  mockQueue.mockResolvedValue([cooking("测试待做菜", "preparing")]);
  mockPrepared.mockResolvedValue([{ id: "p", food_name: "测试待吃菜", remaining_servings: 2.5 }]);
  mockShopping.mockResolvedValue([{ id: "s", name: "测试待买", checked: false }, { id: "x", name: "已经买", checked: true }]);
  mockPlans.mockResolvedValue([plan("真实草稿", "draft")]);
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<Preparation />); });
    expect(renderedText(tree)).toContain("测试待做菜");
    expect(renderedText(tree)).toContain("测试待吃菜");
    expect(renderedText(tree)).toContain("剩余 2.5 份");
    expect(renderedText(tree)).toContain("测试待买");
    expect(renderedText(tree)).not.toContain("已经买");
    expect(renderedText(tree)).toContain("真实草稿");
    expect(mockQueue).toHaveBeenCalledWith(mockAuthFetch, false, { cache: "no-store" });
    expect(mockPrepared).toHaveBeenCalledWith(mockAuthFetch, { cache: "no-store" });
    expect(mockShopping).toHaveBeenCalledWith(mockAuthFetch, { cache: "no-store" });
    expect(mockPlans).toHaveBeenCalledWith(mockAuthFetch, false, { cache: "no-store" });
    press(tree, "烹饪队列"); expect(mockPush).toHaveBeenLastCalledWith("/cooking-queue", { highlightQueueItemId: "测试待做菜" });
    press(tree, "待吃餐"); expect(mockPush).toHaveBeenLastCalledWith("/prepared-meals", {});
    press(tree, "采购清单"); expect(mockPush).toHaveBeenLastCalledWith("/shopping-list", {});
    press(tree, "我的餐单"); expect(mockPush).toHaveBeenLastCalledWith("/meal-plans", {});
    press(tree, "制定备餐方案"); expect(mockPush).toHaveBeenLastCalledWith("/cooking-plan", {});
  } finally { if (tree) act(() => tree.unmount()); }
});
test("partial errors and retries do not show false empty states, and stale account reads are removed", async () => {
  mockQueue.mockResolvedValue([cooking("私有测试菜", "waiting")]);
  mockShopping.mockRejectedValue(new Error("offline"));
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<Preparation />); });
    expect(renderedText(tree)).toContain("采购清单暂时无法读取");
    expect(renderedText(tree)).toContain("私有测试菜");
    mockShopping.mockResolvedValue([]);
    mockQueue.mockResolvedValue([]);
    await act(async () => { tree.root.findAllByType(TouchableOpacity).find(row => row.props.accessibilityLabel === "重新加载备餐")!.props.onPress(); });
    expect(renderedText(tree)).toContain("先排好接下来几餐");
    expect(renderedText(tree)).not.toContain("私有测试菜");
    mockAuth = false; mockId = 2;
    await act(async () => { tree.update(<Preparation />); });
    expect(renderedText(tree)).toContain("登录后查看");
    press(tree, "我的餐单");
    expect(mockPush).toHaveBeenLastCalledWith("/login", { returnTo: { pathname: "/meal-plans" } });
  } finally { if (tree) act(() => tree.unmount()); }
});
