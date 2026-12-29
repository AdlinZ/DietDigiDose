import React, { useState } from "react";
import renderer, { act } from "react-test-renderer";
import { TouchableOpacity } from "react-native";
import { RecipeBrowseControls } from "./RecipeBrowseVisuals";

jest.mock("@/components/ThemedFontAwesome6", () => "Icon");
jest.mock("expo-image", () => ({ Image: "Image" }));
jest.mock("react-native-svg", () => ({ __esModule:true, default:"Svg", Circle:"Circle", Ellipse:"Ellipse", Path:"Path", Rect:"Rect" }));
jest.mock("@/hooks/useAppThemeColors", () => ({useAppThemeColors:()=>({})}));

test("the recipe-only scope stays visible and a guest cannot select a private library", () => {
  const login=jest.fn(), favorites=jest.fn(), change=jest.fn();
  let tree!:renderer.ReactTestRenderer;
  act(()=>{tree=renderer.create(<RecipeBrowseControls scope="official" onScope={change} canViewPersonal={false} onLogin={login} onFavorites={favorites} search="" onSearch={jest.fn()} category="全部" onCategory={jest.fn()} time={0} onTime={jest.fn()} match="全部" onMatch={jest.fn()}/>);});
  const btn=(label:string)=>tree.root.findAllByType(TouchableOpacity).find(n=>n.props.accessibilityLabel===label)!;
  expect(btn("官方库").props.accessibilityState.selected).toBe(true);
  act(()=>btn("我的食谱").props.onPress());expect(login).toHaveBeenCalledTimes(1);expect(change).not.toHaveBeenCalled();
  act(()=>btn("收藏菜谱").props.onPress());expect(favorites).toHaveBeenCalledTimes(1);
  act(()=>tree.unmount());
});

test("time and inventory choices compose and reset without changing library/category", () => {
  const searched=jest.fn();
  function Example() {
    const [scope,setScope]=useState<"official"|"personal">("official");
    const [category,setCategory]=useState("全部");
    const [time,setTime]=useState(0);
    const [match,setMatch]=useState("全部");
    return <RecipeBrowseControls scope={scope} onScope={setScope} canViewPersonal onLogin={jest.fn()} onFavorites={jest.fn()} favoriteCount={2} search="番茄" onSearch={searched} category={category} onCategory={setCategory} time={time} onTime={setTime} match={match} onMatch={setMatch}/>;
  }
  let tree!:renderer.ReactTestRenderer;
  act(()=>{tree=renderer.create(<Example/>);});
  const btn=(label:string)=>tree.root.findAllByType(TouchableOpacity).find(n=>n.props.accessibilityLabel===label)!;
  const press=(label:string)=>act(()=>btn(label).props.onPress());
  press("我的食谱");press("快手菜");press("筛选");press("15 分钟内");press("完全可做");
  expect(btn("筛选，已选 2 项").props.accessibilityState.selected).toBe(true);
  press("收起筛选");expect(btn("完全可做")).toBeUndefined();
  press("筛选，已选 2 项");expect(btn("完全可做").props.accessibilityState.selected).toBe(true);
  press("重置食谱筛选");expect(btn("我的食谱").props.accessibilityState.selected).toBe(true);expect(btn("快手菜").props.accessibilityState.selected).toBe(true);
  press("清空搜索");expect(searched).toHaveBeenCalledWith("");
  act(()=>tree.unmount());
});
