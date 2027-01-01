import React from "react";
import renderer, { act } from "react-test-renderer";
import { Text } from "react-native";

let mockGuest = false;
const mockList = jest.fn();
const mockPush = jest.fn();
const mockAuthFetch = jest.fn();
jest.mock("@/services/api", () => ({
  dietApi: { list: () => mockList() },
  healthApi: { latest: async () => null, list: async () => [], profile: async () => null },
  recipesApi: { favoriteCount: async () => ({ count: 0 }) },
  communityApi: { userProfile: async () => ({ posts_count: 2, following_count: 3, level: { level: 2, title: "食友" } }) },
}));
jest.mock("@/contexts/AuthContext", () => ({
  useAuth: () => mockGuest ? { user: null, isAuthenticated: false, isLoading: false } : ({ user: { id: 1, username: "验收用户" }, isAuthenticated: true, isLoading: false }),
  useAuthFetch: () => mockAuthFetch,
}));
jest.mock("@/hooks/useSafeRouter", () => ({ useSafeRouter: () => ({ push: mockPush }) }));
jest.mock("expo-router", () => ({ useFocusEffect: (callback: () => void) => require("react").useEffect(callback, [callback]) }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("@/hooks/useAppThemeColors", () => ({ useAppThemeColors: () => ({ surface: "white", brand: "green" }) }));
jest.mock("@/components/Screen", () => ({ Screen: ({ children }: { children: React.ReactNode }) => children }));
jest.mock("@/components/ThemedFontAwesome6", () => "Icon");

import ProfileScreen from "./index";

test("the personal center is a single page with real destinations and no duplicated kitchen or journal entries", async () => {
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<ProfileScreen />); });
    const labels = tree.root.findAllByType(Text).map(node => node.props.children);
    expect(labels.filter(label => label === "创作中心")).toHaveLength(1);
    expect(labels).toEqual(expect.arrayContaining(["动态", "关注", "收藏菜谱", "创作中心", "个人管理", "健康档案与偏好", "健康数据", "家庭共餐", "其他服务", "帮助与反馈"]));
    for (const removed of ["饮食手记", "饮食记录", "我的餐单", "库存周报", "烹饪队列", "退出登录", "常用服务", "连续打卡", "记录餐数"]) expect(labels).not.toContain(removed);
    expect(tree.root.findAll(node => node.props.accessibilityRole === "tab")).toHaveLength(0);
    expect(mockList).not.toHaveBeenCalled();
    const press = (label: string) => act(() => tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === "function")[0].props.onPress());
    for (const [label, path, params] of [
      ["打开创作中心", "/creator-center"], ["发布动态", "/post-create"], ["投稿菜谱", "/recipe-submit"], ["管理投稿", "/recipe-submit", { tab: "mine" }],
      ["打开健康档案与偏好", "/profile-settings"], ["打开健康数据", "/health-data"], ["打开家庭共餐", "/household-dining"], ["打开帮助与反馈", "/feedback"], ["打开设置", "/settings"], ["查看关注", "/following"], ["查看收藏菜谱", "/favorites"], ["查看动态", "/user-profile", { userId: 1 }],
    ] as const) {
      mockPush.mockClear(); press(label); expect(mockPush).toHaveBeenCalledWith(...(params ? [path, params] : [path]));
    }
  } finally { if (tree) act(() => tree.unmount()); }
});

test("a guest can reach the update entry without an account or backend login", async () => {
  mockGuest = true;
  mockPush.mockClear();
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<ProfileScreen />); });
    const about = tree.root.findAll(node => node.props.accessibilityLabel === "关于食光烙记" && typeof node.props.onPress === "function")[0];
    act(() => about.props.onPress());
    expect(mockPush).toHaveBeenCalledWith("/about");
    expect(mockPush).toHaveBeenCalledTimes(1);
  } finally {
    mockGuest = false;
    if (tree) act(() => tree.unmount());
  }
});
