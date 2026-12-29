import React from "react";
import renderer, { act } from "react-test-renderer";
import type { BottomTabBarProps } from "@react-navigation/bottom-tabs";
import { AppTabBar } from "./AppTabBar";

const mockPush = jest.fn();
jest.mock("@/hooks/useSafeRouter", () => ({ useSafeRouter: () => ({ push: mockPush }) }));
jest.mock("@/hooks/useTabKeyboard", () => ({ useTabKeyboard: () => null }));
jest.mock("@/contexts/ThemeContext", () => ({ useThemePreference: () => ({ resolvedTheme: "light" }) }));
jest.mock("@/contexts/DockActionContext", () => ({ useDockAction: () => null }));
jest.mock("@/hooks/useAppThemeColors", () => ({ useAppThemeColors: () => ({}) }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock("expo-blur", () => ({ BlurView: "BlurView" }));
jest.mock("expo-linear-gradient", () => ({ LinearGradient: "LinearGradient" }));
jest.mock("@expo/vector-icons/Ionicons", () => "Icon");
jest.mock("@expo/vector-icons/MaterialCommunityIcons", () => "Icon");
jest.mock("react-native-reanimated", () => {
  const transition = { duration: () => transition, reduceMotion: () => transition };
  return { __esModule: true, default: { View: require("react-native").View }, FadeIn: transition, LinearTransition: transition, ReduceMotion: { System: "system" }, useAnimatedStyle: (fn: () => unknown) => fn(), withSpring: (value: unknown) => value };
});
const routes = ["index", "recipes", "community", "profile", "inventory", "prep", "journal"].map(name => ({ key: name, name }));
const descriptors = Object.fromEntries(routes.map(route => [route.key, { options: { title: route.name } }]));
function props(current: string) {
  return { state: { routes, index: routes.findIndex(route => route.name === current) }, descriptors, navigation: { emit: jest.fn(() => ({})), navigate: jest.fn() } } as unknown as BottomTabBarProps;
}

test("record is contextual to the food journal, and opens the existing add flow", () => {
  let tree!: renderer.ReactTestRenderer;
  act(() => { tree = renderer.create(<AppTabBar {...props("recipes")} />); });
  const action = (label: string) => tree.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === "function")[0];
  expect(action("记录")).toBeTruthy();
  act(() => action("记录")!.props.onPress());
  expect(mockPush).toHaveBeenCalledWith("/diet-record", { action: "add" });
  expect(action("食语")).toBeUndefined();
  act(() => tree.update(<AppTabBar {...props("index")} />));
  expect(action("记录")).toBeUndefined();
  expect(action("食语")).toBeTruthy();
  act(() => tree.update(<AppTabBar {...props("profile")} />));
  expect(action("记录")).toBeUndefined();
  expect(action("记餐")).toBeUndefined();
  act(() => tree.update(<AppTabBar {...props("community")} />));
  expect(action("记录")).toBeUndefined();
  act(() => tree.unmount());
});
