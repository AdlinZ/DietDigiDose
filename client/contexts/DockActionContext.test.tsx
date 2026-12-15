import React from "react";
import renderer, { act } from "react-test-renderer";
import { Pressable } from "react-native";
import { DockActionProvider, useDockAction, useScreenDockAction } from "./DockActionContext";

jest.mock("expo-router", () => ({
  useFocusEffect: (callback: () => () => void) => require("react").useEffect(callback, [callback]),
}));

function Shortcut() {
  const action = useDockAction();
  return action && <Pressable accessibilityLabel={action.label} onPress={action.onPress} />;
}

function Community({ publish }: { publish: () => void }) {
  useScreenDockAction({ route: "community", label: "发布", onPress: publish });
  return null;
}

function Inventory() {
  useScreenDockAction({ route: "inventory", label: "存食材", onPress: jest.fn() });
  return null;
}

test("quick action follows the current channel and an outgoing screen cannot clear its replacement", () => {
  const publishPost = jest.fn();
  const askQuestion = jest.fn();
  const layout = (publish?: () => void, inventory = false) => (
    <DockActionProvider>
      {publish && <Community publish={publish} />}
      {inventory && <Inventory />}
      <Shortcut />
    </DockActionProvider>
  );
  let tree!: renderer.ReactTestRenderer;
  try {
    act(() => { tree = renderer.create(layout(publishPost)); });
    act(() => tree.update(layout(askQuestion)));
    tree.root.findByProps({ accessibilityLabel: "发布" }).props.onPress();
    expect(askQuestion).toHaveBeenCalledTimes(1);
    expect(publishPost).not.toHaveBeenCalled();
    act(() => tree.update(layout(askQuestion, true)));
    act(() => tree.update(layout(undefined, true)));
    expect(tree.root.findByProps({ accessibilityLabel: "存食材" })).toBeTruthy();
    act(() => tree.update(layout()));
    expect(tree.toJSON()).toBeNull();
  } finally {
    if (tree) act(() => tree.unmount());
  }
});
