import React from "react";
import renderer, { act } from "react-test-renderer";
import { TouchableOpacity } from "react-native";
import { BrowseEmptyState } from "./BrowseEmptyState";

jest.mock("@/components/ThemedFontAwesome6", () => "Icon");

function mount(overrides: Partial<React.ComponentProps<typeof BrowseEmptyState>> = {}) {
  const onRetry = jest.fn();
  const onPrimary = jest.fn();
  const onReset = jest.fn();
  let tree!: renderer.ReactTestRenderer;
  act(() => { tree = renderer.create(<BrowseEmptyState kind="inventory" unavailable={false}
    onRetry={onRetry} onPrimary={onPrimary} onReset={onReset} {...overrides} />); });
  const button = () => tree.root.findByType(TouchableOpacity);
  return { button, onRetry, onPrimary, onReset, press: () => act(() => button().props.onPress()),
    dispose: () => act(() => tree.unmount()) };
}

test.each(["inventory", "recipes"] as const)("unavailable %s offers a read retry rather than implying it is empty", kind => {
  const page = mount({ kind, unavailable: true, hasMore: true });
  expect(page.button().props.accessibilityLabel).toBe("重试");
  page.press();
  expect(page.onRetry).toHaveBeenCalledTimes(1);
  expect(page.onPrimary).not.toHaveBeenCalled();
  page.dispose();
});

test("a recipe filter can continue paging even when no loaded matches are visible", () => {
  const page = mount({ kind: "recipes", hasMore: true, hasFilters: true });
  expect(page.button().props.accessibilityLabel).toBe("继续加载食谱");
  page.press();
  expect(page.onPrimary).toHaveBeenCalledTimes(1);
  expect(page.onReset).not.toHaveBeenCalled();
  page.dispose();
});

test("recipe paging is disabled while a page is already loading", () => {
  const page = mount({ kind: "recipes", hasMore: true, loadingMore: true });
  expect(page.button().props.disabled).toBe(true);
  page.dispose();
});

test.each([
  [{ kind: "recipes", hasFilters: true }, "清除筛选", "onReset"],
  [{ kind: "inventory", hasItems: true }, "查看全部食材", "onReset"],
  [{ kind: "inventory" }, "存食材", "onPrimary"],
] as const)("shows a relevant recovery action for %j", (props, label, callback) => {
  const page = mount(props);
  expect(page.button().props.accessibilityLabel).toBe(label);
  page.press();
  expect(page[callback]).toHaveBeenCalledTimes(1);
  page.dispose();
});
