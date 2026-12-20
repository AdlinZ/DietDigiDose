import React, { useState } from "react";
import renderer, { act } from "react-test-renderer";
import { TouchableOpacity } from "react-native";
import { InventoryFilters, RecipeFilters } from "./BrowseFilters";

jest.mock("@/components/ThemedFontAwesome6", () => "Icon");

function mount(element: React.ReactElement) {
  let tree!: renderer.ReactTestRenderer;
  act(() => { tree = renderer.create(element); });
  const button = (label: string) => tree.root.findAllByType(TouchableOpacity)
    .find(node => node.props.accessibilityLabel === label);
  return {
    button,
    press: (label: string) => act(() => { button(label)!.props.onPress(); }),
    unmount: () => act(() => tree.unmount()),
  };
}

test("storage and extra categories share a single selection", () => {
  const select = jest.fn();
  function Filters() {
    const [category, setCategory] = useState("冷藏库");
    return <InventoryFilters category={category} onChange={key => { select(key); setCategory(key); }} />;
  }
  const { press, button, unmount } = mount(<Filters />);
  expect(button("冷藏")!.props.accessibilityState.selected).toBe(true);
  expect(button("蔬菜")).toBeUndefined();
  press("更多食材筛选");
  expect(button("位置待确认")).toBeDefined();
  press("蔬菜");
  expect(select).toHaveBeenLastCalledWith("蔬菜");
  expect(button("更多食材筛选")!.props.accessibilityState).toEqual({ expanded: false, selected: true });
  expect(button("冷藏")!.props.accessibilityState.selected).toBe(false);
  press("冷冻");
  expect(select).toHaveBeenLastCalledWith("冷冻库");
  unmount();
});

test("recipe shortcuts highlight the selected key and collapsed filters keep their values", () => {
  const update = jest.fn();
  function Filters() {
    const [category, setCategory] = useState("全部");
    const [time, setTime] = useState(0);
    const [match, setMatch] = useState("全部");
    const [scope, setScope] = useState<"official" | "personal">("official");
    return <RecipeFilters search="豆腐" onSearch={update} category={category} onCategory={setCategory}
      time={time} onTime={setTime} match={match} onMatch={setMatch}
      scope={scope} onScope={setScope} canViewPersonal onFavorites={() => update("favorites")} />;
  }
  const { press, button, unmount } = mount(<Filters />);
  for (const label of ["增肌", "减脂", "快手菜", "库存匹配"]) {
    press(label);
    expect(button(label)!.props.accessibilityState.selected).toBe(true);
  }
  expect(button("优先临期")).toBeUndefined();
  expect(button("官方库")).toBeUndefined();
  expect(button("我的食谱")).toBeUndefined();
  press("筛选");
  expect(button("官方库")!.props.accessibilityState.selected).toBe(true);
  press("我的食谱");
  press("收起筛选");
  expect(button("我的食谱")).toBeUndefined();
  press("筛选，当前为我的食谱");
  expect(button("我的食谱")!.props.accessibilityState.selected).toBe(true);
  press("官方库");
  press("15 分钟内");
  press("优先临期");
  press("筛选，已选 2 项");
  expect(button("优先临期")).toBeUndefined();
  press("筛选，已选 2 项");
  expect(button("15 分钟内")!.props.accessibilityState.selected).toBe(true);
  expect(button("优先临期")!.props.accessibilityState.selected).toBe(true);
  press("重置食谱筛选");
  expect(button("筛选")!.props.accessibilityState.selected).toBe(false);
  expect(button("库存匹配")!.props.accessibilityState.selected).toBe(true);
  press('收藏菜谱');
  expect(update).toHaveBeenCalledWith('favorites');
  press('清空搜索');
  expect(update).toHaveBeenCalledWith("");
  unmount();
});
