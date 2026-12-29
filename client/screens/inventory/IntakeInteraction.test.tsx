import React from "react";
import renderer, { act } from "react-test-renderer";
import { Modal, PanResponder, Text, TouchableOpacity } from "react-native";
import { IntakeCatalog } from "./IntakeCatalog";
import { BatchReviewModal } from "./InventoryModals";
import { SwipeIntakeRow } from "./SwipeIntakeRow";

jest.mock("@/components/ThemedFontAwesome6", () => () => null);
jest.mock("@/services/api", () => ({ foodsApi: { search: jest.fn() } }));
jest.mock("@/components/SmartDateInput", () => ({ SmartDateInput: () => null }));
jest.mock("uniwind", () => ({ useCSSVariable: () => ["#ffffff", "#666666"] }));
jest.mock("expo-linear-gradient", () => ({ LinearGradient: () => null }));

let tree: renderer.ReactTestRenderer;
function render(element: React.ReactElement) {
  act(() => { tree = renderer.create(element); });
}
afterEach(() => {
  act(() => tree.unmount());
  jest.restoreAllMocks();
});
function button(label: string) {
  return tree.root.findAllByType(TouchableOpacity).find(node =>
    node.props.accessibilityLabel === label ||
    node.findAllByType(Text).some(text => text.props.children === label)
  );
}
function press(label: string) {
  const node = button(label);
  expect(node).toBeDefined();
  expect(node!.props.disabled).toBeFalsy();
  act(() => node!.props.onPress());
}

test("catalog filters bakery items and routes photo separately from confirmation", () => {
  const pick = jest.fn(), photo = jest.fn(), review = jest.fn();
  render(<IntakeCatalog entries={[]} inventory={[{ food_name: "吐司面包", category: "休闲零食", storage_location: "常温" } as any]}
    onPick={pick} onPhoto={photo} onReview={review} onRemove={jest.fn()} onCustom={jest.fn()} bottomInset={0} />);
  press("全部分类");
  press("乳品烘焙");
  press("烘焙");
  expect(button("添加鸡蛋")).toBeUndefined();
  press("添加吐司面包");
  expect(pick).toHaveBeenCalledWith(expect.objectContaining({ name: "吐司面包" }));
  press("拍照识别");
  expect(photo).toHaveBeenCalledTimes(1);
  expect(review).not.toHaveBeenCalled();
});

function renderReview() {
  const onSave = jest.fn(), onChange = jest.fn(), onClose = jest.fn();
  const foods = [{ id: "1", foodName: "鸡蛋", quantity: "1个", selected: true, suggestedStorageLocation: "冷藏", estimatedExpireDays: null }];
  const props = { visible: true, foods, saving: false, onSave, onChange, onClose, onAddItem: jest.fn(), onMergeDuplicates: jest.fn() };
  render(<BatchReviewModal {...props} />);
  return props;
}

test("system back dismisses only the wheel and does not write", () => {
  const { onClose, onChange, onSave } = renderReview();
  press("修改鸡蛋数量");
  press("精确输入");
  act(() => tree.root.findByType(Modal).props.onRequestClose());
  expect(onClose).not.toHaveBeenCalled();
  expect(onChange).not.toHaveBeenCalled();
  expect(onSave).not.toHaveBeenCalled();
});

test("photo review uses the last wheel selection and keeps retry available", () => {
  const props = renderReview();
  const { onChange, onSave } = props;
  press("修改鸡蛋数量");
  press("精确输入");
  act(() => tree.root.findAll(node => node.props.accessibilityLabel === "精确数量")[0].props.onChangeText("7"));
  const amount = tree.root.findAll(node => node.props.accessibilityLabel === "数量滚轮" && node.props.onScroll)[0];
  act(() => amount.props.onScroll({ nativeEvent: { contentOffset: { y: 6 * 44 } } }));
  press("完成");
  expect(onChange).toHaveBeenCalledWith([expect.objectContaining({ quantity: "2个" })]);
  expect(onSave).not.toHaveBeenCalled();
  act(() => tree.update(<BatchReviewModal {...props} locked />));
  expect(button("修改鸡蛋数量")!.props.disabled).toBe(true);
  press("一键批量入库 1 项");
  expect(onSave).toHaveBeenCalledTimes(1);
});

test("a horizontal swipe reveals deletion without removing and locking resets the row", () => {
  const create = jest.spyOn(PanResponder, "create");
  const remove = jest.fn();
  const row = (disabled: boolean) => <SwipeIntakeRow disabled={disabled} onRemove={remove}><Text>鸡蛋</Text></SwipeIntakeRow>;
  render(row(false));
  const gesture = create.mock.calls[0][0];
  expect(gesture.onMoveShouldSetPanResponder!({} as any, { dx: -18, dy: 45 } as any)).toBe(false);
  expect(gesture.onMoveShouldSetPanResponder!({} as any, { dx: -50, dy: 0 } as any)).toBe(true);
  act(() => gesture.onPanResponderRelease!({} as any, { dx: -50 } as any));
  expect(button("滑动删除食材")!.props.disabled).toBe(false);
  act(() => tree.update(row(true)));
  act(() => tree.update(row(false)));
  expect(button("滑动删除食材")!.props.disabled).toBe(true);
  expect(remove).not.toHaveBeenCalled();
});
