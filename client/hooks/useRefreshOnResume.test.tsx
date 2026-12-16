import React from "react";
import renderer, { act } from "react-test-renderer";
import { AppState, Platform } from "react-native";
import { useRefreshOnResume } from "./useRefreshOnResume";

jest.mock("expo-router", () => ({
  useFocusEffect: (callback: () => void) => require("react").useEffect(callback, [callback]),
}));

function Harness({ refresh }: { refresh: () => void }) {
  useRefreshOnResume(refresh);
  return null;
}

test("Web reconnect refreshes only a visible route and removes both listeners on exit", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  const os = Platform.OS;
  const state = AppState.currentState;
  const listeners = new Set<() => void>();
  const browser = {
    addEventListener: (event: string, handler: () => void) => { if (event === "online") listeners.add(handler); },
    removeEventListener: (event: string, handler: () => void) => { if (event === "online") listeners.delete(handler); },
  };
  const refresh = jest.fn();
  const remove = jest.fn();
  const subscription = jest.spyOn(AppState, "addEventListener").mockReturnValue({ remove });
  let tree: renderer.ReactTestRenderer | undefined;
  try {
    Object.defineProperty(Platform, "OS", { configurable: true, value: "web" });
    Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
    act(() => { tree = renderer.create(<Harness refresh={refresh} />); });
    AppState.currentState = "background";
    listeners.forEach(notify => notify());
    expect(refresh).not.toHaveBeenCalled();
    AppState.currentState = "active";
    listeners.forEach(notify => notify());
    expect(refresh).toHaveBeenCalledTimes(1);
    act(() => tree?.unmount());
    expect(listeners.size).toBe(0);
    expect(remove).toHaveBeenCalledTimes(1);
  } finally {
    subscription.mockRestore();
    AppState.currentState = state;
    Object.defineProperty(Platform, "OS", { configurable: true, value: os });
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
