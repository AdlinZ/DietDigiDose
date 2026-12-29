import React from "react";
import renderer, { act } from "react-test-renderer";
import FoodJournal from "./index";
import { SectionTabs } from "@/components/SectionTabs";

let mockSection: string | undefined;
const mockSetParams = jest.fn();
const mockRouter = { setParams: mockSetParams };
jest.mock("@/hooks/useSafeRouter", () => ({
  useSafeRouter: () => mockRouter,
  useSafeSearchParams: () => ({ section: mockSection }),
}));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, left: 0, right: 0 }) }));
jest.mock("@/screens/inventory", () => ({ RecipeLibraryScreen: () => "食谱内容" }));
jest.mock("@/screens/diet-record", () => ({panel}: {panel: string}) => panel === "stats" ? "统计内容" : "饮食记录内容");

test("food journal switches between the library and the same diet-record screen", () => {
  mockSection = undefined;
  let tree!: renderer.ReactTestRenderer;
  act(() => { tree = renderer.create(<FoodJournal />); });
  expect(JSON.stringify(tree.toJSON())).toContain("食谱内容");
  expect(tree.root.findByType(SectionTabs).props.sections.map(({ title }: { title: string }) => title))
    .toEqual(["食谱", "饮食记录", "统计"]);
  expect(tree.root.findAll(node => node.props.accessibilityRole === "header")).toHaveLength(0);
  const choice = (name: string) => tree.root.findAll(node => node.props.accessibilityLabel === name && typeof node.props.onPress === "function")[0];
  expect(choice("食谱").props.accessibilityState.selected).toBe(true);
  act(() => choice("饮食记录").props.onPress());
  expect(JSON.stringify(tree.toJSON())).toContain("饮食记录内容");
  expect(JSON.stringify(tree.toJSON())).not.toContain("食谱内容");
  act(() => choice("统计").props.onPress());
  expect(choice("统计").props.accessibilityState.selected).toBe(true);
  expect(JSON.stringify(tree.toJSON())).toContain("统计内容");
  act(() => choice("饮食记录").props.onPress());
  expect(JSON.stringify(tree.toJSON())).not.toContain("统计内容");
  act(() => tree.unmount());
});

test("an older entry can open the journal directly on diet records", () => {
  mockSection = "records";
  let tree!: renderer.ReactTestRenderer;
  act(() => { tree = renderer.create(<FoodJournal />); });
  expect(tree.root.findAll(node => node.props.accessibilityLabel === "饮食记录" && typeof node.props.onPress === "function")[0].props.accessibilityState.selected).toBe(true);
  expect(mockSetParams).toHaveBeenCalledWith({}, ["section", "view_date", "view_record_id"]);
  act(() => tree.unmount());
});

test("a queue request switches a mounted journal to recipes and survives clearing the route", () => {
  mockSection = "records";
  let tree!: renderer.ReactTestRenderer;
  act(() => { tree = renderer.create(<FoodJournal />); });
  try {
    const active = () => tree.root.findByType(SectionTabs).props.active;
    expect(active()).toBe("records");
    mockSection = "recipes";
    act(() => tree.update(<FoodJournal />));
    expect(active()).toBe("recipes");
    mockSection = undefined;
    act(() => tree.update(<FoodJournal />));
    expect(active()).toBe("recipes");
    act(() => tree.root.findByType(SectionTabs).props.onSelect("stats"));
    expect(active()).toBe("stats");
  } finally {
    act(() => tree.unmount());
  }
});
