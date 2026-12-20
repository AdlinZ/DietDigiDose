import React from "react";
import renderer, { act } from "react-test-renderer";
import { ScrollView, Text } from "react-native";
import { Image as CoverImage } from "expo-image";

const mockPostPage = jest.fn();
const mockAuthFetch = jest.fn();
let mockIsAuthenticated = false;
let mockReturnTab: string | undefined;
const mockRouter = { push: jest.fn() };
jest.mock("@/services/api", () => ({ communityApi: { postPage: (...args: unknown[]) => mockPostPage(...args) } }));
jest.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ isAuthenticated: mockIsAuthenticated }), useAuthFetch: () => mockAuthFetch }));
jest.mock("@/hooks/useSafeRouter", () => ({ useSafeRouter: () => mockRouter, useSafeSearchParams: () => ({ tab: mockReturnTab }) }));
jest.mock("expo-router", () => ({ useFocusEffect: (callback: () => void) => require("react").useEffect(callback, [callback]) }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 24, bottom: 32, left: 0, right: 0 }) }));
jest.mock("@/hooks/useAppThemeColors", () => ({ useAppThemeColors: () => ({ brand: "#74C69D" }) }));
jest.mock("@/components/Screen", () => ({ Screen: ({ children }: { children: React.ReactNode }) => children }));
jest.mock("@/components/ThemedFontAwesome6", () => () => null);
jest.mock("@/components/RecipeCover", () => ({ RecipeCover: () => null }));
jest.mock("@/utils/defaultAvatar", () => ({ getAvatarSource: () => ({ uri: "avatar" }) }));

import CommunityScreen from "./index";
import { LinkedRecipeCard } from "@/components/LinkedRecipeCard";

beforeEach(() => { jest.clearAllMocks(); mockIsAuthenticated = false; mockReturnTab = undefined; });

test("scrolling near the bottom loads one page and leaves room for the floating dock", async () => {
  mockPostPage.mockResolvedValueOnce({ items: [], nextCursor: "page-two" });
  let finishPage: (page: unknown) => void = () => undefined;
  mockPostPage.mockImplementationOnce(() => new Promise((resolve) => { finishPage = resolve; }));
  let tree: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<CommunityScreen />); });
  const list = tree!.root.findAllByType(ScrollView)[0];
  expect(list.props.contentContainerStyle.paddingBottom).toBe(172);
  const event = { nativeEvent: { layoutMeasurement: { height: 600 }, contentOffset: { y: 500 }, contentSize: { height: 1200 } } };
  act(() => { list.props.onScroll(event); list.props.onScroll(event); });
  expect(mockPostPage).toHaveBeenCalledTimes(2);
  expect(mockPostPage.mock.calls[1][0]).toContain("cursor=page-two");
  expect(list.props.refreshControl.props.refreshing).toBe(false);
  await act(async () => { finishPage({ items: [], nextCursor: null }); });
  act(() => list.props.onScroll(event));
  expect(mockPostPage).toHaveBeenCalledTimes(2);
  act(() => tree!.unmount());
}, 20_000);

test("posts without an available recipe show no missing-recipe notice", () => {
  let tree: renderer.ReactTestRenderer;
  act(() => { tree = renderer.create(<LinkedRecipeCard recipe={null} unavailable />); });
  expect(tree!.toJSON()).toBeNull();
});

test("discovery uses the uploaded photo proportions and keeps the full post when its cover fails", async () => {
  const post = {
    id: 10, user_id: 5, username: "小春", likes_count: 12,
    content: "今天的午饭\n红烧肉配一碗米饭", image_urls: ["/lunch.jpg", "/rice.jpg"],
  };
  mockPostPage.mockResolvedValueOnce({ items: [post], nextCursor: null });
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<CommunityScreen />); });
  try {
    const cover = tree.root.findByType(CoverImage);
    const labels = () => tree.root.findAllByType(Text).map(node => node.props.children);
    expect(cover.props.source.uri).toBe("/lunch.jpg");
    act(() => cover.props.onLoad({ source: { width: 600, height: 800 } }));
    expect(cover.props.style.aspectRatio).toBe(0.75);
    expect(labels()).toContain("今天的午饭");
    expect(labels()).not.toContain("红烧肉配一碗米饭");
    act(() => cover.props.onError());
    expect(tree.root.findAllByType(CoverImage)).toHaveLength(0);
    expect(labels()).toContain("红烧肉配一碗米饭");
    tree.root.findByProps({ accessibilityLabel: post.content }).props.onPress();
    expect(mockRouter.push).toHaveBeenCalledWith("/post-detail", { id: 10, postData: post });
  } finally {
    act(() => tree.unmount());
  }
});

