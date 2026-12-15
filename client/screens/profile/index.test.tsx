import React from "react";
import renderer, { act } from "react-test-renderer";
import { Text } from "react-native";

const mockList = jest.fn();
const mockPush = jest.fn();
const mockAuthFetch = jest.fn();
jest.mock("@/services/api", () => ({
  dietApi: { list: () => mockList() },
  healthApi: { latest: async () => null, list: async () => [], profile: async () => null },
  recipesApi: { favoriteCount: async () => ({ count: 0 }) },
  communityApi: { following: async () => [], level: async () => null },
}));
jest.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: 1, username: "验收用户" }, isAuthenticated: true, isLoading: false }),
  useAuthFetch: () => mockAuthFetch,
}));
jest.mock("@/hooks/useSafeRouter", () => ({ useSafeRouter: () => ({ push: mockPush }) }));
jest.mock("expo-router", () => ({ useFocusEffect: (callback: () => void) => require("react").useEffect(callback, [callback]) }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("@/hooks/useAppThemeColors", () => ({ useAppThemeColors: () => ({ surface: "white", brand: "green" }) }));
jest.mock("@/components/Screen", () => ({ Screen: ({ children }: { children: React.ReactNode }) => children }));
jest.mock("@/components/ThemedFontAwesome6", () => "Icon");

import ProfileScreen from "./index";

test("profile shows one section at a time and keeps health and kitchen tools reachable", async () => {
  mockList.mockResolvedValue([]);
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<ProfileScreen />); });
    const select = (name: string) => act(() => {
      tree.root.findByProps({ accessibilityRole: "tab", accessibilityLabel: name }).props.onPress();
    });
    const labels = () => tree.root.findAllByType(Text).map(node => node.props.children);
    expect(labels()).not.toContain("饮食手记");
    expect(labels()).not.toContain("今日饮水");
    expect(labels().filter(label => label === "创作中心")).toHaveLength(1);
    act(() => { tree.root.findByProps({ accessibilityLabel: "打开创作中心" }).props.onPress(); });
    expect(mockPush).toHaveBeenCalledWith("/creator-center");
    expect(labels()).toEqual(expect.arrayContaining(["我的餐单", "共餐忌口", "库存周报", "烹饪队列", "退出登录"]));
    expect(labels()).not.toContain("身体数据");
    select("健康档案");
    expect(labels()).toContain("身体数据");
    expect(labels()).not.toContain("创作中心");
    expect(labels()).not.toContain("今日手记");
    select("常用服务");
    expect(labels()).toContain("我的餐单");
  } finally { if (tree) act(() => tree.unmount()); }
});
