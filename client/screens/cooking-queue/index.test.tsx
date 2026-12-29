import React from "react";
import renderer, { act } from "react-test-renderer";
import { AppState, Text, TouchableOpacity } from "react-native";
import CookingQueueScreen from "./index";

let mockFocus: () => void;
const mockList = jest.fn();
const mockInventory = jest.fn();
const mockUpdate = jest.fn();
const mockSession = { user: { id: 1 }, sessionGeneration: 1, isSessionCurrent: () => true };
const mockFetch = jest.fn();
const mockReplace = jest.fn();
jest.mock("@/contexts/AuthContext", () => ({ useAuth: () => mockSession, useAuthFetch: () => mockFetch }));
jest.mock("@/services/api", () => ({
  cookingQueueApi: { list: (...args: unknown[]) => mockList(...args), update: (...args: unknown[]) => mockUpdate(...args) },
  inventoryApi: { list: (...args: unknown[]) => mockInventory(...args) },
}));
jest.mock("expo-router", () => ({ useFocusEffect: (callback: () => void) => { mockFocus = callback; require("react").useEffect(callback, [callback]); } }));
jest.mock("@/hooks/useSafeRouter", () => ({ useSafeRouter: () => ({ replace: mockReplace }), useSafeSearchParams: () => ({}) }));
jest.mock("@/components/Screen", () => ({ Screen: "View" }));
jest.mock("@/components/ThemedFontAwesome6", () => () => null);
jest.mock("@/components/RecipeCover", () => ({ RecipeCover: () => null }));
jest.mock("@/utils/cookingReminders", () => ({ getCookingReminderPresets: () => [] }));
jest.mock("@/utils/cookingQueue", () => ({
  getCookingQueue: async () => [], needsCookingQueueServerMigration: async () => false,
  mergeCookingQueueRuntime: (rows: unknown[]) => rows, saveCookingQueue: async () => undefined,
}));

test("a failed queue load can retry, and a failed inventory load never suggests buying everything", async () => {
  const item = { id: "q", recipeId: 3, title: "菌菇汤", status: "waiting", recipeAvailable: true,
    ingredients: [{ name: "蘑菇", amount: "100g" }], preparedIngredientNames: [] };
  mockList.mockRejectedValueOnce(new Error("网络不可用")).mockResolvedValue([item]);
  mockInventory.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error("库存离线"))
    .mockResolvedValue([{ food_name: "蘑菇", is_available: true }]);
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<CookingQueueScreen />); });
  const text = () => tree.root.findAllByType(Text).map(t => t.props.children).join(" ");
  const press = (label: string) => tree.root.findAllByType(TouchableOpacity)
    .find(node => node.findAllByType(Text).some(t => t.props.children === label))!.props.onPress();
  try {
    expect(text()).toContain("队列同步失败");
    expect(text()).not.toContain("队列还是空的");
    await act(async () => { press("重新加载队列"); });
    expect(text()).toContain("菌菇汤");
    expect(text()).toContain("库存待核对");
    expect(text()).not.toMatch(/仍需采购|补齐采购/);
    await act(async () => { press("库存未能加载，点击重新核对"); });
    expect(text()).toContain("库存已有");
    expect(text()).not.toContain("库存待核对");
  } finally {
    act(() => tree.unmount());
  }
});

test("a late queue result cannot replace a newer offline state after refocusing", async () => {
  let resolve!: (value: unknown[]) => void;
  mockInventory.mockResolvedValue([]);
  mockList.mockReturnValueOnce(new Promise(done => { resolve = done; })).mockRejectedValueOnce(new Error("断网"));
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<CookingQueueScreen />); });
  try {
    await act(async () => { mockFocus(); });
    await act(async () => { resolve([]); });
    const text = tree.root.findAllByType(Text).map(t => t.props.children).join(" ");
    expect(text).toContain("队列同步失败");
    expect(text).not.toContain("队列还是空的");
  } finally { act(() => tree.unmount()); }
});

test("a stale offline failure does not hide the refreshed queue", async () => {
  let reject!: (error: Error) => void;
  mockInventory.mockResolvedValue([]);
  mockList.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; })).mockResolvedValueOnce([]);
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<CookingQueueScreen />); });
  try {
    await act(async () => { mockFocus(); });
    await act(async () => { reject(new Error("旧连接已断开")); });
    const text = tree.root.findAllByType(Text).map(t => t.props.children).join(" ");
    expect(text).toContain("队列还是空的");
    expect(text).not.toContain("队列同步失败");
  } finally { act(() => tree.unmount()); }
});

test("simultaneous preparations for separate queue items retain both updates", async () => {
  const items = ["番茄", "鸡蛋"].map((name, index) => ({ id: name, recipeId: index + 1, title: name, version: 1,
    status: "waiting", recipeAvailable: true, ingredients: [{ name, amount: "100g" }], preparedIngredientNames: [] }));
  mockInventory.mockResolvedValue([]);
  mockList.mockResolvedValue(items);
  mockUpdate.mockImplementation(async (_, id, patch) => ({ ...items.find(item => item.id === id), ...patch, version: 2 }));
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<CookingQueueScreen />); });
  try {
    const buttons = () => tree.root.findAllByType(TouchableOpacity);
    await act(async () => { buttons().filter(node => node.findAllByType(Text)
      .some(t => t.props.children === "备料清单与库存状态"))[1].props.onPress(); });
    const boxes = () => buttons().filter(node => node.props.accessibilityRole === "checkbox");
    expect(boxes()).toHaveLength(2);
    await act(async () => { boxes().forEach(node => node.props.onPress()); });
    expect(mockUpdate).toHaveBeenCalledTimes(2);
    expect(boxes().map(box => box.props.accessibilityState.checked)).toEqual([true, true]);
  } finally { act(() => tree.unmount()); }
});

