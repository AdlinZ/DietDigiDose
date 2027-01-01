let mockFocused = true;
jest.mock("@react-navigation/native", () => ({ useIsFocused: () => mockFocused }));
import React from "react";
import renderer, { act } from "react-test-renderer";
import { Alert, Modal, Platform, ScrollView, Text, TextInput, TouchableOpacity } from "react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { ApiError, type Recipe } from "@/services/api";

const mockRouter = { back: jest.fn(), push: jest.fn(), replace: jest.fn(), setParams: jest.fn() };
let mockParams: { recipeId?: string; fromQueue?: boolean; queueItemId?: string; queueVersion?: number; recommendationStart?: { requestId: string; scoringVersion: string; key: string } } = { recipeId: "10" };
let mockUser: { id: number; username: string } | null = { id: 1, username: "测试大厨" };

let mockSessionGeneration = 1;

const mockRecipeDetail = jest.fn();
const mockQueueList = jest.fn();
const mockPreview = jest.fn();
const mockInventory = jest.fn();
const mockCompleteCooking = jest.fn();
const mockRecommendationEvent = jest.fn();
const mockVoiceCommand = jest.fn();
const mockWaitForAgentRun = jest.fn();
const mockVoiceRecorder = jest.fn();
const mockToggleSingle = jest.fn();
const mockDiscardSingle = jest.fn();
const mockVoiceApi = { create: jest.fn(), heartbeat: jest.fn(), close: jest.fn() };
const mockPermission = jest.fn();
const mockAudio = { startRecording: jest.fn(), stopRecording: jest.fn(), pauseRecording: jest.fn(), resumeRecording: jest.fn() };

jest.mock("@siteed/audio-studio", () => ({ useAudioRecorder: () => mockAudio }));
jest.mock("expo-av", () => ({ Audio: { requestPermissionsAsync: () => mockPermission() } }));
jest.mock("expo-network", () => ({
  addNetworkStateListener: () => ({ remove: jest.fn() }),
  getNetworkStateAsync: async () => ({ isConnected: true }),
}));

jest.mock("@/services/api", () => ({
  recommendationsApi: { event: (...args: unknown[]) => mockRecommendationEvent(...args) },
  dietApi: { completeCooking: (...args: unknown[]) => mockCompleteCooking(...args) },
  recipesApi: { detail: (id: number) => mockRecipeDetail(id) },
  cookingQueueApi: { list: () => mockQueueList() },
  aiApi: { voiceCommand: (...args: unknown[]) => mockVoiceCommand(...args) },
  inventoryApi: { list: () => mockInventory(), consumptionPreview: (...args: unknown[]) => mockPreview(...args) },
  waitForAgentRun: (...args: unknown[]) => mockWaitForAgentRun(...args),
  ApiError: class extends Error {},
  ApiTransportError: class extends Error {},
  get realtimeVoiceApi() { return mockVoiceApi; },
}));

jest.mock("@/services/api/client", () => ({
  requestJson: async () => ({ requirements: [] }),
}));

const mockAuthFetch = jest.fn();

jest.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: mockUser, sessionGeneration: mockSessionGeneration, isAuthenticated: Boolean(mockUser) }),
  useAuthFetch: () => mockAuthFetch,
}));

jest.mock("@/hooks/useSafeRouter", () => ({
  useSafeRouter: () => mockRouter,
  useSafeSearchParams: () => mockParams,
}));

jest.mock("@/components/Screen", () => ({
  Screen: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock("@/components/ThemedFontAwesome6", () => "FontAwesome6");

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 20, bottom: 20, left: 0, right: 0 }),
}));

jest.mock("expo-crypto", () => ({
  randomUUID: () => "uuid-1234",
}));

jest.mock("expo-haptics", () => ({
  impactAsync: jest.fn(),
  notificationAsync: jest.fn(),
  ImpactFeedbackStyle: { Medium: "medium" },
  NotificationFeedbackType: { Success: "success" },
}));

jest.mock("@/hooks/useVoiceRecorder", () => ({
  useVoiceRecorder: (options: unknown) => {
    mockVoiceRecorder(options);
    return { isRecording: false, startRecording: jest.fn(), stopRecording: jest.fn(), toggleRecording: mockToggleSingle, discardRecording: mockDiscardSingle };
  },
}));

const mockRealtimeVoice = jest.fn();
jest.mock("@/hooks/useRealtimeCookingVoice", () => ({
  useRealtimeCookingVoice: (...args: unknown[]) => mockRealtimeVoice(...args),
}));

const mockSetTimerSeconds = jest.fn();
const mockSetTimerMode = jest.fn();
const mockConfigureTimer = jest.fn();
const mockSetIsTimerRunning = jest.fn();
const mockFinishTimer = jest.fn();
let mockUseRealTimer = false;

jest.mock("@/hooks/useCookingTimer", () => ({
  useCookingTimer: (...args: unknown[]) => mockUseRealTimer
    ? jest.requireActual("@/hooks/useCookingTimer").useCookingTimer(...args)
    : ({
    ready: true,
    notice: "切换步骤保留当前计时",
    timerSeconds: 180,
    timerMode: "countdown",
    isTimerRunning: false,
    setTimerSeconds: mockSetTimerSeconds,
    setTimerMode: mockSetTimerMode,
    configureTimer: mockConfigureTimer,
    setIsTimerRunning: mockSetIsTimerRunning,
    finish: mockFinishTimer,
  }),
}));

