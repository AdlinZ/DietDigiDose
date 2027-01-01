import React from "react";
import renderer, { act } from "react-test-renderer";
import { Text, TouchableOpacity } from "react-native";
import RecipeImport from "./index";

const mockRequest = jest.fn();
jest.mock("@/components/Screen", () => ({ Screen: ({ children }: { children: React.ReactNode }) => children }));
jest.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: { id: 17 }, isAuthenticated: true }),
  useAuthFetch: () => jest.fn(),
}));
jest.mock("@/hooks/useSafeRouter", () => ({ useSafeRouter: () => ({}) }));
jest.mock("@/services/api/client", () => ({ requestJson: (...args: unknown[]) => mockRequest(...args) }));
jest.mock("./pickRecipePhoto", () => ({ pickRecipePhoto: async () => "data:image/png;base64,AA==" }));

test.each(["link", "photo"])("import consent follows the current %s for native and Web accessibility", async source => {
  let tree!: renderer.ReactTestRenderer;
  try {
    await act(async () => { tree = renderer.create(<RecipeImport />); });
    const button = (label: RegExp) => {
      const match = tree.root.findAllByType(TouchableOpacity).find(node =>
        node.findAllByType(Text).some(text => label.test(String(text.props.children))));
      if (!match) throw new Error(`Missing button ${label}`);
      return match;
    };
    const press = async (label: RegExp) => act(async () => { await button(label).props.onPress(); });
    const setLink = async (link: string) => act(async () => {
      tree.root.findByProps({ accessibilityLabel: "公开菜谱链接" }).props.onChangeText(link);
    });
    const consent = () => tree.root.findByProps({ accessibilityRole: "checkbox" });
    const assertConsent = (checked: boolean) => {
      expect(consent().props.accessibilityState.checked).toBe(checked);
      expect(consent().props["aria-checked"]).toBe(checked);
      expect(button(/读取公开菜谱|识别并生成草稿/).props.disabled).toBe(!checked);
    };

    if (source === "link") {
      await press(/导入公开菜谱链接/);
      await setLink("https://example.org/one.json");
    } else {
      await press(/选择自有菜谱图片/);
    }
    assertConsent(false);
    await act(async () => { consent().props.onPress(); });
    assertConsent(true);
    if (source === "link") {
      await setLink("https://example.org/two.json");
    } else {
      await press(/移除图片，改用文字/);
      await press(/选择自有菜谱图片/);
    }
    assertConsent(false);
    expect(mockRequest).not.toHaveBeenCalled();
  } finally {
    await act(async () => { tree?.unmount(); });
  }
});

test("a late response after cancellation cannot reopen a recipe", async () => {
  let tree!: renderer.ReactTestRenderer;
  let resolve!: (value: { existingId: number }) => void;
  const pending = new Promise<{ existingId: number }>(done => { resolve = done; });
  mockRequest.mockReturnValueOnce(pending);
  try {
    await act(async () => { tree = renderer.create(<RecipeImport />); });
    const button = (label: RegExp) => tree.root.findAllByType(TouchableOpacity).find(node =>
      node.findAllByType(Text).some(text => label.test(String(text.props.children))));
    act(() => { tree.root.findByProps({ accessibilityLabel: "菜谱正文" }).props.onChangeText("番茄蛋汤"); });
    act(() => { button(/识别并生成草稿/)!.props.onPress(); });
    const { signal } = mockRequest.mock.calls[0][2];
    act(() => { button(/取消，返回素材/)!.props.onPress(); });
    expect(signal.aborted).toBe(true);
    await act(async () => { resolve({ existingId: 42 }); await pending; });
    expect(button(/相同来源已保存/)).toBeUndefined();
    expect(button(/识别并生成草稿/)!.props.disabled).toBe(false);
  } finally {
    await act(async () => { tree?.unmount(); });
    mockRequest.mockReset();
  }
});