test("community keeps the search field collapsed until opened and restores the active channel on cancel", async () => {
  mockPostPage.mockResolvedValue({ items: [], nextCursor: null });
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<CommunityScreen />); });
  try {
    const channel = (name: string) => tree.root.findByProps({ accessibilityRole: "tab", accessibilityLabel: name });
    expect([...new Set(tree.root.findAllByProps({ accessibilityRole: "tab" }).map(tab => tab.props.accessibilityLabel))])
      .toEqual(["关注", "推荐", "晒饭", "菜谱"]);
    expect(channel("推荐").props.accessibilityState.selected).toBe(true);
    await act(async () => { channel("晒饭").props.onPress(); });
    const control = (accessibilityLabel: string) => tree.root.findByProps({ accessibilityLabel });
    for (const accessibilityLabel of ["搜索社区内容", "发布社区动态", "更多寻味分区"]) {
      expect(tree.root.findAllByProps({ accessibilityLabel })).toHaveLength(0);
    }
    act(() => control("打开社区搜索").props.onPress());
    expect(channel("晒饭").props.accessibilityState.selected).toBe(true);
    expect(channel("榜单")).toBeTruthy();
    expect(channel("活动")).toBeTruthy();
    await act(async () => { channel("问答").props.onPress(); });
    expect(channel("问答").props.accessibilityState.selected).toBe(true);
    expect(mockPostPage.mock.calls.at(-1)?.[0]).toContain(encodeURIComponent("问答"));
    act(() => control("搜索社区内容").props.onChangeText("早餐"));
    expect(control("搜索社区内容").props.value).toBe("早餐");
    await act(async () => { control("取消搜索").props.onPress(); });
    expect(channel("晒饭").props.accessibilityState.selected).toBe(true);
    expect(tree.root.findAllByProps({ accessibilityLabel: "问答" })).toHaveLength(0);
    act(() => control("打开社区搜索").props.onPress());
    expect(control("搜索社区内容").props.value).toBe("");
  } finally {
    act(() => tree.unmount());
  }
});

test("discovery alternates posts between columns and keeps author and recipe links independent", async () => {
  mockPostPage.mockResolvedValueOnce({
    items: ["小满", "阿青", "小春"].map((username, i) => ({
      id: i + 1, user_id: i + 11, username, content: "今天的午饭", likes_count: 0,
      linked_recipe: i === 1 ? { id: 7, title: "肥牛饭" } : null,
    })),
    nextCursor: null,
  });
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<CommunityScreen />); });
    const authors = () => tree.root.findAllByType(Text).map(node => node.props.children)
      .filter(label => ["小满", "阿青", "小春"].includes(label));
    expect(authors()).toEqual(["小满", "小春", "阿青"]);
    const event = { stopPropagation: jest.fn() };
    tree.root.findByProps({ accessibilityLabel: "查看小春的主页" }).props.onPress(event);
    expect(mockRouter.push).toHaveBeenCalledWith("/user-profile", { userId: 13 });
    tree.root.findByProps({ accessibilityLabel: "查看关联菜谱 肥牛饭" }).props.onPress(event);
    expect(mockRouter.push).toHaveBeenCalledWith("/recipe-detail", { id: 7 });
    expect(event.stopPropagation).toHaveBeenCalledTimes(2);
    act(() => tree.root.findByProps({ accessibilityLabel: "打开社区搜索" }).props.onPress());
    act(() => tree.root.findByProps({ accessibilityLabel: "搜索社区内容" }).props.onChangeText("阿青"));
    expect(authors()).toEqual(["阿青"]);
    act(() => tree.root.findByProps({ accessibilityLabel: "清空搜索" }).props.onPress());
    expect(authors()).toEqual(["小满", "小春", "阿青"]);
  } finally { if (tree) act(() => tree.unmount()); }
});

test("the new sections show followed authors, daily notes and available recipes separately", async () => {
  mockIsAuthenticated = true;
  mockPostPage.mockResolvedValue({items: [
    {id: 1, user_id: 2, username: "小满", content: "今日食记", likes_count: 0, category: "寻味", author_is_followed: true},
    {id: 2, user_id: 3, username: "阿青", content: "今日菜谱", likes_count: 0, category: "寻味", linked_recipe: {id: 7, title: "肥牛饭"}},
    {id: 3, user_id: 4, username: "小春", content: "今日问答", likes_count: 0, category: "问答"},
  ], nextCursor: null});
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<CommunityScreen />); });
  try {
    const labels = () => tree.root.findAllByType(Text).map(node => node.props.children)
      .filter(value => ["今日食记", "今日菜谱", "今日问答"].includes(value));
    expect(labels()).toEqual(expect.arrayContaining(["今日食记", "今日菜谱", "今日问答"]));
    const select = (accessibilityLabel: string) => act(async () => {
      tree.root.findByProps({ accessibilityRole: "tab", accessibilityLabel }).props.onPress();
    });
    await select("关注"); expect(labels()).toEqual(["今日食记"]);
    await select("晒饭"); expect(labels()).toEqual(["今日食记"]);
    expect(mockPostPage.mock.calls.at(-1)?.[0]).toContain("category=" + encodeURIComponent("寻味"));
    await select("菜谱"); expect(labels()).toEqual(["今日菜谱"]);
  } finally { act(() => tree.unmount()); }
});

