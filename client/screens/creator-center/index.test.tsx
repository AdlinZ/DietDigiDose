import React from "react";
import renderer, { act } from "react-test-renderer";

const mockProfile = jest.fn();
const mockAuthFetch = jest.fn();
const mockRouter = { push: jest.fn(), back: jest.fn(), canGoBack: () => true };
let mockUserId: number | undefined;
jest.mock("@/hooks/useSafeRouter", () => ({ useSafeRouter: () => mockRouter }));
jest.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: mockUserId ? { id: mockUserId } : null, isAuthenticated: Boolean(mockUserId), isLoading: false, sessionGeneration: mockUserId ?? 0 }),
  useAuthFetch: () => mockAuthFetch,
}));
jest.mock("@/services/api", () => ({ communityApi: { userProfile: (...args: unknown[]) => mockProfile(...args) } }));
jest.mock("expo-router", () => ({ useFocusEffect: (callback: () => void) => require("react").useEffect(callback, [callback]) }));
jest.mock("@/components/Screen", () => ({ Screen: ({ children }: { children: React.ReactNode }) => children }));
jest.mock("@/components/ThemedFontAwesome6", () => () => null);

import CreatorCenterScreen from "./index";

test("creator center stays private, opens existing tools and hides past content on account switch", async () => {
  let tree!: renderer.ReactTestRenderer;
  const button = (accessibilityLabel: string) => tree.root.findByProps({ accessibilityRole: "button", accessibilityLabel });
  mockUserId = undefined;
  await act(async () => { tree = renderer.create(<CreatorCenterScreen />); });
  try {
    expect(mockProfile).not.toHaveBeenCalled();
    act(() => button("登录创作中心").props.onPress());
    expect(mockRouter.push).toHaveBeenCalledWith("/login", { returnTo: { pathname: "/creator-center" } });
    mockProfile.mockResolvedValueOnce({posts: [{id: 8, content: "第一位食友的动态"}]});
    mockUserId = 12;
    await act(async () => { tree.update(<CreatorCenterScreen />); });
    expect(mockProfile).toHaveBeenLastCalledWith(mockAuthFetch, 12);
    expect(JSON.stringify(tree.toJSON())).toContain("第一位食友的动态");
    act(() => button("发布动态").props.onPress());
    expect(mockRouter.push).toHaveBeenCalledWith("/post-create");
    act(() => button("管理菜谱投稿").props.onPress());
    expect(mockRouter.push).toHaveBeenCalledWith("/recipe-submit", { tab: "mine" });
    mockProfile.mockResolvedValueOnce({posts: []});
    mockUserId = 23;
    await act(async () => { tree.update(<CreatorCenterScreen />); });
    expect(mockProfile).toHaveBeenLastCalledWith(mockAuthFetch, 23);
    expect(JSON.stringify(tree.toJSON())).not.toContain("第一位食友的动态");
  } finally { act(() => tree.unmount()); }
});
