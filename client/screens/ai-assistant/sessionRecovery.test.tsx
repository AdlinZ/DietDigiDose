jest.mock("@react-navigation/native", () => ({ useIsFocused: () => mockFocused }));
import React from "react";
import { Text, TouchableOpacity } from "react-native";
import renderer, { act } from "react-test-renderer";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { AgentResponse, ChatSession, Message } from "./types";

jest.setTimeout(15_000);

const mockStorage = new Map<string, string>();
const mockChat = jest.fn();
const mockRun = jest.fn();
const mockResume = jest.fn();
const mockDelete = jest.fn();
const mockWait = jest.fn();
const mockSpeak = jest.fn();
const mockStop = jest.fn();
const mockFetch = jest.fn();
const mockHealthProfile = jest.fn();
const mockImageLibrary = jest.fn();
const mockRecorder = {
  isRecording: false, isTranscribing: false,
  startRecording: jest.fn(), stopRecording: jest.fn(),
};
let mockFocused = true;
const mockScanReceipt = jest.fn();
const mockVisionFood = jest.fn();
let mockOwner = { userId: 1, generation: 1, active: true };
let mockCheck: (userId: number, generation: number) => boolean;
let mockVoice: { onSpeechFinal: (text: string) => void; onDiscard: () => void };
let mockUuid = 0;
const mockRouter = { push: jest.fn(), replace: jest.fn(), back: jest.fn(), setParams: jest.fn(), canGoBack: () => true };
const mockParams: { prompt?: string } = {};

jest.mock("@react-native-async-storage/async-storage", () => ({ __esModule: true, default: {
  getItem: jest.fn(async (key: string) => mockStorage.get(key) ?? null),
  setItem: jest.fn(async (key: string, value: string) => { mockStorage.set(key, value); }),
} }));
jest.mock("@/services/api", () => ({
  aiApi: { visionFood: (...args: unknown[]) => mockVisionFood(...args), scanReceipt: (...args: unknown[]) => mockScanReceipt(...args), resumeAgentRun: (...args: unknown[]) => mockResume(...args), chat: (...args: unknown[]) => mockChat(...args), agentRun: (...args: unknown[]) => mockRun(...args), deleteConversation: (...args: unknown[]) => mockDelete(...args) },
  healthApi: { profile: () => mockHealthProfile() }, waitForAgentRun: (...args: unknown[]) => mockWait(...args), ApiError: class extends Error {},
}));
jest.mock("@/contexts/ThemeContext", () => ({ useThemePreference: () => ({ resolvedTheme: "light" }) }));
jest.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: mockOwner.active ? { id: mockOwner.userId } : null, sessionGeneration: mockOwner.generation, isSessionCurrent: mockCheck }),
  useAuthFetch: () => mockFetch,
}));
jest.mock("@/components/Screen", () => ({ Screen: ({ children }: { children: React.ReactNode }) => children }));
jest.mock("@/components/ThemedFontAwesome6", () => "Icon");
jest.mock("expo-blur", () => ({ BlurView: "BlurView" }));
jest.mock("expo-image-picker", () => ({
  MediaTypeOptions: { Images: "Images" },
  launchImageLibraryAsync: () => mockImageLibrary(),
}));
jest.mock("expo-file-system", () => ({ Paths: { cache: { size: 0 } } }));
jest.mock("expo-crypto", () => ({ randomUUID: () => `id-${++mockUuid}` }));
jest.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
jest.mock("@/hooks/useSafeRouter", () => ({ useSafeRouter: () => mockRouter, useSafeSearchParams: () => mockParams }));
jest.mock("@/hooks/useVoiceRecorder", () => ({ useVoiceRecorder: (options: typeof mockVoice) => { mockVoice = options; return mockRecorder; } }));
jest.mock("@/hooks/useTTS", () => ({ useTTS: () => ({ speak: mockSpeak, stop: mockStop, isSpeaking: false, error: "" }) }));
jest.mock("./AssistantMessageItem", () => ({ AssistantMessageItem: (props: unknown) => require("react").createElement("AssistantMessage", props) }));
jest.mock("./AssistantDrawers", () => ({ HistoryDrawer: (props: unknown) => require("react").createElement("History", props), ShoppingListDrawer: () => null }));