test("guests can return to following after sign-in or keep browsing recommendations", async () => {
  mockPostPage.mockResolvedValue({items: [], nextCursor: null});
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<CommunityScreen />); });
  try {
    const channel = (accessibilityLabel: string) => tree.root.findByProps({ accessibilityRole: "tab", accessibilityLabel });
    const button = (accessibilityLabel: string) => tree.root.findByProps({ accessibilityRole: "button", accessibilityLabel });
    await act(async () => { channel("关注").props.onPress(); });
    act(() => button("登录后查看关注动态").props.onPress());
    expect(mockRouter.push).toHaveBeenCalledWith("/login", {returnTo: {pathname: "/community", params: {tab: "following"}}});
    await act(async () => { button("先看推荐内容").props.onPress(); });
    expect(channel("推荐").props.accessibilityState.selected).toBe(true);
    mockIsAuthenticated = true;
    mockReturnTab = "following";
    await act(async () => { tree.update(<CommunityScreen />); });
    expect(channel("关注").props.accessibilityState.selected).toBe(true);
    expect(tree.root.findAllByProps({accessibilityLabel: "登录后查看关注动态"})).toHaveLength(0);
  } finally { act(() => tree.unmount()); }
});

test.each([
  ["关注", false, "登录后查看已关注食友的动态"],
  ["关注", true, "暂时没有已关注食友的动态"],
  ["菜谱", true, "暂时没有关联菜谱的帖子"],
] as const)("%s shows labeled community fallback (signed in: %s)", async (tab, signedIn, hint) => {
  mockIsAuthenticated = signedIn;
  mockPostPage.mockResolvedValue({
    items: [{ id: 11, user_id: 4, username: "阿青", content: "今天煮面", likes_count: 0 }],
    nextCursor: "next",
  });
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<CommunityScreen />); });
  try {
    await act(async () => { tree.root.findByProps({ accessibilityRole: "tab", accessibilityLabel: tab }).props.onPress(); });
    const labels = () => tree.root.findAllByType(Text).map(node => node.props.children);
    expect(labels()).toEqual(expect.arrayContaining(["社区推荐", hint, "今天煮面", "加载更多内容"]));
    expect(tree.root.findByProps({ accessibilityRole: "tab", accessibilityLabel: tab }).props.accessibilityState.selected).toBe(true);
    act(() => tree.root.findByProps({ accessibilityLabel: "打开社区搜索" }).props.onPress());
    act(() => tree.root.findByProps({ accessibilityLabel: "搜索社区内容" }).props.onChangeText("找不到的菜"));
    expect(labels()).not.toContain("今天煮面");
    expect(labels()).not.toContain("社区推荐");
  } finally { act(() => tree.unmount()); }
});

test("a recipe arriving on the next page replaces fallback instead of mixing the feeds", async () => {
  mockPostPage.mockResolvedValue({
    items: [{ id: 11, user_id: 4, username: "阿青", content: "今天煮面", likes_count: 0 }],
    nextCursor: "next",
  });
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<CommunityScreen />); });
  try {
    await act(async () => { tree.root.findByProps({ accessibilityRole: "tab", accessibilityLabel: "菜谱" }).props.onPress(); });
    mockPostPage.mockResolvedValueOnce({
      items: [{ id: 12, user_id: 4, username: "阿青", content: "番茄炒蛋的做法", likes_count: 0, linked_recipe: { id: 8, title: "番茄炒蛋" } }],
      nextCursor: null,
    });
    await act(async () => {
      tree.root.findAllByType(ScrollView)[0].props.onScroll({
        nativeEvent: { layoutMeasurement: { height: 600 }, contentOffset: { y: 500 }, contentSize: { height: 1200 } },
      });
    });
    expect(mockPostPage.mock.calls.at(-1)?.[0]).toContain("cursor=next");
    const labels = tree.root.findAllByType(Text).map(node => node.props.children);
    expect(labels).toContain("番茄炒蛋的做法");
    expect(labels).not.toContain("今天煮面");
    expect(labels).not.toContain("社区推荐");
  } finally { act(() => tree.unmount()); }
});