test("Web checkboxes expose independent tomato and cherry tomato states to assistive technology", async () => {
  const item = { id: "pair", recipeId: 9, title: "双茄小碟", version: 1, status: "preparing", recipeAvailable: true,
    ingredients: [{ name: "番茄", amount: "120g" }, { name: "圣女果", amount: "50g" }], preparedIngredientNames: ["番茄"] };
  mockInventory.mockResolvedValue([]);
  mockList.mockResolvedValue([item]);
  mockUpdate.mockImplementation(async (_, id, patch) => ({ ...item, ...patch, version: patch.version + 1 }));
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<CookingQueueScreen />); });
  try {
    const boxes = () => tree.root.findAllByType(TouchableOpacity).filter(node => node.props.accessibilityRole === "checkbox");
    const states = () => boxes().map(node => node.props["aria-checked"]);
    expect(states()).toEqual([true, false]);
    await act(async () => { boxes()[1].props.onPress(); });
    expect(states()).toEqual([true, true]);
    await act(async () => { boxes()[0].props.onPress(); });
    expect(states()).toEqual([false, true]);
  } finally { act(() => tree.unmount()); }
});

test("a rejected check shows a visible conflict and keeps the server selection", async () => {
  const row = { id: "q", recipeId: 10, title: "双茄", status: "waiting", recipeAvailable: true, version: 1,
    ingredients: [{ name: "番茄", amount: "120g" }, { name: "圣女果", amount: "50g" }], preparedIngredientNames: [] };
  mockInventory.mockResolvedValue([]);
  mockList.mockResolvedValueOnce([row]).mockResolvedValue([{ ...row, version: 2, preparedIngredientNames: ["圣女果"] }]);
  mockUpdate.mockRejectedValueOnce(Object.assign(new Error("烹饪队列已在其他设备更新"), { status: 409, code: "COOKING_QUEUE_VERSION_CONFLICT" }));
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<CookingQueueScreen />); });
  try {
    const boxes = () => tree.root.findAllByType(TouchableOpacity).filter(node => node.props.accessibilityRole === "checkbox");
    await act(async () => { boxes()[0].props.onPress(); });
    expect(boxes().map(box => box.props["aria-checked"])).toEqual([false, true]);
    expect(JSON.stringify(tree.toJSON())).toContain("其他设备");
    expect(JSON.stringify(tree.toJSON())).toContain("未保存");
  } finally { act(() => tree.unmount()); }
});

test("foreground recovery reads new stock and prep progress without repeating an offline check", async () => {
  // jest-expo already mocks this method. Restoring that mock drops its subscription implementation.
  const alreadyMocked = jest.isMockFunction(AppState.addEventListener);
  const listener = jest.spyOn(AppState, "addEventListener").mockClear();
  const row = { id: "q", recipeId: 10, title: "双茄", status: "waiting", recipeAvailable: true, version: 1,
    ingredients: [{ name: "番茄", amount: "120g" }], preparedIngredientNames: [] };
  mockList.mockResolvedValue([row]);
  mockInventory.mockResolvedValue([]);
  mockUpdate.mockClear().mockRejectedValueOnce(Object.assign(new Error("离线"), { name: "ApiTransportError" }));
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<CookingQueueScreen />); });
  try {
    const box = () => tree.root.findAllByType(TouchableOpacity).find(node => node.props.accessibilityRole === "checkbox")!;
    await act(async () => { box().props.onPress(); });
    expect(JSON.stringify(tree.toJSON())).toContain("离线");
    mockList.mockResolvedValue([{ ...row, version: 2, preparedIngredientNames: ["番茄"] }]);
    await act(async () => { for (const [event, handler] of listener.mock.calls) if (event === "change") handler("active"); });
    expect(box().props["aria-checked"]).toBe(true);
    expect(JSON.stringify(tree.toJSON())).not.toContain("离线");
    expect(mockInventory).toHaveBeenLastCalledWith(mockFetch, true);
    expect(mockList).toHaveBeenLastCalledWith(mockFetch, false, { cache: "no-store" });
    expect(mockUpdate).toHaveBeenCalledTimes(1);
  } finally {
    act(() => tree.unmount());
    if (alreadyMocked) listener.mockClear();
    else listener.mockRestore();
  }
});

test("empty queue opens recipes even when the journal previously showed records", async () => {
  mockList.mockResolvedValueOnce([]);
  mockInventory.mockResolvedValueOnce([]);
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<CookingQueueScreen />); });
  try {
    const find = tree.root.findAllByType(TouchableOpacity)
      .find(node => node.findAllByType(Text).some(t => t.props.children === "去找菜谱"))!;
    act(() => find.props.onPress());
    expect(mockReplace).toHaveBeenCalledWith("/recipes", { section: "recipes" });
  } finally {
    act(() => tree.unmount());
  }
});