jest.mock("@/services/voicePackManager", () => ({
  prewarmVoicePack: jest.fn().mockResolvedValue(undefined),
  prefetchVoiceText: jest.fn().mockResolvedValue(undefined),
  speakWithVoiceFallback: jest.fn().mockResolvedValue("system"),
  stopVoiceOutput: jest.fn().mockResolvedValue(undefined),
  enqueueVoiceOutput: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("@react-native-async-storage/async-storage", () => ({
  getItem: jest.fn().mockResolvedValue(null),
  setItem: jest.fn().mockResolvedValue(undefined),
  removeItem: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("expo-notifications", () => ({
  setNotificationChannelAsync: jest.fn().mockResolvedValue(undefined),
  getPermissionsAsync: jest.fn().mockResolvedValue({ status: "granted" }),
  requestPermissionsAsync: jest.fn().mockResolvedValue({ status: "granted" }),
  scheduleNotificationAsync: jest.fn().mockResolvedValue("notif-1"),
  cancelScheduledNotificationAsync: jest.fn().mockResolvedValue(undefined),
  AndroidImportance: { HIGH: 4 },
  SchedulableTriggerInputTypes: { DATE: "date" },
}));

import CookingModeScreen from "./index";
import { speakWithVoiceFallback, stopVoiceOutput } from "@/services/voicePackManager";

const sampleRecipe: Recipe = {
  id: 10,
  title: "经典番茄炒蛋",
  description: "快手家常菜",
  category: "家常菜",
  cooking_time: 15,
  servings: 2,
  ingredients: [
    { name: "鸡蛋", amount: "2个" },
    { name: "番茄", amount: "1个" },
  ],
  steps: [
    "鸡蛋打散备用，番茄切小块。",
    "热锅倒油，先将鸡蛋炒至凝固盛出。",
    "下入番茄翻炒出沙，再倒回鸡蛋翻炒均匀，出锅前加少许盐调味。",
  ],
};

describe("CookingModeScreen", () => {
  let tree: renderer.ReactTestRenderer | null = null;
  const originalPlatform = Platform.OS;

  beforeEach(() => {
    mockFocused = true;
    mockUseRealTimer = false;
    jest.clearAllMocks();
    mockParams = { recipeId: "10" };
    mockUser = { id: 1, username: "测试大厨" };
    mockSessionGeneration = 1;
    mockRecipeDetail.mockResolvedValue(sampleRecipe);
    mockQueueList.mockResolvedValue([]);
    mockRealtimeVoice.mockReturnValue({ active: false, supported: false });
  });

  afterEach(() => {
    Platform.OS = originalPlatform;
    if (tree) {
      act(() => {
        tree!.unmount();
      });
      tree = null;
    }
  });

  const extractText = (node: renderer.ReactTestInstance) =>
    node.findAllByType(Text).map((t) => React.Children.toArray(t.props.children).join("")).join(" ");

  const pressButton = async (label: string) => {
    const button = tree!.root.findAllByType(TouchableOpacity).find(item => extractText(item) === label);
    expect(button).toBeDefined();
    await act(async () => { await button!.props.onPress(); });
  };
  const finishSteps = async () => {
    await pressButton("完成此步，下一步");
    await pressButton("完成此步，下一步");
    await pressButton("完成烹饪!");
  };

  test.each([
    { servings: null, label: "份数待确认" },
    { servings: 1.5, label: "1.5 份" },
  ])("private recipe shows $label on the stove", async ({ servings, label }) => {
    mockRecipeDetail.mockResolvedValue({ ...sampleRecipe, source: "private_import", serving_size: servings });
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    expect(extractText(tree!.root)).toContain(`第 1/3 步 · ${label}`);
  });

  test("uses the soup's own steps and does not add pork, beef or seasoning advice", async () => {
    const source = [
      "将食材洗净并按用量切配。",
      "按食材特性加热、拌匀或组合，确保肉类和蛋类彻底熟透。",
      "装盘后按口味加入少量盐、黑胡椒或柠檬汁即可。",
    ];
    mockRecipeDetail.mockResolvedValue({ ...sampleRecipe, title: "番茄豆腐菌菇汤", steps: source,
      ingredients: [{ name: "嫩豆腐", amount: "200g" }, { name: "西红柿", amount: "200g" }, { name: "蘑菇", amount: "100g" }] });
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    for (const [index, action] of ["切配准备", "加热处理", "装盘收尾"].entries()) {
      const screen = extractText(tree!.root);
      expect(screen).toContain(action);
      expect(screen).toContain(source[index]);
      expect(screen).not.toMatch(/顺纹切猪肉|逆纹切牛肉|调味腌制|精细烹饪|注意厨房油温与用火安全/);
      if (index < 2) await pressButton("完成此步，下一步");
    }
  });

  test.each(["direct", "realtime"])("%s voice stopwatch retains its starting step after advancing", async (voice) => {
    mockUseRealTimer = true;
    Platform.OS = "web";
    mockVoiceCommand.mockResolvedValue({ type: "CONTROL", action: "TOGGLE_TIMER" });
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    await act(async () => {
      if (voice === "direct") mockVoiceRecorder.mock.calls.at(-1)![0].onSpeechFinal("开始计时");
      else mockRealtimeVoice.mock.calls.at(-1)![0].onControl("START_TIMER", 0);
    });
    await pressButton("完成此步，下一步");
    expect(extractText(tree!.root)).toContain("第 1 步 · 计时中");
    await pressButton("暂停");
    await pressButton("开始");
    expect(extractText(tree!.root)).toContain("第 1 步 · 计时中");
  });

  test("resumes the exact step and running timer after leaving and reopening the same recipe", async () => {
    const stored = new Map<string, string>();
    jest.mocked(AsyncStorage.getItem).mockImplementation(async key => stored.get(key) ?? null);
    jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value) => { stored.set(key, value); });
    jest.mocked(AsyncStorage.removeItem).mockImplementation(async key => { stored.delete(key); });
    mockUseRealTimer = true;
    const timedRecipe = { ...sampleRecipe, steps: [sampleRecipe.steps[0], "加盖煮 1 分钟。", sampleRecipe.steps[2]] };
    mockRecipeDetail.mockResolvedValue(timedRecipe);
    Platform.OS = "web";
    jest.useFakeTimers();
    jest.setSystemTime(100000);
    const source = { requestId: "request-186", scoringVersion: "rules-fixture", key: "direct-home-test-event-key" };
    mockParams = { recipeId: "10", recommendationStart: source };
    mockRecommendationEvent.mockResolvedValue({ eventId: "19d62ef2-4030-44de-8261-af02142a5e09" });
    const reopen = async () => {
      if (tree) act(() => tree!.unmount());
      await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    };
    try {
      await reopen();
      await pressButton("完成此步，下一步");
      await pressButton("按原方倒计时 1分钟");
      jest.setSystemTime(115000);
      mockParams = { recipeId: "10" };
      await reopen();
      expect(mockRecommendationEvent).toHaveBeenLastCalledWith(mockAuthFetch, {
        requestId: source.requestId, recipeId: 10, scoringVersion: source.scoringVersion, idempotencyKey: source.key, eventType: "start", surface: "home",
      });
      expect(extractText(tree!.root)).toContain("已恢复到第 2 步");
      expect(extractText(tree!.root)).toContain("00:45");
      expect(mockCompleteCooking).not.toHaveBeenCalled();
      // Same recipe, another queue item must not inherit ad-hoc progress or its timer.
      mockParams = { recipeId: "10", fromQueue: true, queueItemId: "other-task" };
      mockQueueList.mockResolvedValue([{ id: "other-task", recipeId: 10, version: 1, ingredients: sampleRecipe.ingredients }]);
      await reopen();
      expect(extractText(tree!.root)).toContain("1/3 步");
      expect(extractText(tree!.root)).not.toContain("00:45");
      // Reordering a recipe invalidates saved step indices.
      mockParams = { recipeId: "10" };
      mockRecipeDetail.mockResolvedValue({ ...timedRecipe, steps: [...timedRecipe.steps].reverse() });
      await reopen();
      expect(extractText(tree!.root)).toContain("1/3 步");
      expect(extractText(tree!.root)).not.toContain("已恢复到第 2 步");
      mockRecipeDetail.mockResolvedValue(timedRecipe);
      jest.setSystemTime(161000);
      await reopen();
      expect(extractText(tree!.root)).toContain("已恢复到第 2 步");
      expect(extractText(tree!.root)).toContain("倒计时已结束");
      expect(mockCompleteCooking).not.toHaveBeenCalled();

      mockCompleteCooking.mockResolvedValueOnce({ prepared_meal: { remaining_servings: 1 }, consumed_inventory_item_ids: [] });
      await pressButton("完成此步，下一步");
      await pressButton("完成烹饪!");
      await pressButton("保存制作，不扣原料");
      expect(mockCompleteCooking).toHaveBeenCalledTimes(1);
      expect(mockCompleteCooking).toHaveBeenCalledWith(mockAuthFetch, expect.objectContaining({
        recommendation_start_event_id: "19d62ef2-4030-44de-8261-af02142a5e09",
      }));
      await reopen();
      expect(extractText(tree!.root)).toContain("1/3 步");
      expect(extractText(tree!.root)).not.toContain("已恢复到第");
    } finally {
      if (tree) act(() => tree!.unmount());
      tree = null;
      jest.useRealTimers();
      jest.mocked(AsyncStorage.getItem).mockResolvedValue(null);
      jest.mocked(AsyncStorage.setItem).mockResolvedValue(undefined);
      jest.mocked(AsyncStorage.removeItem).mockResolvedValue(undefined);
    }
  });

  test("the prep sheet gives its scrolling checklist a bounded viewport and keeps checks on reopen", async () => {
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    await pressButton("备料单");
    const drawer = () => tree!.root.findAllByType(Modal).find(node => node.props.visible && extractText(node).includes("完成备料确认"))!;
    const list = () => drawer().findByType(ScrollView);
    expect(list().parent!.props.style).toMatchObject({ maxHeight: "80%" });
    const cap = list().props.style.height;
    expect(cap).toBeGreaterThan(0);
    act(() => list().props.onContentSizeChange(340, 96));
    expect(list().props.style.height).toBe(Math.min(96, cap));
    act(() => list().props.onContentSizeChange(340, 0));
    expect(list().props.style.height).toBe(Math.min(96, cap));
    act(() => list().props.onContentSizeChange(340, 2000));
    expect(list().props.style.height).toBe(cap);
    expect(extractText(list())).toContain("鸡蛋 2个");
    expect(extractText(list())).toContain("番茄 1个");
    const first = () => list().findAllByType(TouchableOpacity)[0];
    const checked = first().props.accessibilityState.checked;
    await act(async () => { first().props.onPress(); });
    await pressButton("完成备料确认");
    await pressButton("备料单");
    expect(first().props.accessibilityState.checked).toBe(!checked);
    expect(mockCompleteCooking).not.toHaveBeenCalled();
  });

  test("completion keeps optional minutes across collapsing, deferral and retry", async () => {
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    await finishSteps();
    const minutes = () => tree!.root.findAllByType(TextInput).find(input => input.props.accessibilityLabel === "用户报告的实际制作分钟");
    const toggle = async () => {
      const button = tree!.root.findAllByType(TouchableOpacity).find(item => extractText(item).startsWith("制作耗时"));
      await act(async () => { button!.props.onPress(); });
    };
    expect(minutes()).toBeUndefined();
    await toggle();
    act(() => minutes()!.props.onChangeText("25"));
    await toggle();
    expect(minutes()).toBeUndefined();
    await pressButton("稍后保存");
    expect(mockCompleteCooking).not.toHaveBeenCalled();
    await pressButton("完成烹饪!");
    await toggle();
    expect(minutes()!.props.value).toBe("25");
    for (const value of ["0", "1e2", "1.5", "1441"]) {
      act(() => minutes()!.props.onChangeText(value));
      await toggle();
      await pressButton("保存制作，不扣原料");
      expect(mockCompleteCooking).not.toHaveBeenCalled();
      expect(minutes()!.props.value).toBe(value);
    }
    act(() => minutes()!.props.onChangeText("25"));
    await toggle();
    await pressButton("保存制作，不扣原料");
    expect(mockCompleteCooking.mock.calls[0][1].production).toMatchObject({ reported_cooking_minutes: 25, eaten_servings: 0 });
  });

  test("queue checks and scaled portions survive entering cooking, preview errors stay actionable", async () => {
    const id = "b18ee5e0-dc96-4829-97eb-8cbc264e0b7d";
    mockParams = { recipeId: "10", fromQueue: true, queueItemId: id };
    mockQueueList.mockResolvedValue([{ id, recipeId: 10, version: 4, plannedServings: 2, sourcePlanItemId: "meal",
      ingredients: [{ name: "鸡蛋", amount: "4个" }, { name: "番茄", amount: "2个" }], preparedIngredientNames: ["鸡蛋"] }]);
    mockPreview.mockRejectedValueOnce(new Error("库存暂时无法读取")).mockResolvedValueOnce({ items: [
      { fully_covered: true, deductions: [{ item_id: 8, version: 1, mode: "amount", amount_value: 4, unit: "piece" }] },
    ] });
    mockCompleteCooking.mockResolvedValueOnce({ prepared_meal: { remaining_servings: 2 }, consumed_inventory_item_ids: [8] });
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    await finishSteps();
    await pressButton("按预计扣减并保存制作");
    expect(mockPreview).toHaveBeenCalledWith(mockAuthFetch, [{ food_name: "鸡蛋", amount_value: 4, unit: "piece" }]);
    expect(extractText(tree!.root)).toContain("库存暂时无法读取");
    const save = tree!.root.findAllByType(TouchableOpacity).find(node => extractText(node) === "按预计扣减并保存制作")!;
    expect(extractText(save.parent!)).toContain("库存暂时无法读取");
    expect(save.parent!.findAllByType(Text).some(node => node.props.accessibilityRole === "alert")).toBe(true);
    await pressButton("番茄 2个");
    expect(extractText(save.parent!)).not.toContain("库存暂时无法读取");
    await pressButton("番茄 2个");
    expect(mockCompleteCooking).not.toHaveBeenCalled();
    await pressButton("按预计扣减并保存制作");
    expect(mockCompleteCooking.mock.calls[0][1]).toMatchObject({
      production: { produced_servings: 2, eaten_servings: 0, queue_item_id: id, queue_version: 4 },
      inventory_consumptions: [{ item_id: 8, amount_value: 4 }],
    });
  });

  test("empty actual usage cannot default to a recipe amount, and whole use cannot consume a similarly named food", async () => {
    const id = "b18ee5e0-dc96-4829-97eb-8cbc264e0b7d";
    mockParams = { recipeId: "10", fromQueue: true, queueItemId: id };
    mockQueueList.mockResolvedValue([{ id, recipeId: 10, version: 1, ingredients: sampleRecipe.ingredients, preparedIngredientNames: ["鸡蛋"] }]);
    mockInventory.mockResolvedValueOnce([
      { id: 3, food_name: "鸡蛋", version: 2, is_available: true },
      { id: 4, food_name: "鸡蛋面", version: 3, is_available: true },
    ]);
    mockCompleteCooking.mockResolvedValueOnce({ prepared_meal: { remaining_servings: 1 }, consumed_inventory_item_ids: [3] });
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    await finishSteps();
    await pressButton("修改实际用量");
    act(() => tree!.root.findAllByType(TextInput).find(input => input.props.placeholder === "如 200g")!.props.onChangeText(""));
    await pressButton("按实际用量扣减并保存");
    expect(extractText(tree!.root)).toContain("用量无法换算");
    expect(mockPreview).not.toHaveBeenCalled();
    expect(mockCompleteCooking).not.toHaveBeenCalled();
    await pressButton("整项用完");
    expect(extractText(tree!.root)).not.toContain("用量无法换算");
    await pressButton("整项用完并保存制作");
    expect(mockCompleteCooking.mock.calls[0][1].inventory_consumptions).toEqual([{ item_id: 3, version: 2, mode: "all" }]);
  });

  test("actual use can correct an unknown amount beyond the first five ingredients", async () => {
    const id = "b18ee5e0-dc96-4829-97eb-8cbc264e0b7d";
    const ingredients = ["鸡蛋", "番茄", "黄瓜", "茄子", "大米", "盐"].map(name => ({ name, amount: name === "盐" ? "适量" : "10g" }));
    mockParams = { recipeId: "10", fromQueue: true, queueItemId: id };
    mockQueueList.mockResolvedValue([{ id, recipeId: 10, version: 1, ingredients, preparedIngredientNames: ingredients.map(i => i.name) }]);
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    await finishSteps();
    await pressButton("修改实际用量");
    const fields = tree!.root.findAllByType(TextInput).filter(input => input.props.placeholder === "如 200g");
    expect(fields).toHaveLength(6);
    act(() => fields[5].props.onChangeText("2g"));
    mockPreview.mockRejectedValueOnce(new Error("库存离线"));
    await pressButton("按实际用量扣减并保存");
    expect(mockPreview.mock.calls[0][1][5]).toEqual({ food_name: "盐", amount_value: 2, unit: "g" });
    expect(mockCompleteCooking).not.toHaveBeenCalled();
  });

  test("editing one of two uses of the same ingredient does not overwrite both", async () => {
    const id = "b18ee5e0-dc96-4829-97eb-8cbc264e0b7d";
    mockParams = { recipeId: "10", fromQueue: true, queueItemId: id };
    mockQueueList.mockResolvedValue([{ id, recipeId: 10, version: 1, preparedIngredientNames: ["糖"],
      ingredients: [{ name: "糖", amount: "10g" }, { name: "糖", amount: "5g" }] }]);
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    await finishSteps();
    await pressButton("修改实际用量");
    const fields = tree!.root.findAllByType(TextInput).filter(input => input.props.placeholder === "如 200g");
    act(() => fields[1].props.onChangeText("2g"));
    mockPreview.mockRejectedValueOnce(new Error("库存离线"));
    await pressButton("按实际用量扣减并保存");
    expect(mockPreview.mock.calls[0][1].map((row: { amount_value: number }) => row.amount_value)).toEqual([10, 2]);
  });

  test("a checked tomato cannot select a separate cherry tomato row for inventory deduction", async () => {
    const id = "b18ee5e0-dc96-4829-97eb-8cbc264e0b7d";
    mockParams = { recipeId: "10", fromQueue: true, queueItemId: id };
    mockQueueList.mockResolvedValue([{ id, recipeId: 10, version: 1, preparedIngredientNames: ["番茄"],
      ingredients: [{ name: "番茄", amount: "100g" }, { name: "圣女果", amount: "50g" }] }]);
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    await finishSteps();
    mockPreview.mockRejectedValueOnce(new Error("库存离线"));
    await pressButton("按预计扣减并保存制作");
    expect(mockPreview.mock.calls[0][1]).toEqual([{ food_name: "番茄", amount_value: 100, unit: "g" }]);
  });

  test("a competing production with different amounts offers the saved meal, not another save", async () => {
    const id = "b18ee5e0-dc96-4829-97eb-8cbc264e0b7d";
    mockParams = { recipeId: "10", fromQueue: true, queueItemId: id };
    mockQueueList.mockResolvedValue([{ id, recipeId: 10, version: 2, ingredients: sampleRecipe.ingredients, preparedIngredientNames: ["鸡蛋"] }]);
    mockCompleteCooking.mockRejectedValueOnce(Object.assign(new ApiError("另一端已完成制作，本次未保存", 409),
      { status: 409, code: "COOKING_PRODUCTION_CONFLICT" }));
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    await finishSteps();
    await pressButton("保存制作，不扣原料");
    expect(extractText(tree!.root)).toContain("本次未保存");
    expect(extractText(tree!.root)).not.toContain("保存制作，不扣原料");
    await pressButton("查看待吃餐");
    expect(mockRouter.replace).toHaveBeenCalledWith("/prepared-meals");
    expect(mockCompleteCooking).toHaveBeenCalledTimes(1);
  });

  test("a lost completion can be recovered after the item disappears from the active queue", async () => {
    const id = "b18ee5e0-dc96-4829-97eb-8cbc264e0b7d";
    mockParams = { recipeId: "10", fromQueue: true, queueItemId: id };
    const original = { idempotency_key: "original-cooking-action", recipe_id: 10,
      production: { food_name: "番茄炒蛋", produced_servings: 1, eaten_servings: 0, queue_item_id: id, queue_version: 3 } };
    (AsyncStorage.getItem as jest.Mock).mockImplementation(async key => key.startsWith("cooking-completion-pending:") ? JSON.stringify(original) : null);
    try {
      mockCompleteCooking.mockResolvedValueOnce({ repeated: true, prepared_meal: { remaining_servings: 1 }, consumed_inventory_item_ids: [8] });
      await act(async () => { tree = renderer.create(<CookingModeScreen />); });
      expect(mockCompleteCooking).not.toHaveBeenCalled();
      await pressButton("重试原制作记录");
      expect(mockCompleteCooking).toHaveBeenCalledWith(mockAuthFetch, original);
      expect(mockPreview).not.toHaveBeenCalled();
      expect(extractText(tree!.root)).toContain("已找回原制作记录");
      await pressButton("查看待吃餐");
      expect(mockRouter.replace).toHaveBeenCalledWith("/prepared-meals");
    } finally {
      (AsyncStorage.getItem as jest.Mock).mockResolvedValue(null);
    }
  });

  test.each([
    { remaining: 2, amount: null, queue: false, deducted: false },
    { remaining: 1.5, amount: "0.5份", queue: false, deducted: true },
    { remaining: 0, amount: "2份", queue: false, deducted: false },
    { remaining: 0, amount: "2份", queue: true, deducted: false },
  ])("receipt links confirmed records: $remaining left, queue=$queue", async ({ remaining, amount, queue, deducted }) => {
    mockParams = { recipeId: "10", fromQueue: queue };
    const day = "2026-12-13";
    mockCompleteCooking.mockResolvedValue({
      repeated: remaining === 0,
      prepared_meal: { id: "saved-42", remaining_servings: remaining },
      diet_record: amount ? { id: 42, amount, recorded_at: day } : null,
      consumed_inventory_item_ids: deducted ? [1] : [],
    });
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    const find = (label: string) => tree!.root.findAllByType(TouchableOpacity).find(button => extractText(button) === label);
    const press = async (label: string) => {
      const button = find(label);
      expect(button).toBeDefined();
      await act(async () => { await button!.props.onPress(); });
    };
    await press("完成此步，下一步");
    await press("完成此步，下一步");
    await press("完成烹饪!");
    const alert = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    await press("保存制作，不扣原料");
    const errors = alert.mock.calls;
    alert.mockRestore();
    expect(errors).toEqual([]);

    const receipt = tree!.root.findAllByType(Modal).find(modal => modal.props.visible)!;
    expect(extractText(receipt)).toContain(remaining ? remaining + " 份待吃" : "没有剩余");
    expect(extractText(receipt)).toContain(amount ? "已记入饮食：" + amount : "未新增饮食记录");
    expect(extractText(receipt)).toContain(deducted ? "已扣减 1 项库存食材" : "未扣库存");
    await press("晒饭");
    expect(mockRouter.replace).toHaveBeenLastCalledWith("/post-create", { source: "meal:saved-42" });
    expect(find("查看待吃餐") !== undefined).toBe(remaining > 0);
    expect(find("查看饮食记录") !== undefined).toBe(Boolean(amount));
    expect(find("继续下一道") !== undefined).toBe(queue);
    if (remaining) {
      await press("查看待吃餐");
      expect(mockRouter.replace).toHaveBeenLastCalledWith("/prepared-meals");
    }
    if (amount) {
      await press("查看饮食记录");
      expect(mockRouter.replace).toHaveBeenLastCalledWith("/recipes", { section: "records", view_date: day, view_record_id: 42 });
    }
    if (queue) {
      await press("继续下一道");
      expect(mockRouter.replace).toHaveBeenLastCalledWith("/cooking-queue");
    }
    expect(mockCompleteCooking).toHaveBeenCalledTimes(1);
  });

  test("offers original-recipe timing only for exact unconditional steps", async () => {
    mockRecipeDetail.mockResolvedValue({ ...sampleRecipe, steps: [
      "水开后煮9分钟即可。",
      "至少再焖8分钟",
      "如果米心仍硬，再焖3分钟",
    ] });
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    expect(extractText(tree!.root)).toContain("原方时长：9分钟");
    for (const step of ["至少再焖8分钟", "如果米心仍硬，再焖3分钟"]) {
      await pressButton("完成此步，下一步");
      const text = extractText(tree!.root);
      expect(text).toContain(step);
      expect(text).toContain("手动计时");
      expect(text).not.toContain("原方时长：");
      expect(text).not.toContain("按原方倒计时");
    }
    expect(mockConfigureTimer).not.toHaveBeenCalled();
  });

  test("renders recipe steps and allows opening the kitchen timer modal", async () => {
    await act(async () => {
      tree = renderer.create(<CookingModeScreen />);
    });

    // Verify recipe title rendered
    const allText = extractText(tree!.root);
    expect(allText).toContain("经典番茄炒蛋");
    expect(allText).toContain("1/3 步");

    // Find the timer button and click it to open timer modal
    const buttons = tree!.root.findAllByType(TouchableOpacity);
    const timerButton = buttons.find((btn) => {
      const text = extractText(btn);
      return text.includes("手动计时") || text.includes("原方时长") || text.includes("倒计时") || text.includes("正计时");
    });
    expect(timerButton).toBeDefined();

    await act(async () => {
      timerButton!.props.onPress();
    });

    // Check modal visibility
    const modals = tree!.root.findAllByType(Modal);
    expect(modals.length).toBeGreaterThan(0);
    const timerModal = modals.find((m) => m.props.visible === true);
    expect(timerModal).toBeDefined();

    // Verify modal contents
    const modalText = extractText(timerModal!);
    expect(modalText).toContain("厨房智能计时器");
    expect(modalText).toContain("+1 分钟");
    expect(modalText).toContain("+5 分钟");
    expect(modalText).toContain("重置");
    expect(modalText).toContain("切换步骤保留当前计时");
  });

  test("handles timer toggle mode, modifiers and start/pause", async () => {
    await act(async () => {
      tree = renderer.create(<CookingModeScreen />);
    });

    // Open timer modal
    const buttons = tree!.root.findAllByType(TouchableOpacity);
    const timerButton = buttons.find((btn) => {
      const text = extractText(btn);
      return text.includes("手动计时") || text.includes("原方时长") || text.includes("倒计时") || text.includes("正计时");
    });
    expect(timerButton).toBeDefined();
    await act(async () => {
      timerButton!.props.onPress();
    });

    const timerModal = tree!.root.findAllByType(Modal).find((m) => m.props.visible === true)!;

    // Toggle timer mode
    const modeToggle = timerModal.findAllByType(TouchableOpacity).find((btn) =>
      extractText(btn).includes("模式")
    );
    expect(modeToggle).toBeDefined();
    await act(async () => {
      modeToggle!.props.onPress();
    });
    expect(mockConfigureTimer).toHaveBeenCalledWith("stopwatch", 0);

    // Add 1 minute
    const addOneBtn = timerModal.findAllByType(TouchableOpacity).find((btn) =>
      extractText(btn).includes("+1 分钟")
    );
    expect(addOneBtn).toBeDefined();
    await act(async () => {
      addOneBtn!.props.onPress();
    });
    expect(mockSetTimerSeconds).toHaveBeenCalled();

    // Click start/pause
    const actionBtn = timerModal.findAllByType(TouchableOpacity).find((btn) => {
      const text = extractText(btn);
      return text.includes("开始") || text.includes("暂停");
    });
    expect(actionBtn).toBeDefined();
    await act(async () => {
      actionBtn!.props.onPress();
    });
    expect(mockSetIsTimerRunning).toHaveBeenCalled();
  });

  test.each(["ios", "android", "web"] as const)("shows truthful continuous voice guidance on %s", async (platform) => {
    Platform.OS = platform;
    mockRealtimeVoice.mockReturnValue({ active: true, supported: true, muted: false, state: "listening", stop: jest.fn() });
    await act(async () => {
      tree = renderer.create(<CookingModeScreen />);
    });
    act(() => {
      mockRealtimeVoice.mock.calls.at(-1)![0].onTranscript("继续计时", true);
    });
    const text = extractText(tree!.root);
    if (platform === "web") {
      expect(text).toContain("连续语音已开启，可直接说话或插话");
      expect(text).not.toContain("请等回复结束后再说话");
    } else {
      expect(text).toContain("连续语音已开启，请等回复结束后再说话");
      expect(text).not.toContain("可直接说话或插话");
    }
  });

  test.each([
    [true, "listening", "持续监听已静音，点麦克风恢复"],
    [false, "reconnecting", "连接较弱，正在恢复连续语音..."],
  ])("prioritizes mute and reconnect status over voice capability guidance", async (muted, state, expected) => {
    mockRealtimeVoice.mockReturnValue({ active: true, supported: true, muted, state, stop: jest.fn() });
    await act(async () => {
      tree = renderer.create(<CookingModeScreen />);
    });
    act(() => {
      mockRealtimeVoice.mock.calls.at(-1)![0].onTranscript("下一步", true);
    });
    expect(extractText(tree!.root)).toContain(expected);
    expect(extractText(tree!.root)).not.toContain("连续语音已开启");
  });

  const deferred = () => {
    let resolve!: (value: any) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<any>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };

  const mountVoiceControls = async () => {
    // Render the production screen and continuous voice hook. Only hardware and transport are fake.
    mockRealtimeVoice.mockImplementation(jest.requireActual<typeof import("@/hooks/useRealtimeCookingVoice")>(
      "@/hooks/useRealtimeCookingVoice",
    ).useRealtimeCookingVoice);
    let count = 0;
    mockVoiceApi.create.mockImplementation(async () => ({
      session: { id: `voice-${++count}`, status: "active", version: 1 },
    }));
    mockVoiceApi.close.mockResolvedValue({});
    mockVoiceApi.heartbeat.mockImplementation(async (_fetch, id, input) => ({
      session: { id, status: input.muted ? "muted" : "active", version: input.version + 1 },
    }));
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
  };
  const pressVoice = async (label: string, taps = 1) => {
    const button = tree!.root.findAllByType(TouchableOpacity).find(item => item.props.accessibilityLabel === label);
    expect(button).toBeDefined();
    await act(async () => { for (let i = 0; i < taps; i++) button!.props.onPress(); });
  };

  test("offers one-shot recording after a service outage, requiring a separate tap", async () => {
    Platform.OS = "android";
    const prompt = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    try {
      await mountVoiceControls();
      mockVoiceApi.create.mockRejectedValueOnce(Object.assign(new ApiError("通道暂不可用", 503), { status: 503 }));
      await pressVoice("语音助手");
      const confirm = prompt.mock.calls.find(([title]) => title === "开启连续语音")![2]!.find(button => button.text === "开启")!;
      await act(async () => { confirm.onPress!(); });
      expect(extractText(tree!.root)).toContain("通道暂不可用");
      expect(extractText(tree!.root)).toContain("改用按轮录音");
      expect(extractText(tree!.root)).not.toContain("连续语音已开启");
      expect(mockToggleSingle).not.toHaveBeenCalled();
      expect(mockPermission).not.toHaveBeenCalled();
      await pressVoice("改用按轮录音");
      expect(mockToggleSingle).toHaveBeenCalledTimes(1);
      // The stub never grants access. Do not tell the user to speak while off.
      expect(extractText(tree!.root)).toContain("当前未录音");
      expect(mockVoiceApi.create).toHaveBeenCalledTimes(1);
      expect(mockAudio.startRecording).not.toHaveBeenCalled();
    } finally { prompt.mockRestore(); }
  });

  test.each([
    ["START_TIMER", "继续计时", true], ["PAUSE_TIMER", "暂停计时", false],
  ] as const)("per-turn %s sets an explicit timer value instead of toggling", async (action, text, value) => {
    mockVoiceCommand.mockResolvedValue({ type: "CONTROL", action });
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    await act(async () => { mockVoiceRecorder.mock.calls.at(-1)![0].onSpeechFinal(text); });
    expect(mockSetIsTimerRunning.mock.calls.at(-1)?.[0]).toBe(value);
  });

  test.each(["dismiss", "new speech", "mute"] as const)("retires a pending shortcut on %s", async phase => {
    const pending = deferred();
    mockVoiceCommand.mockReturnValueOnce(pending.promise);
    mockRealtimeVoice.mockReturnValue({ active: true, supported: true, muted: false, state: "listening", stop: jest.fn() });
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    const hook = () => mockRealtimeVoice.mock.calls.at(-1)![0];
    act(() => { hook().onTranscript("请问", false); });
    const shortcut = tree!.root.findAllByType(TouchableOpacity).find(item => extractText(item).includes("“下一步”"));
    expect(shortcut).toBeDefined();
    await act(async () => { shortcut!.props.onPress(); });
    expect(mockVoiceCommand).toHaveBeenCalledTimes(1);
    if (phase === "dismiss") await pressVoice("关闭语音助手");
    if (phase === "new speech") act(() => { hook().onTranscript("新问题", false); });
    if (phase === "mute") act(() => { hook().onStopOutput(); });
    await act(async () => { pending.resolve({ type: "CONTROL", action: "NEXT_STEP" }); });
    expect(extractText(tree!.root)).toContain(sampleRecipe.steps![0]);
    expect(extractText(tree!.root)).not.toContain("已为您切换至下一步");
  });

  test("ignores a late one-shot answer after continuous listening starts", async () => {
    Platform.OS = "android";
    const prompt = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    const pending = deferred();
    mockVoiceCommand.mockReturnValueOnce(pending.promise);
    try {
      await mountVoiceControls();
      mockPermission.mockResolvedValueOnce({ granted: true });
      mockAudio.startRecording.mockResolvedValueOnce(undefined);
      mockAudio.stopRecording.mockResolvedValueOnce(undefined);
      await act(async () => { mockVoiceRecorder.mock.calls.at(-1)![0].onSpeechFinal("下一步"); });
      await pressVoice("语音助手");
      const confirm = prompt.mock.calls.find(([title]) => title === "开启连续语音")![2]!.find(button => button.text === "开启")!;
      await act(async () => { confirm.onPress!(); });
      expect(extractText(tree!.root)).toContain("连续语音已开启");
      expect(mockDiscardSingle).toHaveBeenCalledTimes(1);
      await act(async () => { pending.resolve({ type: "CONTROL", action: "NEXT_STEP" }); });
      expect(extractText(tree!.root)).toContain(sampleRecipe.steps![0]);
      expect(extractText(tree!.root)).not.toContain("已为您切换至下一步");
    } finally { prompt.mockRestore(); }
  });

  test("Web cooking controls require confirmation, coalesce resume and stay off after offline and blur", async () => {
    Platform.OS = "web";
    const listeners = new Map<string, () => void>();
    const confirm = jest.fn().mockReturnValueOnce(false).mockReturnValue(true);
    let recording = false;
    const start = jest.fn(() => { recording = true; });
    const globals = {
      confirm,
      addEventListener: (name: string, callback: () => void) => listeners.set(name, callback),
      removeEventListener: (name: string) => listeners.delete(name),
      SpeechRecognition: class {
        onstart?: () => void;
        start() { start(); this.onstart?.(); }
        abort() { recording = false; }
      },
    };
    const saved = Object.entries(globals).map(([key, value]) => {
      const descriptor = Object.getOwnPropertyDescriptor(window, key);
      Object.defineProperty(window, key, { configurable: true, value });
      return () => descriptor ? Object.defineProperty(window, key, descriptor) : Reflect.deleteProperty(window, key);
    });
    try {
      await mountVoiceControls();
      await pressVoice("语音助手");
      expect(confirm).toHaveBeenCalledWith(expect.stringContaining("浏览器可能将音频发送给其语音识别服务"));
      expect(start).not.toHaveBeenCalled();
      expect(extractText(tree!.root)).not.toContain("请直接说出问题");
      await pressVoice("语音助手");
      expect(recording).toBe(true);
      const mute = deferred();
      mockVoiceApi.heartbeat.mockReturnValueOnce(mute.promise);
      await pressVoice("静音持续监听");
      expect(recording).toBe(false);
      expect(extractText(tree!.root)).toContain("持续监听已静音");
      await act(async () => { mute.resolve({ session: { id: "voice-1", version: 2, status: "muted" } }); });
      const resume = deferred();
      mockVoiceApi.heartbeat.mockReturnValueOnce(resume.promise);
      await pressVoice("恢复持续监听", 2);
      expect(recording).toBe(false);
      expect(mockVoiceApi.heartbeat).toHaveBeenCalledTimes(2);
      await act(async () => { resume.resolve({ session: { id: "voice-1", version: 3, status: "active" } }); });
      expect(start).toHaveBeenCalledTimes(2);
      expect(recording).toBe(true);
      await act(async () => { listeners.get("offline")!(); });
      expect(recording).toBe(false);
      expect(extractText(tree!.root)).toContain("请联网后手动开启");
      await act(async () => { listeners.get("online")?.(); });
      expect(start).toHaveBeenCalledTimes(2);
      await pressVoice("语音助手");
      expect(recording).toBe(true);
      await act(async () => { mockFocused = false; tree!.update(<CookingModeScreen />); });
      expect(recording).toBe(false);
      await act(async () => { mockFocused = true; tree!.update(<CookingModeScreen />); });
      expect(start).toHaveBeenCalledTimes(3);
      expect(mockVoiceApi.close).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => { tree?.unmount(); tree = null; });
      saved.forEach(restore => restore());
    }
  });

  test.each(["android", "ios"] as const)("%s cooking controls cancel pending microphone access without a late start", async platform => {
    Platform.OS = platform;
    const prompt = jest.spyOn(Alert, "alert").mockImplementation(() => undefined);
    const permission = deferred();
    mockPermission.mockReturnValueOnce(permission.promise);
    try {
      await mountVoiceControls();
      await pressVoice("语音助手");
      expect(mockPermission).not.toHaveBeenCalled();
      const confirm = prompt.mock.calls.find(([title]) => title === "开启连续语音")![2]!.find(button => button.text === "开启")!;
      await act(async () => { confirm.onPress!(); });
      expect(mockPermission).toHaveBeenCalledTimes(1);
      expect(extractText(tree!.root)).toContain("正在连接持续语音");
      expect(extractText(tree!.root)).not.toContain("连续语音已开启");
      await pressVoice("取消开启持续监听");
      await act(async () => { permission.resolve({ granted: true }); });
      expect(mockAudio.startRecording).not.toHaveBeenCalled();
      expect(mockVoiceApi.close).toHaveBeenCalledTimes(1);
      expect(extractText(tree!.root)).not.toContain("请直接说出问题");
    } finally { prompt.mockRestore(); }
  });

  test.each(["account", "session", "recipe", "queue", "version", "unmount", "blur", "background"].flatMap((change) => ["TOGGLE_TIMER", "NEXT_STEP"].map((action) => [change, action])))("discards pending direct control after %s changes (%s)", async (change, action) => {
    const pending = deferred();
    mockVoiceCommand.mockReturnValue(pending.promise);
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    const originalScope = mockVoiceRecorder.mock.calls.at(-1)![0].scopeKey;
    act(() => { mockVoiceRecorder.mock.calls.at(-1)![0].onSpeechFinal("开始计时"); });
    await act(async () => {
      if (change === "blur") mockFocused = false;
      if (change === "background") mockVoiceRecorder.mock.calls.at(-1)![0].onDiscard();
      if (change === "session") mockSessionGeneration += 1;
      if (change === "account") mockUser = { id: 2, username: "另一位" };
      if (change === "recipe") mockParams = { recipeId: "11" };
      if (change === "queue") mockParams = { recipeId: "10", queueItemId: "queue-new" };
      if (change === "version") mockParams = { recipeId: "10", queueVersion: 2 };
      if (change === "unmount") { tree!.unmount(); tree = null; }
      else tree!.update(<CookingModeScreen />);
    });
    if (tree && !["blur", "background"].includes(change)) expect(mockVoiceRecorder.mock.calls.at(-1)![0].scopeKey).not.toBe(originalScope);
    expect(stopVoiceOutput).toHaveBeenCalled();
    jest.mocked(speakWithVoiceFallback).mockClear();
    await act(async () => { pending.resolve({ type: "CONTROL", action }); });
    expect(mockSetIsTimerRunning).not.toHaveBeenCalled();
    expect(speakWithVoiceFallback).not.toHaveBeenCalled();
    if (tree) {
      expect(extractText(tree.root)).not.toMatch(/已为您开启计时|已为您切换至下一步/);
      expect(extractText(tree.root)).not.toContain("2/3 步");
    }
  });

  test.each(["scope", "session", "unmount", "newer request"])("discards pending agent answer after %s", async (change) => {
    const pending = deferred();
    mockVoiceCommand.mockResolvedValue({ type: "ANSWER", run: { id: "old-run", status: "pending" } });
    mockWaitForAgentRun.mockReturnValue(pending.promise);
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    await act(async () => { mockVoiceRecorder.mock.calls.at(-1)![0].onSpeechFinal("怎么切菜"); });
    expect(mockWaitForAgentRun).toHaveBeenCalled();
    await act(async () => {
      if (change === "unmount") { tree!.unmount(); tree = null; }
      else if (change === "session") { mockSessionGeneration += 1; tree!.update(<CookingModeScreen />); }
      else if (change === "scope") { mockParams = { recipeId: "11" }; tree!.update(<CookingModeScreen />); }
      else {
        mockVoiceCommand.mockResolvedValue({ type: "ANSWER", answerText: "新的回答" });
        mockVoiceRecorder.mock.calls.at(-1)![0].onSpeechFinal("新问题");
      }
    });
    jest.mocked(speakWithVoiceFallback).mockClear();
    await act(async () => { pending.resolve({ id: "old-run", status: "completed", reply: "过期回答" }); });
    expect(speakWithVoiceFallback).not.toHaveBeenCalled();
    if (tree) expect(extractText(tree.root)).not.toContain("过期回答");
    if (change === "newer request") expect(extractText(tree!.root)).toContain("新的回答");
  });

  test("drops stale errors and old recorder callbacks after a scope change", async () => {
    const pending = deferred();
    mockVoiceCommand.mockReturnValue(pending.promise);
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    const oldRecorder = mockVoiceRecorder.mock.calls.at(-1)![0];
    act(() => { oldRecorder.onSpeechFinal("旧问题"); });
    await act(async () => { mockUser = null; tree!.update(<CookingModeScreen />); });
    await act(async () => {
      oldRecorder.onSpeechResult("旧识别");
      oldRecorder.onSpeechFinal("旧识别");
      oldRecorder.onSpeechEmpty();
      pending.reject(new Error("旧错误"));
    });
    expect(mockVoiceCommand).toHaveBeenCalledTimes(1);
    expect(extractText(tree!.root)).not.toMatch(/旧识别|旧错误|未能清晰识别/);
  });

  test("current direct controls still update the timer and speak", async () => {
    mockVoiceCommand.mockResolvedValue({ type: "CONTROL", action: "TOGGLE_TIMER" });
    await act(async () => { tree = renderer.create(<CookingModeScreen />); });
    await act(async () => { mockVoiceRecorder.mock.calls.at(-1)![0].onSpeechFinal("开始计时"); });
    expect(mockSetIsTimerRunning).toHaveBeenCalledTimes(1);
    expect(extractText(tree!.root)).toContain("已为您开启计时");
    expect(speakWithVoiceFallback).toHaveBeenCalledWith(mockAuthFetch, "已为您开启计时", expect.anything());
  });

  test("displays error when recipeId is invalid", async () => {
    mockParams = { recipeId: "invalid" };
    await act(async () => {
      tree = renderer.create(<CookingModeScreen />);
    });

    const texts = tree!.root.findAllByType(Text).map((t) => t.props.children);
    expect(texts.some((c) => typeof c === "string" && c.includes("菜谱编号无效"))).toBe(true);
  });
});
