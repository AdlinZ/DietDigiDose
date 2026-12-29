import React from "react";
import renderer, { act } from "react-test-renderer";
import { Text } from "react-native";
import { toLocalDateKey } from "@/utils/date";

const mockFocused = true;
const mockSave = jest.fn();
const mockPush = jest.fn();
const mockAuthFetch = jest.fn();
jest.mock("@/services/api", () => ({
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

import TodayWaterCard from "./TodayWaterCard";

test("water totals only change after a successful save", async () => {
  mockSave.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({});
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<TodayWaterCard date={toLocalDateKey()} />); });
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