import AIAssistantScreen from "./index";
import { getChatSessionStore } from "./chatSessionStore";

const key = (id = 1) => `@shiyu_ai_chat_sessions:user:${id}`;
const message = (id: string): Message => ({ id, sender: "ai", text: `对话${id}`, time: "刚刚" });
const session = (id: string): ChatSession => ({ id, title: id, updatedAt: "12:00", messages: [message(id)] });
const response = (sessionId = "A"): AgentResponse & { events: [] } => ({
  mode: "agent", run: { id: `run-${sessionId}`, sessionId, modality: "text", source: "assistant", status: "queued", artifacts: [], createdAt: "2026-09-20T00:00:00Z", updatedAt: "2026-09-20T00:00:00Z" }, events: [],
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
function history(tree: renderer.ReactTestRenderer) { return tree.root.findByType("History" as never); }
function visibleMessages(tree: renderer.ReactTestRenderer): Message[] { return tree.root.findAllByType("AssistantMessage" as never).map(item => item.props.message); }
function select(tree: renderer.ReactTestRenderer, id: string) {
  const drawer = history(tree);
  drawer.props.onSelect(drawer.props.sessions.find((item: ChatSession) => item.id === id));
}
async function send(tree: renderer.ReactTestRenderer, text = "创建A的任务") {
  await act(async () => { void tree.root.findAllByType("AssistantMessage" as never)[0].props.handleSendMessage(text); });
}
async function flush() {
  await act(async () => { await getChatSessionStore(mockOwner.userId, mockOwner.generation, mockCheck).flush(); });
}
let tree: renderer.ReactTestRenderer;
async function mount() { await act(async () => { tree = renderer.create(<AIAssistantScreen />); }); return tree; }

beforeEach(() => {
  jest.clearAllMocks();
  mockFocused = true;
  mockRecorder.isRecording = false;
  mockRecorder.isTranscribing = false;
  mockHealthProfile.mockReset().mockResolvedValue(null);
  mockScanReceipt.mockReset();
  mockVisionFood.mockReset();
  mockImageLibrary.mockReset();
  jest.useFakeTimers();
  mockStorage.clear(); mockUuid = 0;
  mockOwner = { userId: 1, generation: 1, active: true };
  mockCheck = (id, generation) => mockOwner.active && mockOwner.userId === id && mockOwner.generation === generation;
  mockStorage.set(key(), JSON.stringify([session("A"), session("B")]));
  mockStorage.set("@ai_data_consent_v1:user:1", "accepted");
  mockResume.mockReset();
  mockDelete.mockReset().mockResolvedValue({});
  mockRun.mockReset().mockImplementation((_fetch, id) => Promise.resolve({ ...response(id.slice(4)), run: { ...response(id.slice(4)).run, status: "completed", reply: `完成${id}`, updatedAt: "2026-09-20T00:00:01Z" } }));
  (AsyncStorage.setItem as jest.Mock).mockImplementation(async (storageKey: string, value: string) => { mockStorage.set(storageKey, value); });
});
afterEach(() => { act(() => tree?.unmount()); jest.useRealTimers(); });

test.each([false, true])("late creation returns to A without replacing B (return before response: %s)", async returnBeforeResponse => {
  const pending = deferred<AgentResponse>(); mockChat.mockReturnValue(pending.promise);
  await mount(); await send(tree);
  await act(async () => { select(tree, "B"); });
  if (returnBeforeResponse) await act(async () => { select(tree, "A"); });
  await act(async () => { pending.resolve(response()); });
  if (!returnBeforeResponse) {
    expect(visibleMessages(tree).map(item => item.text)).toEqual(["对话B"]);
    expect(mockRun).not.toHaveBeenCalled();
    await act(async () => { select(tree, "A"); });
  }
  expect(visibleMessages(tree).some(item => item.agentRun?.run.id === "run-A")).toBe(true);
  expect(mockRun).toHaveBeenCalledWith(mockFetch, "run-A", 0);
  expect(mockChat).toHaveBeenCalledTimes(1);
  await flush();
  const saved: ChatSession[] = JSON.parse(mockStorage.get(key())!);
  expect(saved.find(item => item.id === "A")!.messages.some(item => item.agentRun?.run.id === "run-A")).toBe(true);
  expect(saved.find(item => item.id === "B")!.messages).toEqual([message("B")]);
});

test.each([false, true])("late creation survives unmount (remount before response: %s)", async remountBeforeResponse => {
  const pending = deferred<AgentResponse>(); mockChat.mockReturnValue(pending.promise);
  await mount(); await send(tree);
  act(() => tree.unmount());
  if (remountBeforeResponse) await mount();
  await act(async () => { pending.resolve(response()); });
  await flush();
  expect(JSON.parse(mockStorage.get(key())!)[0].messages.some((item: Message) => item.agentRun?.run.id === "run-A")).toBe(true);
  if (!remountBeforeResponse) await mount();
  expect(visibleMessages(tree).some(item => item.agentRun?.run.id === "run-A")).toBe(true);
  expect(mockRun).toHaveBeenCalledWith(mockFetch, "run-A", 0);
  expect(mockChat).toHaveBeenCalledTimes(1);
});

test.each(["account", "generation", "logout"])("late creation is ignored after %s changes while unmounted", async change => {
  const pending = deferred<AgentResponse>(); mockChat.mockReturnValue(pending.promise);
  await mount(); await send(tree); await flush();
  act(() => tree.unmount());
  const before = mockStorage.get(key());
  if (change === "account") mockOwner.userId = 2;
  else if (change === "generation") mockOwner.generation += 1;
  else mockOwner.active = false;
  await act(async () => { pending.resolve(response()); });
  expect(mockStorage.get(key())).toBe(before);
  expect(mockRun).not.toHaveBeenCalled();
});

test("deleting A while its creation is pending never revives the conversation", async () => {
  const pending = deferred<AgentResponse>(); mockChat.mockReturnValue(pending.promise);
  await mount(); await send(tree);
  await act(async () => { select(tree, "B"); });
  await act(async () => { await history(tree).props.onDelete("A"); });
  await act(async () => { pending.resolve(response()); });
  await flush();
  expect(history(tree).props.sessions.map((item: ChatSession) => item.id)).toEqual(["B"]);
  expect(JSON.parse(mockStorage.get(key())!).map((item: ChatSession) => item.id)).toEqual(["B"]);
  expect(mockRun).not.toHaveBeenCalled();
});

test("concurrent A/B creation responses and a delayed storage write preserve both tasks", async () => {
  const first = deferred<AgentResponse>(); const second = deferred<AgentResponse>();
  mockChat.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  await mount();
  const disk = deferred<void>();
  (AsyncStorage.setItem as jest.Mock).mockImplementationOnce(async (storageKey: string, value: string) => { await disk.promise; mockStorage.set(storageKey, value); });
  await send(tree);
  await act(async () => { select(tree, "B"); });
  await send(tree, "创建B的任务");
  await act(async () => { second.resolve(response("B")); first.resolve(response("A")); });
  await act(async () => { disk.resolve(); });
  await flush();
  const saved: ChatSession[] = JSON.parse(mockStorage.get(key())!);
  for (const id of ["A", "B"]) expect(saved.find(item => item.id === id)!.messages.some(item => item.agentRun?.run.id === `run-${id}`)).toBe(true);
  expect(visibleMessages(tree).some(item => item.agentRun?.run.id === "run-A")).toBe(false);
  expect(mockChat).toHaveBeenCalledTimes(2);
});

test("a background voice creation is restored without starting foreground TTS", async () => {
  const pending = deferred<AgentResponse>(); mockChat.mockReturnValue(pending.promise);
  await mount();
  await act(async () => { mockVoice.onSpeechFinal("给我一个菜谱"); });
  await act(async () => { select(tree, "B"); });
  await act(async () => { pending.resolve(response()); });
  expect(mockWait).not.toHaveBeenCalled();
  expect(mockSpeak).not.toHaveBeenCalled();
  await act(async () => { select(tree, "A"); });
  expect(visibleMessages(tree).some(item => item.agentRun?.run.id === "run-A")).toBe(true);
  expect(mockSpeak).not.toHaveBeenCalled();
});

test.each([
  ["text", "background"], ["text", "returned"], ["text", "unmounted"],
  ["voice", "background"], ["voice", "returned"], ["voice", "unmounted"],
])("late %s creation failure is saved to its origin while %s", async (modality, navigation) => {
  const pending = deferred<AgentResponse>(); mockChat.mockReturnValue(pending.promise);
  await mount();
  if (modality === "voice") await act(async () => { mockVoice.onSpeechFinal("创建A的任务"); });
  else await send(tree);
  if (navigation === "unmounted") act(() => tree.unmount());
  else {
    await act(async () => { select(tree, "B"); });
    if (navigation === "returned") await act(async () => { select(tree, "A"); });
  }

  const errorText = "这次没能回复。你的消息还在，可以稍后再发一次。";
  await act(async () => { pending.reject(new Error("upstream internal error")); });
  await flush();
  const saved: ChatSession[] = JSON.parse(mockStorage.get(key())!);
  const failed = saved.find(item => item.id === "A")!.messages.at(-1);
  expect(failed).toMatchObject({ sender: "ai", text: errorText, status: "failed" });
  expect(failed?.agentRun).toBeUndefined();
  expect(saved.find(item => item.id === "B")!.messages).toEqual([message("B")]);
  if (navigation === "background") {
    expect(visibleMessages(tree).map(item => item.text)).toEqual(["对话B"]);
    await act(async () => { select(tree, "A"); });
  } else if (navigation === "unmounted") await mount();
  expect(visibleMessages(tree).at(-1)).toMatchObject({ text: errorText, status: "failed" });
  expect(mockChat).toHaveBeenCalledTimes(1);
  expect(mockRun).not.toHaveBeenCalled();
  expect(mockWait).not.toHaveBeenCalled();
  expect(mockSpeak).not.toHaveBeenCalled();
});

test.each(["conversation", "account", "generation", "logout"])("clears completed voice replay and stops output on %s change", async change => {
  mockChat.mockResolvedValue(response());
  mockWait.mockResolvedValue({ ...response().run, status: "completed", reply: "旧会话私有回答" });
  await mount();
  await act(async () => { mockVoice.onSpeechFinal("给我一个菜谱"); });
  expect(mockSpeak).toHaveBeenCalledWith("旧会话私有回答");
  expect(tree.root.findAll(node => node.props.children === "重播回答").length).toBeGreaterThan(0);
  mockStop.mockClear();
  if (change === "conversation") await act(async () => { select(tree, "B"); });
  else {
    if (change === "account") mockOwner.userId = 2;
    if (change === "generation") mockOwner.generation += 1;
    if (change === "logout") mockOwner.active = false;
    await act(async () => { tree.update(<AIAssistantScreen />); });
  }
  expect(mockStop).toHaveBeenCalled();
  expect(tree.root.findAll(node => node.props.children === "重播回答")).toHaveLength(0);
});

test("a voice result completed after a conversation switch cannot restore replay", async () => {
  const pending = deferred<AgentResponse["run"]>();
  mockChat.mockResolvedValue(response()); mockWait.mockReturnValue(pending.promise);
  await mount(); await act(async () => { mockVoice.onSpeechFinal("给我一个菜谱"); });
  await act(async () => { select(tree, "B"); });
  await act(async () => { pending.resolve({ ...response().run, status: "completed", reply: "迟到的旧回答" }); });
  expect(mockSpeak).not.toHaveBeenCalled();
  expect(tree.root.findAll(node => node.props.children === "重播回答")).toHaveLength(0);
});


test.each(["conversation", "account", "logout"])("ignores retained ASR callbacks after %s change", async change => {
  await mount();
  const oldVoice = mockVoice;
  if (change === "conversation") await act(async () => { select(tree, "B"); });
  else {
    if (change === "account") mockOwner.userId = 2;
    else mockOwner.active = false;
    await act(async () => { tree.update(<AIAssistantScreen />); });
  }
  await act(async () => { oldVoice.onSpeechFinal("来自旧账号录音的识别结果"); });
  expect(mockChat).not.toHaveBeenCalled();
  expect(mockWait).not.toHaveBeenCalled();
  expect(mockSpeak).not.toHaveBeenCalled();
  expect(tree.root.findAll(node => node.props.children === "重播回答")).toHaveLength(0);
});


test("foreground cancellation suppresses late voice TTS without losing the submitted task", async () => {
  const pending = deferred<AgentResponse>(); mockChat.mockReturnValue(pending.promise);
  await mount();
  await act(async () => { mockVoice.onSpeechFinal("给我一个菜谱"); });
  act(() => { mockVoice.onDiscard(); });
  await act(async () => { pending.resolve(response()); });
  expect(mockWait).not.toHaveBeenCalled();
  expect(mockSpeak).not.toHaveBeenCalled();
  expect(visibleMessages(tree).some(item => item.agentRun?.run.id === "run-A")).toBe(true);
});

test("a kitchen question remains an editable draft even with a prompt in the tab URL", async () => {
  mockParams.prompt = "不应自动发送";
  try {
    await act(async () => { tree = renderer.create(<AIAssistantScreen draft="今晚还能做什么？" />); });
    expect(tree.root.findByProps({ value: "今晚还能做什么？", multiline: true })).toBeTruthy();
    expect(mockChat).not.toHaveBeenCalled();
  } finally {
    delete mockParams.prompt;
  }
});

test("history is available only through More and opens the history drawer", async () => {
  await mount();
  const control = { accessibilityLabel: "历史对话" };
  expect(tree.root.findAllByProps(control)).toHaveLength(0);
  act(() => tree.root.findByProps({ accessibilityLabel: "更多操作" }).props.onPress());
  act(() => tree.root.findByProps(control).props.onPress());
  expect(tree.root.findAllByProps(control)).toHaveLength(0);
  expect(history(tree).props.visible).toBe(true);
});

test("dietary restrictions appear only in More and refresh after editing the profile", async () => {
  mockStorage.delete(key());
  mockHealthProfile.mockResolvedValueOnce({
    allergies: [
      { name: "乳糖", type: "intolerance", severity: "moderate" },
      { name: "坚果", type: "allergy", severity: "severe" },
    ],
    dietary_restrictions: ["无坚果", "低乳糖"],
  });
  await mount();
  const control = { accessibilityLabel: "查看当前安全与饮食限制" };
  const openMenu = () => act(() => tree.root.findByProps({ accessibilityLabel: "更多操作" }).props.onPress());
  const notice = () => tree.root.findByProps(control);
  const labels = () => notice().findAllByType(Text).map(node => node.props.children).flat().join("");
  expect(tree.root.findAllByProps(control)).toHaveLength(0);
  openMenu();
  expect(labels()).toBe("饮食限制+2坚果过敏重度乳糖不耐受中度");
  expect(notice().props.accessibilityValue.text).toContain("无坚果、低乳糖");
  act(() => notice().props.onPress());
  expect(mockRouter.push).toHaveBeenCalledWith("/health-profile");
  expect(tree.root.findAllByProps(control)).toHaveLength(0);
  const focus = async (focused: boolean) => {
    mockFocused = focused;
    await act(async () => { tree.update(<AIAssistantScreen />); });
  };
  await focus(false);
  mockHealthProfile.mockResolvedValueOnce({ dietary_restrictions: ["低盐"], medications: "用药详情" });
  await focus(true);
  openMenu();
  expect(labels()).toBe("饮食限制低盐已记录用药信息");
  await focus(false);
  await focus(true);
  expect(tree.root.findAllByProps(control)).toHaveLength(0);
});

test("a welcome suggestion fills the composer without sending a message", async () => {
  mockStorage.delete(key());
  await mount();
  const suggestion = tree.root.findByProps({ accessibilityLabel: "家里的食材能做什么？" });
  act(() => suggestion.props.onPress());
  expect(tree.root.findByProps({ accessibilityLabel: "问食语" }).props.value).toContain("保鲜库");
  expect(mockChat).not.toHaveBeenCalled();
});

test("the composer always shows send and keeps photo recognition and voice inside tools", async () => {
  mockStorage.delete(key());
  await act(async () => { tree = renderer.create(<AIAssistantScreen draft="" />); });
  const control = (accessibilityLabel: string) => tree.root.findByProps({ accessibilityLabel });
  const suggestion = "今天吃得怎么样？";
  expect(control("发送").props.disabled).toBe(true);
  expect(tree.root.findAllByProps({ accessibilityLabel: "从相册识别食物" })).toHaveLength(0);
  expect(tree.root.findAllByProps({ accessibilityLabel: "语音输入" })).toHaveLength(0);
  act(() => control("问食语").props.onChangeText("   "));
  expect(control("发送").props.disabled).toBe(true);
  act(() => control(suggestion).props.onPress());
  const draft = control("问食语").props.value;
  expect(draft).toContain("饮食记录");
  expect(control("发送").props.disabled).toBe(false);
  act(() => control("打开工具").props.onPress());
  expect(control("语音输入")).toBeTruthy();
  expect(tree.root.findAllByProps({ accessibilityLabel: suggestion })).toHaveLength(0);
  mockImageLibrary.mockResolvedValueOnce({ canceled: true });
  await act(async () => { control("从相册识别食物").props.onPress(); });
  expect(mockImageLibrary).toHaveBeenCalledTimes(1);
  expect(control("打开工具").props.accessibilityState.expanded).toBe(false);
  act(() => control("打开工具").props.onPress());
  act(() => control("问食语").props.onFocus());
  expect(control("打开工具").props.accessibilityState.expanded).toBe(false);
  expect(control("问食语").props.value).toBe(draft);
  expect(mockChat).not.toHaveBeenCalled();
});

test("an image attachment enables send without submitting an empty message", async () => {
  await mount();
  const control = (accessibilityLabel: string) => tree.root.findByProps({ accessibilityLabel });
  act(() => control("打开工具").props.onPress());
  const attachment = tree.root.findAllByType(TouchableOpacity).find(button =>
    button.findAllByType(Text).some(text => text.props.children === "图片附件")
  );
  mockImageLibrary.mockResolvedValueOnce({ assets: [{ uri: "file:///meal.jpg", base64: "YWJj" }] });
  await act(async () => { attachment!.props.onPress(); });
  expect(control("问食语").props.value).toBe("");
  expect(control("发送").props.disabled).toBe(false);
  expect(mockChat).not.toHaveBeenCalled();
});

test("voice tools close on start and expose stop while preserving the draft", async () => {
  await mount();
  const control = (accessibilityLabel: string) => tree.root.findByProps({ accessibilityLabel });
  act(() => control("问食语").props.onChangeText("稍后再问"));
  act(() => control("打开工具").props.onPress());
  mockRecorder.isRecording = true;
  act(() => control("语音输入").props.onPress());
  expect(mockRecorder.startRecording).toHaveBeenCalledTimes(1);
  expect(control("打开工具").props.accessibilityState.expanded).toBe(false);
  expect(control("发送").props.disabled).toBe(true);
  act(() => control("停止录音").props.onPress());
  expect(mockRecorder.stopRecording).toHaveBeenCalledTimes(1);
  mockRecorder.isRecording = false;
  mockRecorder.isTranscribing = true;
  act(() => tree.update(<AIAssistantScreen />));
  expect(control("发送").props.disabled).toBe(true);
  mockRecorder.isTranscribing = false;
  act(() => tree.update(<AIAssistantScreen />));
  expect(control("问食语").props.value).toBe("稍后再问");
  expect(control("发送").props.disabled).toBe(false);
});

test("issue 227: the composer resumes the waiting task and a new chat starts without its history", async () => {
  const waiting = { ...response("A").run, status: "awaiting_input" as const, pendingInput: { question: "为几个人？" } };
  const completed = { ...response("A").run, status: "completed" as const, reply: "按两个人安排。", updatedAt: "2026-09-20T00:00:01Z" };
  mockChat.mockReset().mockResolvedValueOnce({ mode: "agent", run: waiting }).mockResolvedValueOnce({ reply: "新会话。" });
  mockRun.mockResolvedValue({ run: waiting, events: [] });
  mockResume.mockImplementationOnce(async () => {
    mockRun.mockResolvedValue({ run: completed, events: [] });
    return { mode: "agent", run: completed, events: [] };
  });
  await mount();
  await send(tree, "帮我排两顿饭，第二顿别放辣");
  expect(visibleMessages(tree).some(message => message.agentRun?.run.status === "awaiting_input")).toBe(true);
  await send(tree, "两个人");
  expect(mockResume).toHaveBeenCalledTimes(1);
  expect(mockResume).toHaveBeenCalledWith(mockFetch, "run-A", { input: "两个人" });
  expect(mockChat).toHaveBeenCalledTimes(1);
  expect(visibleMessages(tree).filter(message => message.agentRun?.run.id === "run-A")).toHaveLength(1);
  expect(visibleMessages(tree).some(message => message.text.includes("按两个人安排"))).toBe(true);

  await act(async () => { tree.root.findByProps({ accessibilityLabel: "新建对话" }).props.onPress(); });
  const field = tree.root.findByProps({ accessibilityLabel: "问食语" });
  act(() => field.props.onChangeText("给我推荐早餐"));
  await act(async () => { tree.root.findByProps({ accessibilityLabel: "发送" }).props.onPress(); });
  expect(mockChat).toHaveBeenCalledTimes(2);
  const fresh = mockChat.mock.calls[1][1];
  expect(fresh.sessionId).not.toBe("A");
  expect(fresh.messages).toEqual([{ role: "user", content: "给我推荐早餐" }]);
  expect(mockResume).toHaveBeenCalledTimes(1);
});

test("issue 228: reopening after a disconnected poll reads the original task without resending it", async () => {
  const original = response("A");
  const done = { ...original.run, status: "completed" as const, reply: "饮水已记录。", updatedAt: "2026-09-20T00:00:01Z" };
  mockChat.mockReset().mockResolvedValueOnce(original);
  mockRun.mockRejectedValue(new Error("Network disconnected"));
  await mount();
  await send(tree, "帮我记一杯水");
  const task = () => visibleMessages(tree).find(message => message.agentRun?.run.id === "run-A");
  expect(task()?.agentRun?.connectionError).toBe(true);
  expect(task()?.agentRun?.run.status).toBe("queued");
  await flush();
  act(() => tree.unmount());
  mockRun.mockResolvedValue({ run: done, events: [] });
  await mount();
  expect(task()?.agentRun?.connectionError).toBe(false);
  expect(task()?.text).toBe("饮水已记录。");
  expect(visibleMessages(tree).filter(message => message.agentRun?.run.id === "run-A")).toHaveLength(1);
  expect(mockRun).toHaveBeenLastCalledWith(mockFetch, "run-A", 0);
  expect(mockChat).toHaveBeenCalledTimes(1);
});
test.each([
  { items: [], expected: "没有识别到可入库的食材" },
  { items: [{ foodName: "番茄", quantity: "2 个" }, { foodName: "" }], expected: "番茄：2 个" },
])("receipt shortcut shows progress until it receives a real result: $expected", async ({ items, expected }) => {
  const pending = deferred<AgentResponse & { events: [] }>();
  const queued = { ...response(), run: { ...response().run, modality: "receipt", source: "scan-receipt" } };
  mockScanReceipt.mockResolvedValueOnce({ ...queued, items: [] });
  mockRun.mockReturnValue(pending.promise);

  await mount();
  act(() => tree.root.findByProps({ accessibilityLabel: "打开工具" }).props.onPress());
  const scan = tree.root.findAllByType(TouchableOpacity).find(button =>
    button.findAllByType(Text).some(text => text.props.children === "扫码入库")
  );
  mockImageLibrary.mockResolvedValueOnce({ assets: [{ uri: "file:///receipt.jpg", base64: "YWJj" }] });
  await act(async () => { scan!.props.onPress(); });
  const text = () => visibleMessages(tree).map(item => item.text).join("\n");
  expect(mockScanReceipt).toHaveBeenCalledTimes(1);
  expect(text()).toContain("正在识别小票");
  expect(text()).not.toMatch(/牛油果|鸡胸肉|没有识别到/);

  await act(async () => {
    pending.resolve({ ...queued, run: { ...queued.run, status: "completed",
      updatedAt: "2026-09-20T00:00:01Z", artifacts: [{ type: "vision", data: { items } }] } });
  });
  expect(text()).toContain(expected);
  expect(text()).not.toMatch(/牛油果|鸡胸肉|一键录入/);
  if (items.length) expect(text()).toContain("未入库");
});


test("receipt shortcut recovers the same pending review after a transient read failure", async () => {
  const queued = { ...response(), run: { ...response().run, modality: "receipt", source: "scan-receipt" } };
  const completed = { ...queued, run: { ...queued.run, status: "completed" as const,
    updatedAt: "2026-09-20T00:00:01Z", artifacts: [{ type: "vision", data: { items: [{ foodName: "番茄", quantity: "2 个" }] } }] } };
  mockScanReceipt.mockResolvedValueOnce({ ...queued, items: [] });
  mockRun.mockReset().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(completed);

  await mount();
  act(() => tree.root.findByProps({ accessibilityLabel: "打开工具" }).props.onPress());
  const scan = tree.root.findAllByType(TouchableOpacity).find(button =>
    button.findAllByType(Text).some(text => text.props.children === "扫码入库")
  );
  mockImageLibrary.mockResolvedValueOnce({ assets: [{ uri: "file:///receipt.jpg", base64: "YWJj" }] });
  await act(async () => { scan!.props.onPress(); });
  const runMessages = () => visibleMessages(tree).filter(item => item.agentRun?.run.id === "run-A");
  const [pending] = runMessages();
  expect(pending.agentRun).toMatchObject({ connectionError: true, run: { status: "queued" } });
  expect(pending.text).toContain("正在识别小票");
  expect(mockRun).toHaveBeenCalledTimes(1);

  await act(async () => { jest.advanceTimersByTime(1500); });
  expect(runMessages()).toHaveLength(1);
  const [review] = runMessages();
  expect(review.id).toBe(pending.id);
  expect(review.text).toContain("番茄：2 个");
  expect(review.text).toContain("未入库");
  expect(review.agentRun?.connectionError).not.toBe(true);
  expect(mockRun).toHaveBeenNthCalledWith(1, mockFetch, "run-A", 0);
  expect(mockRun).toHaveBeenNthCalledWith(2, mockFetch, "run-A", 0);
  expect(mockScanReceipt).toHaveBeenCalledTimes(1);
  expect(mockChat).not.toHaveBeenCalled();
  expect(mockFetch).not.toHaveBeenCalled();
});


test.each([
  { data: undefined, expected: "没能可靠识别" },
  { data: { foodName: null, confidence: 0.2 }, expected: "没能可靠识别" },
  { data: { foodName: "疑似料理", confidence: 0.3, calories: 500 }, expected: "没能可靠识别" },
  { data: { foodName: "清茶", confidence: 0.95, estimatedWeightGrams: null, calories: 0 }, expected: "热量：0 kcal" },
])("meal photo waits for the saved result and reports $expected", async ({ data, expected }) => {
  const pending = deferred<AgentResponse & { events: [] }>();
  const queued = { ...response(), run: { ...response().run, modality: "image", source: "vision-food" } };
  mockVisionFood.mockResolvedValueOnce(queued);
  mockRun.mockReturnValue(pending.promise);
  await mount();
  act(() => tree.root.findByProps({ accessibilityLabel: "打开工具" }).props.onPress());
  const picker = tree.root.findByProps({ accessibilityLabel: "从相册识别食物" });
  mockImageLibrary.mockResolvedValueOnce({ assets: [{ uri: "file:///meal.jpg", base64: "YWJj" }] });
  await act(async () => { picker.props.onPress(); });
  const current = () => visibleMessages(tree).find(item => item.agentRun?.run.id === "run-A");
  const pendingMessage = current();
  expect(pendingMessage?.text).toBe("正在识别餐食照片…");
  expect(mockVisionFood).toHaveBeenCalledTimes(1);
  expect(mockRun).toHaveBeenCalledWith(mockFetch, "run-A", 0);
  await act(async () => {
    pending.resolve({ ...queued, reply: "符合您的今日膳食营养配比", run: { ...queued.run, status: "completed",
      updatedAt: "2026-09-20T00:00:01Z", artifacts: data ? [{ type: "vision", data }] : [] } });
  });
  expect(current()?.id).toBe(pendingMessage?.id);
  expect(current()?.text).toContain(expected);
  expect(current()?.text).not.toMatch(/健康料理|100g|蛋白质：0g|碳水：0g|脂肪：0g|膳食营养配比|疑似料理|500 kcal/);
  if (!data?.foodName || data.confidence < 0.65) expect(current()?.text).not.toContain("0 kcal");
  else expect(current()?.text).toContain("待核对，未记餐");
  expect(mockFetch).not.toHaveBeenCalled();

});
