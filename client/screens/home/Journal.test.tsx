import React from "react";
import renderer, { act } from "react-test-renderer";
import { Text } from "react-native";
import { addLocalDays, toLocalDateKey } from "@/utils/date";

let mockFocused = true;
const mockList = jest.fn();
const mockSave = jest.fn();
const mockPush = jest.fn();
const mockAuthFetch = jest.fn();
jest.mock("@/services/api", () => ({
  dietApi: { list: (...args: unknown[]) => mockList(...args) },
  healthApi: { list: async () => [{ recorded_date: require("@/utils/date").toLocalDateKey(), water_ml: 250 }], saveLog: (...args: unknown[]) => mockSave(...args) },
}));
jest.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: 1, username: "验收用户" }, isAuthenticated: true, isLoading: false }),
  useAuthFetch: () => mockAuthFetch,
}));
jest.mock("@/hooks/useSafeRouter", () => ({ useSafeRouter: () => ({ push: mockPush }) }));
jest.mock("expo-router", () => ({ useFocusEffect: (callback: () => void) => require("react").useEffect(() => mockFocused ? callback() : undefined, [callback, mockFocused]) }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("@/hooks/useAppThemeColors", () => ({ useAppThemeColors: () => ({ surface: "white", brand: "green" }) }));
jest.mock("@/components/Screen", () => ({ Screen: ({ children }: { children: React.ReactNode }) => children }));
jest.mock("@/components/ThemedFontAwesome6", () => "Icon");

import Journal from "./Journal";

test("journal distinguishes unknown from zero calories and totals every recorded meal", async () => {
  mockList.mockResolvedValue([null, 0, 100, 100, 100, 100].map((calories, index) => ({
    id: index + 1, food_name: `第${index + 1}餐`, meal_type: "午餐", amount: "1份", calories,
    recorded_at: toLocalDateKey(),
  })));
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<Journal />); });
    const labels = tree.root.findAllByType(Text).map(node =>
      React.Children.toArray(node.props.children).filter(child => typeof child === "string" || typeof child === "number").join(""));
    expect(labels).toContain("热量未知");
    expect(labels).toContain("0 kcal");
    expect(labels).toContain("今日已知热量合计");
    expect(labels).toContain("400 kcal");
  } finally {
    if (tree) act(() => tree.unmount());
  }
});

test("journal reads today only and never displays yesterday as current", async () => {
  mockList.mockResolvedValue([
    { id: 1, food_name: "今天的汤", calories: 90, recorded_at: toLocalDateKey() },
    { id: 2, food_name: "昨天的汤", calories: 100, recorded_at: toLocalDateKey(addLocalDays(-1)) },
  ]);
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<Journal />); });
    expect(mockList).toHaveBeenLastCalledWith(mockAuthFetch, toLocalDateKey());
    expect(JSON.stringify(tree.toJSON())).not.toContain("昨天的汤");
    expect(JSON.stringify(tree.toJSON())).not.toContain("7 日热量趋势");
    act(() => tree.root.findByProps({ accessibilityLabel: "查看今天的汤的记录" }).props.onPress());
    expect(mockPush).toHaveBeenLastCalledWith("/diet-record", { view_date: toLocalDateKey(), view_record_id: 1 });
  } finally { if (tree) act(() => tree.unmount()); }
});

test("new meals appear on return and the history button stays separate from adding", async () => {
  mockList.mockResolvedValueOnce([]).mockResolvedValueOnce([{
    id: 1, food_name: "番茄汤", calories: 90, recorded_at: toLocalDateKey(),
  }]);
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<Journal />); });
    act(() => { tree.root.findByProps({ accessibilityLabel: "记一餐" }).props.onPress(); });
    expect(mockPush).toHaveBeenLastCalledWith("/diet-record", { action: "add" });
    mockFocused = false;
    await act(async () => tree.update(<Journal />));
    mockFocused = true;
    await act(async () => tree.update(<Journal />));
    expect(tree.root.findAllByType(Text).some(node => node.props.children === "90 kcal")).toBe(true);
    act(() => { tree.root.findByProps({ accessibilityLabel: "历史记录" }).props.onPress(); });
    expect(mockPush).toHaveBeenLastCalledWith("/diet-record");
  } finally {
    mockFocused = true;
    if (tree) act(() => tree.unmount());
  }
});

test("water totals only change after a successful save", async () => {
  mockList.mockResolvedValue([]);
  mockSave.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({});
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<Journal />); });
    const add = () => act(async () => { await tree.root.findByProps({ accessibilityLabel: "记录饮水 500 毫升" }).props.onPress(); });
    const labels = () => tree.root.findAllByType(Text).map(node => node.props.children);
    await add();
    expect(labels()).toContain("250 ml");
    expect(labels()).toContain("饮水记录没有保存，请重试。");
    await add();
    expect(mockSave).toHaveBeenLastCalledWith(mockAuthFetch, { recorded_date: toLocalDateKey(), water_ml: 750 });
    expect(labels()).toContain("750 ml");
  } finally { if (tree) act(() => tree.unmount()); }
});
