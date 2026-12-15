import React from "react";
import renderer, { act } from "react-test-renderer";
import { Keyboard, Platform, Text } from "react-native";
import { useTabKeyboard } from "./useTabKeyboard";

test.each(["ios", "android"])("%s leaves keyboard insets to the screen and restores the dock on hide", os => {
  const original = Platform.OS;
  Object.defineProperty(Platform, "OS", { configurable: true, value: os });
  const events = new Map<string, () => void>();
  const listener = jest.spyOn(Keyboard, "addListener").mockImplementation((event, callback) => {
    events.set(event, callback as () => void);
    return { remove: () => events.delete(event) };
  });
  function Probe() {
    const inset = useTabKeyboard();
    return <Text>{inset}</Text>;
  }

  let tree!: renderer.ReactTestRenderer;
  try {
    act(() => { tree = renderer.create(<Probe />); });
    expect(tree.root.findByType(Text).props.children).toBeNull();
    act(() => events.get(os === "ios" ? "keyboardWillShow" : "keyboardDidShow")!());
    expect(tree.root.findByType(Text).props.children).toBe(0);
    act(() => events.get(os === "ios" ? "keyboardWillHide" : "keyboardDidHide")!());
    expect(tree.root.findByType(Text).props.children).toBeNull();
  } finally {
    if (tree) act(() => tree.unmount());
    listener.mockRestore();
    Object.defineProperty(Platform, "OS", { configurable: true, value: original });
  }
  expect(events.size).toBe(0);
});
