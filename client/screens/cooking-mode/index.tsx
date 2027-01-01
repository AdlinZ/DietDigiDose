import { cookingMinutesError, isValidCookingMinutes } from "@/utils/reportedCookingMinutes";
import { resolvePreparedNames } from "@/utils/ingredients";
import { useIsFocused } from "@react-navigation/native";
import { combineInventoryDeductions, ingredientConsumptionRequests, inventoryPreviewWarnings } from "@/utils/inventoryConsumptions";
import { KitchenwareSafetyHints } from "@/screens/cooking-mode/KitchenwareSafetyHints";
import { useCookingTimer } from "@/hooks/useCookingTimer";
import { emptyCookingProgress, persistCookingProgress, readCookingProgress, readCookingRecommendationStart, type CookingProgress, type CookingRecommendationStart } from "@/utils/cookingProgress";
import { getPrivateStorageGeneration } from "@/utils/userStorage";
import { exactStepSeconds } from "@/utils/cookingTimer";
import { cookingIngredientKey, recipeDefaultServings, stepIngredientIndexes } from "@/utils/cookingJourney";
import { getStepActionTag } from "@/utils/cookingStepPresentation";
import type { CookingQueueItem } from "@/services/api/cookingQueue";

import * as Crypto from "expo-crypto";
import { mealProductionSchema } from "@dietdigidose/contracts";
import { useCookingCompletion } from "@/hooks/useCookingCompletion";
import { MealProductionFields } from "@/components/MealProductionFields";
import { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Modal,
  Alert,
  ActivityIndicator,
  Keyboard,
  KeyboardAvoidingView,
  useWindowDimensions,
  Platform,
} from "react-native";
import { Screen } from "@/components/Screen";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useSafeSearchParams, useSafeRouter } from "@/hooks/useSafeRouter";
import FontAwesome6 from "@/components/ThemedFontAwesome6";
import * as Haptics from "expo-haptics";
import { useAuth, useAuthFetch } from "@/contexts/AuthContext";
import { toLocalDateKey, toLocalTimeKey } from "@/utils/date";
import { ApiError, aiApi, cookingQueueApi, dietApi, inventoryApi, recipesApi, recommendationsApi, waitForAgentRun, type Recipe } from "@/services/api";
import { useVoiceRecorder } from "@/hooks/useVoiceRecorder";
import { useRealtimeCookingVoice } from "@/hooks/useRealtimeCookingVoice";
import { enqueueVoiceOutput, prefetchVoiceText, prewarmVoicePack, speakWithVoiceFallback, stopVoiceOutput, type VoiceSource } from "@/services/voicePackManager";

interface CookingStep {
  text: string;
  duration?: number; // in seconds
}

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: Date;
  responseTimeMs?: number;
}

interface VoiceConversationTurn {
  question: string;
  answer: string;
}

type CookingAgentRun = {
  id: string;
  status: string;
  reply?: string;
  error?: { message?: string };
  durationMs?: number;
};

export default function CookingModeScreen() {
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const { recipeId, fromQueue, queueItemId, queueVersion, recommendationStart, initialPreparedKeys } = useSafeSearchParams<{
    recipeId: number;
    fromQueue?: boolean;
    queueItemId?: string;
    queueVersion?: number;
    recommendationStart?: CookingRecommendationStart;
    initialPreparedKeys?: string[];
  }>();
  const initialPreparedSignature = JSON.stringify(Array.isArray(initialPreparedKeys) ? initialPreparedKeys.filter(key => typeof key === "string") : []);
  const sourceRequest = recommendationStart?.requestId;
  const sourceVersion = recommendationStart?.scoringVersion;
  const sourceKey = recommendationStart?.key;

  const router = useSafeRouter();
  const authFetch = useAuthFetch();
  const { user, sessionGeneration } = useAuth();
  const completion = useCookingCompletion(user?.id, authFetch);
  const voiceScopeKey = JSON.stringify([user?.id ?? null, sessionGeneration, recipeId, queueItemId ?? null, queueVersion ?? null, fromQueue ?? false]);
  const voiceScope = useMemo(() => ({ key: voiceScopeKey, sessionId: `cooking-${Crypto.randomUUID()}` }), [voiceScopeKey, focused]);
  const currentVoiceScope = useRef(voiceScope);
  useLayoutEffect(() => { currentVoiceScope.current = voiceScope; }, [voiceScope]);
  const voiceMounted = useRef(false);
  const voiceGeneration = useRef(0);
  const cookingChatSessionId = voiceScope.sessionId;
  const isVoiceScopeCurrent = useCallback(() => voiceMounted.current && currentVoiceScope.current === voiceScope, [voiceScope]);
  const [loadedVoiceScopeKey, setLoadedVoiceScopeKey] = useState<string | null>(null);
  const [recipe, setRecipe] = useState<Recipe | null>(null);
  const [queueContext, setQueueContext] = useState<CookingQueueItem | null>(null);
  const [recipeLoading, setRecipeLoading] = useState(true);
  const [recipeError, setRecipeError] = useState("");
  const title = recipe?.title;
  const calories = recipe?.calories;
  const protein = recipe?.protein;
  const carbs = recipe?.carbs;
  const fat = recipe?.fat;

  // Primary State
  const taskKey = queueItemId ? `queue:${queueItemId}` : `recipe:${Number(recipeId)}`;
  const [progress, setProgress] = useState(emptyCookingProgress);
  const progressRef = useRef(progress);
  const startedRecommendation = useRef<Promise<string | undefined> | null>(null);
  const sendRecommendationStart = useCallback((id: number, source: CookingRecommendationStart) =>
    recommendationsApi.event(authFetch, {
      requestId: source.requestId, recipeId: id, scoringVersion: source.scoringVersion,
      surface: "home", eventType: "start", idempotencyKey: source.key,
    }).then(result => result.eventId).catch(() => undefined), [authFetch]);
  const [resumedStep, setResumedStep] = useState<number | null>(null);
  const [progressNotice, setProgressNotice] = useState("");
  const [progressStorage, setProgressStorage] = useState<{ generation: number; steps: string[] } | null>(null);
  const currentStep = progress.step;
  const [cookingSteps, setCookingSteps] = useState<CookingStep[]>([]);
  const [ingredients, setIngredients] = useState<
    { name: string; amount: string; checked: boolean }[]
  >([]);

  // Timer State
  const timer = useCookingTimer(user?.id, taskKey, recipeLoading ? undefined : 0);
  const { timerSeconds, timerMode, isTimerRunning, timerOriginStep, setTimerSeconds, configureTimer, setIsTimerRunning } = timer;
  const [showTimerModal, setShowTimerModal] = useState(false);

  // View Controls
  const [viewMode, setViewMode] = useState<"hero" | "timeline">("hero");
  const [farText, setFarText] = useState(false);
  const { height: windowHeight } = useWindowDimensions();
  const [listHeight, setListHeight] = useState<number>();
  const [showDetails, setShowDetails] = useState(false);
  const [showIngredientsDrawer, setShowIngredientsDrawer] = useState(false);
  const [reportedMinutes,setReportedMinutes] = useState("");
  useEffect(() => { setReportedMinutes(""); setShowDetails(false); },[recipeId,queueItemId,user?.id]);
  const [producedServings, setProducedServings] = useState("1");
  const [eatenServings, setEatenServings] = useState("0");
  const finishScroll = useRef<ScrollView>(null);
  const minutesInput = useRef<TextInput>(null);
  const minutesY = useRef(0);
  const [showFinishModal, setShowFinishModal] = useState(false);
  const [savedReceipt, setSavedReceipt] = useState<{
    scope: string;
    result: Awaited<ReturnType<typeof dietApi.completeCooking>>;
  } | null>(null);
  const receipt = savedReceipt?.scope === voiceScopeKey ? savedReceipt.result : null;
  const [inventoryConsumptionMode, setInventoryConsumptionMode] = useState<"estimated" | "actual" | "all">("estimated");
  const [actualConsumptionAmounts, setActualConsumptionAmounts] = useState<Record<number, string>>({});

  // AI & Voice State
  const [showAIChat, setShowAIChat] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [isAILoading, setIsAILoading] = useState(false);

  const [autoSpeechEnabled, setAutoSpeechEnabled] = useState(true);
  const [voiceSource, setVoiceSource] = useState<VoiceSource | null>(null);
  const [productionConflict, setProductionConflict] = useState("");
  const [finishError, setFinishError] = useState("");
  const [isCompleting, setIsCompleting] = useState(false);

  // 🎙️ Live Direct Voice HUD Toast State (底栏上方半透明 HUD 悬浮卡片状态)
  const [voiceHudState, setVoiceHudState] = useState<{
    visible: boolean;
    type: "listening" | "processing" | "result" | "notice";
    userText?: string;
    aiText?: string;
    actionDoneText?: string;
  }>({ visible: false, type: "listening" });
  const [voiceConversation, setVoiceConversation] = useState<VoiceConversationTurn[]>([]);

  const voiceHudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    voiceMounted.current = true;
    setVoiceHudState({ visible: false, type: "listening" });
    setVoiceConversation([]);
    setVoiceSource(null);
    return () => {
      voiceMounted.current = false;
      voiceGeneration.current += 1;
      if (voiceHudTimerRef.current) clearTimeout(voiceHudTimerRef.current);
      voiceHudTimerRef.current = null;
      void stopVoiceOutput();
    };
  }, [voiceScope]);

  const speak = useCallback((text: string, sensitive = false) => {
    if (!isVoiceScopeCurrent()) return;
    void speakWithVoiceFallback(authFetch, text, { userId: user?.id, sensitive })
      .then((source) => { if (isVoiceScopeCurrent()) setVoiceSource(source); })
      .catch(() => { if (isVoiceScopeCurrent()) setVoiceSource("system"); });
  }, [authFetch, user?.id, isVoiceScopeCurrent]);

  useEffect(() => {
    void prewarmVoicePack(user?.id);
    const upcoming = cookingSteps.slice(currentStep, currentStep + 2).map((step) => step.text).filter(Boolean);
    void Promise.all(upcoming.map((text) => prefetchVoiceText(text, user?.id)));
  }, [cookingSteps, currentStep, user?.id]);

  const speakStep = useCallback((stepText: string, stepIndex: number) => {
    try {
      const contentToSpeak = `第 ${stepIndex + 1} 步：${stepText}`;
      speak(contentToSpeak);
    } catch (e) {
      console.error("Speech error", e);
    }
  }, [speak]);

  useEffect(() => {
    const id = Number(recipeId);
    if (!Number.isInteger(id) || id <= 0) {
      setRecipeError("菜谱编号无效，请从菜谱详情重新开始烹饪。");
      setRecipeLoading(false);
      return;
    }
    let active = true;
    setRecipeLoading(true);
    progressRef.current = emptyCookingProgress();
    startedRecommendation.current = null;
    setProgress(progressRef.current);
    setProgressStorage(null);
    setProgressNotice("");
    setResumedStep(null);
    setViewMode("hero");
    setFinishError("");
    setProductionConflict("");
    setActualConsumptionAmounts({});
    setInventoryConsumptionMode("estimated");
    setShowFinishModal(false);
    setRecipeError("");
    const generation = user?.id ? getPrivateStorageGeneration(user.id) : 0;
    void Promise.all([recipesApi.detail(id, authFetch), queueItemId ? cookingQueueApi.list(authFetch) : Promise.resolve([])]).then(async ([latestRecipe, queue]) => {
      if (!active) return;
      const queued = queueItemId ? queue.find(item => item.id === queueItemId && item.recipeId === id) : null;
      if (queueItemId && !queued) throw new Error("队列项目已变化，请返回队列重新开始");
      setQueueContext(queued ?? null);
      if (latestRecipe.source === "private_import") setAutoSpeechEnabled(false);
      const defaultServings = queued?.plannedServings ?? recipeDefaultServings(latestRecipe) ?? (latestRecipe.source === "private_import" ? undefined : 1);
      setEatenServings("0");
      const parsedSteps: CookingStep[] = (latestRecipe.steps || []).map((s: string) => ({
        text: s,
        duration: latestRecipe.source === "private_import" ? undefined : exactStepSeconds(s),
      }));
      if (!parsedSteps.length || !latestRecipe.ingredients?.length) throw new Error("菜谱步骤或食材不完整");
      const materials = queued ? queued.ingredients : latestRecipe.ingredients;
      if (!materials.length) throw new Error("队列备料信息不完整，请返回队列重新核对。");
      const steps = parsedSteps.map(step => step.text);
      let restored = emptyCookingProgress();
      let storageReadFailed = false;
      if (user?.id) {
        try { restored = await readCookingProgress(taskKey, user.id, generation, steps); }
        catch { storageReadFailed = true; }
      }
      if (!active) return;
      if (user?.id && !queueItemId) {
        const source = restored.recommendationStart ?? readCookingRecommendationStart({ requestId: sourceRequest, scoringVersion: sourceVersion, key: sourceKey });
        if (source) {
          restored = { ...restored, recommendationStart: source };
          startedRecommendation.current = sendRecommendationStart(id, source);
        }
      }
      const prepared = resolvePreparedNames(materials, queued?.preparedIngredientNames ?? []);
      const incoming = new Set<string>(JSON.parse(initialPreparedSignature));
      const restoredKeys = restored.checkedIngredientKeys !== undefined ? new Set(restored.checkedIngredientKeys) : null;
      const actualKeys = materials.flatMap((item, index) => {
        const key = cookingIngredientKey(item, index);
        return (restoredKeys ? restoredKeys.has(key) : prepared.has(item.name) || incoming.has(key)) ? [key] : [];
      });
      restored = { ...restored, checkedIngredientKeys: actualKeys, producedServings: restored.producedServings ?? defaultServings };
      setProducedServings(String(restored.producedServings ?? ""));
      progressRef.current = restored;
      setProgress(restored);
      setProgressStorage(storageReadFailed ? null : { generation, steps });
      if (user?.id && !queueItemId && !storageReadFailed) {
        void persistCookingProgress(taskKey, user.id, generation, steps, restored, latestRecipe.title, true).catch(() => {
          if (active) setProgressNotice("本机进度保存失败，可在此页继续做饭。");
        });
      }
      if (storageReadFailed) setProgressNotice("上次进度暂时读不到，本次只保留在当前页面。");
      if (restored.step > 0 || restored.completed.length) setResumedStep(restored.step + 1);
      setLoadedVoiceScopeKey(voiceScopeKey);
      setRecipe(latestRecipe);
      setCookingSteps(parsedSteps);
      setIngredients(materials.map((item,index) => ({ ...item, checked: actualKeys.includes(cookingIngredientKey(item,index)) })));

    }).catch((error) => {
      if (!active) return;
      setRecipe(null);
      setCookingSteps([]);
      setIngredients([]);
      setRecipeError(error instanceof Error ? error.message : "菜谱读取失败");
    }).finally(() => { if (active) setRecipeLoading(false); });
    return () => { active = false; };
  }, [recipeId, queueItemId, authFetch, voiceScopeKey, taskKey, user?.id, sourceRequest, sourceVersion, sourceKey, sendRecommendationStart, initialPreparedSignature]);

  // Speech preferences never mutate the task timer.
  useEffect(() => {
    if (loadedVoiceScopeKey === voiceScopeKey && autoSpeechEnabled && cookingSteps[currentStep]) speakStep(cookingSteps[currentStep].text, currentStep);
  }, [currentStep, autoSpeechEnabled, cookingSteps, speakStep, loadedVoiceScopeKey, voiceScopeKey]);

  const controlVoiceTimer = (action?: string, seconds = 0) => {
    if (action === "PAUSE_TIMER") {
      setIsTimerRunning(false);
      return "计时已暂停";
    }
    if (action === "START_TIMER") {
      setIsTimerRunning(true, currentStep);
      return "计时已开始";
    }
    if (action === "ADD_TIMER" && Number.isSafeInteger(seconds) && seconds > 0) {
      setTimerSeconds((value) => value + seconds);
      return `已增加 ${Math.round(seconds / 60)} 分钟`;
    }
    return "未执行未知语音指令";
  };

  const requestScreenConfirmation = (message: string) => {
    void stopVoiceOutput();
    Alert.alert("需要屏幕确认", message);
    setVoiceHudState({ visible: true, type: "notice", aiText: message });
  };

  // 🎙️ Execute Direct Voice Command from HUD
  const executeDirectVoiceCommand = async (commandText: string) => {
    const text = commandText.trim();
    if (!text || !isVoiceScopeCurrent() || recipeLoading || loadedVoiceScopeKey !== voiceScopeKey) return;
    const generation = ++voiceGeneration.current;
    const isCurrent = () => isVoiceScopeCurrent() && voiceGeneration.current === generation;

    if (voiceHudTimerRef.current) clearTimeout(voiceHudTimerRef.current);
    setVoiceHudState({
      visible: true,
      type: "processing",
      userText: text,
    });

    try {
      const data = await aiApi.voiceCommand<{ type: string; action?: string; seconds?: number; answerText?: string; run?: CookingAgentRun }>(
        authFetch,
        {
          speechText: text,
          sessionId: cookingChatSessionId,
          currentStep,
          recipeTitle: title || "当前菜品",
          recipeSteps: cookingSteps.map((s) => s.text),
          recipeIngredients: ingredients.map((i) => `${i.name} ${i.amount}`),
          voiceHistory: voiceConversation,
        }
      );

      if (!isCurrent()) return;
      if (data.type === "CONFIRMATION_REQUIRED") {
        requestScreenConfirmation(data.answerText || "未执行修改。请在对应页面手动确认。");
        return;
      }
      if (data.type === "CONTROL") {
        let actionDoneText = "已完成语音控制";
        if (data.action === "NEXT_STEP") {
          if (currentStep < cookingSteps.length - 1) {
            handleNextStep();
            actionDoneText = "已为您切换至下一步";
          } else {
            actionDoneText = "已是最后一步步骤";
          }
        } else if (data.action === "PREV_STEP") {
          if (currentStep > 0) {
            handlePrevStep();
            actionDoneText = "已为您返回上一步";
          }
        } else if (data.action === "TOGGLE_TIMER") {
          setIsTimerRunning((prev) => !prev, currentStep);
          actionDoneText = isTimerRunning ? "已为您暂停计时" : "已为您开启计时";
        } else actionDoneText = controlVoiceTimer(data.action, data.seconds);

        setVoiceHudState({
          visible: true,
          type: "result",
          userText: text,
          actionDoneText,
        });

        speak(actionDoneText);
      } else {
        const completedRun = data.run ? await waitForAgentRun(authFetch, data.run) : undefined;
        if (!isCurrent()) return;
        const reply = completedRun?.reply || data.answerText || completedRun?.error?.message || "已为您提供下厨解答";
        setVoiceConversation((previous) => [
          ...previous,
          { question: text, answer: reply },
        ].slice(-3));
        setVoiceHudState({
          visible: true,
          type: "result",
          userText: text,
          aiText: reply,
        });

        speak(reply, true);
      }

      // Keep the floating answer available while the user is cooking, then dismiss it.
      voiceHudTimerRef.current = setTimeout(() => {
        if (!isCurrent()) return;
        setVoiceHudState((prev) => ({ ...prev, visible: false }));
      }, data.type === "CONTROL" ? 4000 : 30000);
    } catch (error) {
      if (!isCurrent()) return;
      setVoiceHudState({
        visible: true,
        type: "result",
        userText: text,
        aiText: error instanceof Error ? error.message : "处理语音指令失败，请稍后重试",
      });
    }
  };

  // 🎙️ Voice Recorder Integration
  const {
    isRecording: isVoiceRecording,
    isTranscribing: isVoiceTranscribing,
    toggleRecording: toggleVoiceRecording,
    stopRecording: stopVoiceRecording,
    discardRecording: discardVoiceRecording,
  } = useVoiceRecorder({
    focused,
    onDiscard: (reason) => {
      voiceGeneration.current += 1;
      setVoiceHudState(reason === "offline"
        ? { visible: true, type: "notice", aiText: "网络中断，本轮录音已取消，请联网后手动重试" }
        : { visible: false, type: "listening" });
      if (voiceHudTimerRef.current) clearTimeout(voiceHudTimerRef.current);
      voiceHudTimerRef.current = null;
      void stopVoiceOutput();
    },
    scopeKey: voiceScopeKey,
    onSpeechResult: (recognizedText) => {
      if (isVoiceScopeCurrent() && recognizedText) {
        setVoiceHudState({
          visible: true,
          type: "listening",
          userText: recognizedText,
        });
      }
    },
    onSpeechFinal: (finalText) => {
      if (finalText) {
        void executeDirectVoiceCommand(finalText);
      }
    },
    onSpeechEmpty: () => {
      if (!isVoiceScopeCurrent()) return;
      setVoiceHudState({
        visible: true,
        type: "result",
        aiText: "未能清晰识别到您的语音，请再试一次。",
      });
    },
  });

  const realtimeVoice = useRealtimeCookingVoice({
    focused,
    scopeKey: voiceScopeKey,
    recipeId: Number(recipeId) || 0,
    currentStep,
    timerSeconds,
    timerRunning: isTimerRunning,
    recipeSteps: cookingSteps.map((step) => step.text),
    recipeIngredients: ingredients.map((ingredient) => `${ingredient.name} ${ingredient.amount}`),
    onTranscript: (text) => {
      voiceGeneration.current += 1;
      setVoiceHudState({ visible: true, type: "listening", userText: text });
    },
    onStopOutput: () => { voiceGeneration.current += 1; void stopVoiceOutput(); },
    onBargeIn: () => {
      void stopVoiceOutput();
      setVoiceHudState((previous) => ({ ...previous, visible: true, type: "listening", aiText: undefined }));
    },
    onControl: (action, seconds) => {
      let message = "已完成语音控制";
      if (action === "NEXT_STEP") {
        moveToStep(Math.min(currentStep + 1, cookingSteps.length - 1), true);
        message = currentStep < cookingSteps.length - 1 ? "已切换至下一步" : "已经是最后一步";
      } else if (action === "PREV_STEP") {
        moveToStep(Math.max(0, currentStep - 1));
        message = currentStep > 0 ? "已返回上一步" : "已经是第一步";
      } else message = controlVoiceTimer(action, seconds);
      setVoiceHudState({ visible: true, type: "result", actionDoneText: message });
      if (autoSpeechEnabled) speak(message);
    },
    onAnswerDelta: (text, delta, turnId) => {
      setVoiceHudState((previous) => ({ ...previous, visible: true, type: "result", aiText: text }));
      if (autoSpeechEnabled) void enqueueVoiceOutput(authFetch, delta, { streamId: turnId, userId: user?.id, sensitive: true })
        .then((source) => { if (source) setVoiceSource(source); })
        .catch(() => setVoiceSource("system"));
    },
    onAnswer: (text, streamed) => {
      setVoiceHudState((previous) => ({ ...previous, visible: true, type: "result", aiText: text }));
      if (autoSpeechEnabled && !streamed) speak(text, true);
    },
    onConfirmationRequired: requestScreenConfirmation,
    onError: (message) => setVoiceHudState({ visible: true, type: "notice", aiText: message }),
  });

  // 🎙️ Direct Voice Mic Handler (点击底栏麦克风直接唤起/停止半透明 HUD 卡片与麦克风)
  const handleToggleDirectMic = () => {
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch {}

    if (realtimeVoice.active) {
      setVoiceHudState({ visible: false, type: "listening" });
      void realtimeVoice.stop();
      return;
    }
    if (isVoiceRecording && !isVoiceTranscribing) {
      stopVoiceRecording();
      return;
    }

    const beginListening = () => {
      if (!focused || !isVoiceScopeCurrent()) return;
      // Retire both the pending transcription and any command it already submitted.
      if (realtimeVoice.supported) discardVoiceRecording();
      voiceGeneration.current += 1;
      if (voiceHudTimerRef.current) clearTimeout(voiceHudTimerRef.current);
      setVoiceHudState({ visible: true, type: "listening" });
      if (realtimeVoice.supported) void realtimeVoice.start();
      else toggleVoiceRecording();
    };
    if (realtimeVoice.supported) {
      const processing = Platform.OS === "web"
        ? "浏览器可能将音频发送给其语音识别服务，识别结果会发送给食光烙记。"
        : "录音片段会发送给食光烙记进行转写，原始音频不长期保存。";
      const disclosure = `持续语音仅在做饭页面前台监听，静音或离开页面会停止监听。${processing}是否开启？`;
      if (Platform.OS === "web" && typeof window !== "undefined") {
        if (window.confirm(disclosure)) beginListening();
      } else {
        Alert.alert("开启连续语音", disclosure, [
          { text: "取消", style: "cancel" },
          { text: "开启", onPress: beginListening },
        ]);
      }
      return;
    }
    beginListening();
  };
  const connectingVoice = realtimeVoice.state === "connecting";

  const formatTime = (seconds: number): string => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  const formatDurationText = (seconds: number): string => {
    if (seconds >= 60) {
      const mins = Math.floor(seconds / 60);
      const remainingSecs = seconds % 60;
      return remainingSecs > 0 ? `${mins}分${remainingSecs}秒` : `${mins}分钟`;
    }
    return `${seconds}秒`;
  };

  const handleStartPauseTimer = () => {
    if (!timer.ready || (!isTimerRunning && timerMode === "countdown" && timerSeconds <= 0)) return;
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {}
    setIsTimerRunning((prev) => !prev, currentStep);
  };

  const guardTimerChange = (action: () => void) => {
    if (!isTimerRunning) { action(); return; }
    if (Platform.OS === "web") { if (typeof window !== "undefined" && window.confirm("当前计时仍在运行，确认停止并替换？")) action(); }
    else Alert.alert("计时仍在运行", "确认停止当前计时并替换？", [{text:"保留",style:"cancel"},{text:"确认替换",onPress:action}]);
  };
  const handleResetTimer = () => {
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch {}
    guardTimerChange(() => configureTimer(timerMode, 0));
  };

  const handleAddMinutes = (mins: number) => {
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {}
    if (!isTimerRunning && timerMode === "countdown" && timerSeconds === 0 && mins > 0) configureTimer("countdown", mins * 60, false, currentStep);
    else setTimerSeconds((prev) => Math.max(0,prev + mins * 60));
  };

  const toggleTimerMode = () => {
    const nextMode = timerMode === "countdown" ? "stopwatch" : "countdown";
    guardTimerChange(() => configureTimer(nextMode, 0));
  };

  const moveToStep = (step: number, completeCurrent = false) => {
    if (recipeLoading || loadedVoiceScopeKey !== voiceScopeKey || !cookingSteps[step]) return;
    const old = progressRef.current;
    const next = { ...old, step, completed: completeCurrent && !old.completed.includes(old.step) ? [...old.completed, old.step] : old.completed };
    progressRef.current = next;
    setProgress(next);
    setResumedStep(null);
    if (!user?.id || !progressStorage) return;
    void persistCookingProgress(taskKey, user.id, progressStorage.generation, progressStorage.steps, next, title)
      .then(saved => { if (saved && isVoiceScopeCurrent()) setProgressNotice(""); })
      .catch(() => { if (isVoiceScopeCurrent()) setProgressNotice("进度保存失败。请切换步骤后重试，或记下当前步骤。"); });
  };

  const handlePrevStep = () => {
    if (currentStep > 0) {
      try {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      } catch {}
      moveToStep(currentStep - 1);
    }
  };

  const handleNextStep = () => {
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    } catch {}

    moveToStep(Math.min(currentStep + 1, cookingSteps.length - 1), true);
    if (currentStep === cookingSteps.length - 1) {
      // Last step completed! Open Finish Modal
      try {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch {}
      setFinishError("");
      setShowFinishModal(true);
    }
  };

  const persistIngredientSelection = (nextIngredients: typeof ingredients) => {
    const next = { ...progressRef.current, checkedIngredientKeys: nextIngredients.flatMap((item,index) => item.checked ? [cookingIngredientKey(item,index)] : []) };
    progressRef.current = next; setProgress(next); setIngredients(nextIngredients);
    if (user?.id && progressStorage) void persistCookingProgress(taskKey,user.id,progressStorage.generation,progressStorage.steps,next,title).catch(() => setProgressNotice("备料勾选保存失败，本次仍可继续。"));
  };
  const handleCheckIngredient = (index: number) => {
    try {
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    } catch {}
    setFinishError("");
    persistIngredientSelection(ingredients.map((item,i) => i === index ? { ...item, checked: !item.checked } : item));
  };

  const handleToggleSelectAllIngredients = () => {
    const allChecked = ingredients.every((i) => i.checked);
    setFinishError("");
    persistIngredientSelection(ingredients.map(i => ({ ...i, checked: !allChecked })));
  };

  const getMealType = () => {
    const hour = new Date().getHours();
    return hour < 10 ? "早餐" : hour < 15 ? "午餐" : hour < 21 ? "晚餐" : "加餐";
  };

  const buildInventoryConsumptions = async () => {
    // The same ingredient can occur in several recipe groups with different amounts.
    const selected = ingredients.flatMap((item, index) => item.checked ? [{
      name: item.name,
      amount: inventoryConsumptionMode === "actual" ? actualConsumptionAmounts[index] ?? item.amount : item.amount,
    }] : []);
    if (!selected.length) throw new Error("请返回备料清单，勾选本次实际使用的食材。");
    if (inventoryConsumptionMode === "all") {
      const inventory = await inventoryApi.list(authFetch);
      // Whole-batch consumption must not match other foods by substring.
      const names = new Set(selected.map(item => item.name.trim()).filter(Boolean));
      return inventory
        .filter(item => item.is_available && names.has(item.food_name.trim()))
        .map(item => ({ item_id: item.id, version: item.version, mode: "all" as const }));
    }

    const { requests, unknown } = ingredientConsumptionRequests(selected);
    if (unknown.length) throw new Error(`用量无法换算：${unknown.join("、")}。请填写明确数值和单位，或确认实际整项用完后选择“整项用完”。`);
    const preview = await inventoryApi.consumptionPreview(authFetch, requests);
    const warnings = inventoryPreviewWarnings(preview);
    if (warnings.length) throw new Error(`库存不足或单位不可换算：${warnings.join("、")}`);
    return combineInventoryDeductions(preview.items.flatMap((item) => item.deductions));
  };

  const finishCooking = async (consumeInventory: boolean) => {
    if (isCompleting || receipt) return;
    Keyboard.dismiss();
    const pending = completion.pending;
    const matchingTask = !pending || (pending.recipe_id === Number(recipeId) && (pending.production?.queue_item_id ?? null) === (queueItemId ?? null));
    const generation = user?.id ? getPrivateStorageGeneration(user.id) : 0;
    try {
      setIsCompleting(true);
      setFinishError("");
      const result = await completion.submit(async () => {
        if (completion.pending) throw new Error("原制作记录已变化，请重新打开页面核对。");
        if (!producedServings.trim() || !eatenServings.trim()) {
          throw new Error("请填写制作和食用份数，暂时不吃请填 0。");
        }
        if (Number(eatenServings) > Number(producedServings)) {
          throw new Error("食用份量不能超过制作份量。");
        }
        if (!isValidCookingMinutes(reportedMinutes)) {
          setShowDetails(true);
          throw new Error(cookingMinutesError);
        }
        const inventoryConsumptions = consumeInventory ? await buildInventoryConsumptions() : [];
        if (consumeInventory && !inventoryConsumptions.length) {
          throw new Error("没有匹配到已勾选的库存食材，请核对备料清单和库存。");
        }
        const nutritionNumber = (value: unknown) => {
          if (value == null || value === "") return null;
          const parsed = Number(value);
          return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
        };

        const source = progressRef.current.recommendationStart;
        // Attribution is optional; telemetry latency must not block recording a meal.
        let eventId: string | undefined;
        if (!queueItemId && source) {
          let deadline: ReturnType<typeof setTimeout> | number | undefined;
          try {
            eventId = await Promise.race([
              (startedRecommendation.current ?? Promise.resolve(undefined))
                .then(event => event ?? sendRecommendationStart(Number(recipeId), source)),
              new Promise<undefined>(resolve => { deadline = setTimeout(resolve, 900); }),
            ]);
          } finally {
            if (deadline !== undefined) clearTimeout(deadline);
          }
        }
        return {
          idempotency_key: `cook-${Crypto.randomUUID()}`,
          ...(eventId ? { recommendation_start_event_id: eventId } : {}),
          recipe_id:
            Number.isInteger(Number(recipeId)) && Number(recipeId) > 0
              ? Number(recipeId)
              : null,
          inventory_item_ids: [],
          inventory_consumptions: inventoryConsumptions,
          production: mealProductionSchema.parse({
            food_name: title || "自制餐食",
            ...(queueContext?.plannedDate ? { planned_date: queueContext.plannedDate } : {}),
            reported_cooking_minutes: reportedMinutes.trim() ? Number(reportedMinutes) : null,
            produced_servings: Number(producedServings), eaten_servings: Number(eatenServings),
            meal_type: getMealType(), eaten_at: toLocalDateKey(), eaten_time: toLocalTimeKey(),
            // Existing recipe nutrition has no verified serving basis for a multi-serving batch.
            nutrition_per_serving: Number(producedServings) === 1 ? {
              calories: nutritionNumber(calories), protein: nutritionNumber(protein), carbs: nutritionNumber(carbs), fat: nutritionNumber(fat),
            } : {},
            ...(queueItemId && (queueContext?.version || queueVersion) ? { queue_item_id: queueItemId, queue_version: queueContext?.version ?? Number(queueVersion) } : {}),
          }),
        };
      });
      if (!result) return;
      if (matchingTask) {
        timer.finish();
        if (user?.id) {
          void persistCookingProgress(taskKey, user.id, generation, [], null).catch(() => {
            if (isVoiceScopeCurrent()) setProgressNotice("料理已保存，但本机进度清理失败。");
          });
        }
      }

      setSavedReceipt({ scope: voiceScopeKey, result });
      setShowFinishModal(false);
    } catch (error) {
      if (error instanceof ApiError && error.code === "COOKING_PRODUCTION_CONFLICT") {
        setProductionConflict(error.message);
        return;
      }
      setFinishError(error instanceof Error && error.name === "ZodError"
        ? "请核对份数，制作份数应大于 0，食用份数可以为 0，最多保留六位小数。"
        : error instanceof Error ? error.message : "无法确认制作结果，请重试。");
    } finally {
      setIsCompleting(false);
    }
  };

  const remainingServings = receipt?.prepared_meal?.remaining_servings ?? 0;
  const savedRecord = receipt?.diet_record;
  const openSavedRecord = () => {
    if (savedRecord) router.replace("/recipes", { section: "records", view_date: savedRecord.recorded_at, view_record_id: savedRecord.id });
  };
  const openPreparedMeals = () => router.replace("/prepared-meals");
  const continueQueue = () => router.replace("/cooking-queue");
  const openReceiptDestination = fromQueue ? continueQueue : remainingServings > 0
    ? openPreparedMeals : savedRecord ? openSavedRecord : () => router.back();

  const handleSendChat = async () => {
    if (!chatInput.trim()) return;

    const userMessage: ChatMessage = {
      id: Date.now().toString(),
      role: "user",
      content: chatInput,
      timestamp: new Date(),
    };

    setChatMessages((prev) => [...prev, userMessage]);
    setChatInput("");
    setIsAILoading(true);

    try {
      const currentDish = title || "这道菜";
      const currentStepText = cookingSteps[currentStep]?.text || "准备中";

      const data = await aiApi.chat<{ reply?: string; responseTimeMs?: number; run: CookingAgentRun }>(authFetch, {
        source: "cooking",
        sessionId: cookingChatSessionId,
        messages: [
          {
            role: "user",
            content: `【当前烹饪状态】菜品：${currentDish}；步骤 ${currentStep + 1}：${currentStepText}`,
          },
          ...chatMessages.slice(-46).map((message) => ({ role: message.role, content: message.content })),
          { role: "user", content: chatInput.trim() },
        ],
      });
      const completedRun = await waitForAgentRun(authFetch, data.run);

      const assistantMessage: ChatMessage = {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        content: completedRun.reply || data.reply || completedRun.error?.message || "抱歉，我暂时无法回答这个问题。",
        timestamp: new Date(),
        responseTimeMs: completedRun.durationMs ?? data.responseTimeMs,
      };

      setChatMessages((prev) => [...prev, assistantMessage]);
    } catch (error) {
      const errorMessage: ChatMessage = {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        content: error instanceof Error ? error.message : "AI 对话请求失败，请稍后重试",
        timestamp: new Date(),
      };
      setChatMessages((prev) => [...prev, errorMessage]);
    } finally {
      setIsAILoading(false);
    }
  };

  const completedCount = progress.completed.length;
  const progressPercent =
    cookingSteps.length > 0 ? (completedCount / cookingSteps.length) * 100 : 0;
  const checkedIngredientsCount = ingredients.filter((i) => i.checked).length;
  const actionTag = getStepActionTag(cookingSteps[currentStep]?.text || "");
  const targetStepDuration = cookingSteps[currentStep]?.duration;
  const relatedIngredients = stepIngredientIndexes(cookingSteps[currentStep]?.text || "", ingredients);
  const activeTimerFromOtherStep = timer.ready && (isTimerRunning || timerSeconds > 0) && timerOriginStep !== undefined && timerOriginStep !== currentStep && Boolean(cookingSteps[timerOriginStep]);

  const ingredientRows = (editing: boolean) => ingredients.map((item, index) => {
    const editAmount = editing && item.checked && inventoryConsumptionMode === "actual";
    return (
      <View key={index} className="flex-row items-center border-b border-line">
        <TouchableOpacity
          accessibilityRole="checkbox"
          accessibilityLabel={`${item.name} ${item.amount}`}
          accessibilityState={{ checked: item.checked }}
          onPress={() => handleCheckIngredient(index)}
          className="min-h-12 flex-1 flex-row items-center gap-3 py-2"
        >
          <View className={`h-5 w-5 rounded-md border items-center justify-center ${item.checked ? "border-brand bg-brand-fill" : "border-line bg-surface"}`}>
            {item.checked && <FontAwesome6 name="check" size={11} colorClassName="accent-on-brand" />}
          </View>
          <Text className={`flex-1 text-sm font-semibold ${item.checked ? "text-brand-strong" : "text-ink"}`}>{item.name}</Text>
          {!editAmount && <Text className="text-sm text-copy-muted">{item.amount || "用量未标注"}</Text>}
        </TouchableOpacity>
        {editAmount && (
          <TextInput
            accessibilityLabel={`${item.name}实际用量`}
            value={actualConsumptionAmounts[index] ?? item.amount}
            onChangeText={value => {
              setActualConsumptionAmounts(current => ({ ...current, [index]: value }));
              setFinishError("");
            }}
            placeholder="如 200g"
            placeholderTextColorClassName="accent-copy-muted"
            className="my-1 min-h-11 w-24 rounded-xl border border-line bg-surface px-3 text-right text-sm text-brand"
          />
        )}
      </View>
    );
  });

  const receiptContent = receipt && (
    <View className="w-full gap-3">
      <Text accessibilityRole="header" className="text-2xl font-black text-ink">做完这一餐</Text>
      <Text className="text-sm font-semibold text-brand">{receipt.repeated ? "已找回原制作记录" : "制作已保存"}</Text>
      <View className="gap-2 rounded-2xl bg-background-secondary p-4">
        <Text className="text-ink">{remainingServings > 0 ? remainingServings + " 份待吃" : "没有剩余"}</Text>
        <Text className="text-ink">{savedRecord ? "已记入饮食：" + savedRecord.amount : "这次没吃，未新增饮食记录"}</Text>
        <Text className="text-copy-muted">{receipt.consumed_inventory_item_ids.length
          ? "已扣减 " + receipt.consumed_inventory_item_ids.length + " 项库存食材" : "未扣库存"}</Text>
      </View>
      {!!receipt.prepared_meal?.id && <TouchableOpacity accessibilityRole="button" accessibilityLabel="晒饭" onPress={() => router.replace("/post-create", { source: "meal:" + receipt.prepared_meal?.id })} className="items-center rounded-2xl bg-brand-soft p-4"><Text className="font-bold text-brand">晒饭</Text></TouchableOpacity>}
      <TouchableOpacity accessibilityRole="button" onPress={openReceiptDestination} className="items-center rounded-2xl bg-brand-fill p-4">
        <Text className="font-bold text-white">{fromQueue ? "继续下一道" : remainingServings > 0
          ? "查看待吃餐" : savedRecord ? "查看饮食记录" : "完成"}</Text>
      </TouchableOpacity>
      {fromQueue && remainingServings > 0 && (
        <TouchableOpacity accessibilityRole="button" onPress={openPreparedMeals} className="items-center p-3">
          <Text className="font-semibold text-brand">查看待吃餐</Text>
        </TouchableOpacity>
      )}
      {savedRecord && (fromQueue || remainingServings > 0) && (
        <TouchableOpacity accessibilityRole="button" onPress={openSavedRecord} className="items-center p-3">
          <Text className="font-semibold text-brand">查看饮食记录</Text>
        </TouchableOpacity>
      )}
    </View>
  );

  const pendingNotice = completion.pending && (
    <View className="gap-3 rounded-xl bg-warm-soft p-4">
      <Text className="text-ink">上次「{completion.pending.production?.food_name}」制作尚未确认。制作 {completion.pending.production?.produced_servings} 份，食用 {completion.pending.production?.eaten_servings} 份。重试会保留原日期和库存操作。</Text>
      {!!finishError && <Text accessibilityRole="alert" className="text-critical">{finishError}</Text>}
      <TouchableOpacity disabled={isCompleting} onPress={() => void finishCooking(false)} className="min-h-11 justify-center">
        <Text className="font-bold text-brand">{isCompleting ? "正在确认…" : "重试原制作记录"}</Text>
      </TouchableOpacity>
    </View>
  );

  if (recipeLoading) {
    return <Screen><View className="flex-1 items-center justify-center"><ActivityIndicator size="large" colorClassName="accent-brand" /><Text className="mt-3 text-sm text-copy-muted">正在读取最新菜谱…</Text></View></Screen>;
  }
  if (!recipe || recipeError) {
    // A committed request disappears from the active queue even if the response was lost.
    return (
      <Screen>
        <ScrollView contentContainerClassName="grow justify-center gap-4 px-6 py-8">
          {receiptContent || pendingNotice || (
            <View className="items-center gap-3">
              <FontAwesome6 name="triangle-exclamation" size={28} colorClassName="accent-critical" />
              <Text className="text-base font-black text-ink">无法开始烹饪</Text>
              <Text className="text-center text-sm text-copy-muted">{recipeError || "菜谱暂不可用"}</Text>
              {!!(completion.error || finishError) && <Text accessibilityRole="alert" className="text-critical">{completion.error || finishError}</Text>}
            </View>
          )}
          {!receipt && <TouchableOpacity disabled={isCompleting} onPress={() => router.back()} className="items-center rounded-2xl bg-brand-fill p-4">
            <Text className="font-bold text-white">{fromQueue ? "返回队列" : "返回菜谱"}</Text>
          </TouchableOpacity>}
        </ScrollView>
      </Screen>
    );
  }

  return (
    <Screen safeAreaEdges={['left', 'right', 'bottom']} className="flex-1 bg-background-secondary relative">
      {!showFinishModal && pendingNotice}
      {progressNotice ? <Text className="px-5 py-2 text-sm text-critical">{progressNotice}</Text> : null}
      {completion.error ? <Text className="text-danger p-4">{completion.error}</Text> : null}
      {/* 🌿 Minimalist Ultra-Clean Top Header (极致清爽顶栏) */}
      <View
        style={{ paddingTop: Math.max(insets.top, 12) + 4 }}
        className="bg-background pb-3 px-4 relative flex-row items-center justify-between"
      >
        {/* Back Button */}
        <TouchableOpacity
          onPress={() => {
            const doExit = () => {
              void realtimeVoice.stop();
              discardVoiceRecording();
              void stopVoiceOutput();
              if (router.canGoBack()) {
                router.back();
              } else {
                router.replace("/(tabs)");
              }
            };

            if (Platform.OS === "web") {
              if (typeof window !== "undefined" && window.confirm("离开做饭模式？重新打开这道菜可继续，已启动的计时不会暂停。")) {
                doExit();
              }
            } else {
              Alert.alert("退出做饭模式", "离开做饭模式？重新打开这道菜可继续，已启动的计时不会暂停。", [
                { text: "取消", style: "cancel" },
                { text: "离开", onPress: doExit },
              ]);
            }
          }}
          accessibilityLabel="返回菜谱" className="w-11 h-11 rounded-full bg-surface border border-line items-center justify-center active:bg-background-secondary"
        >
          <FontAwesome6 name="chevron-left" size={14} colorClassName="accent-ink" />
        </TouchableOpacity>

        {/* Center: Title + Step Badge */}
        <View className="flex-1 items-center mx-2">
          <Text className="text-ink text-base font-black tracking-wide" numberOfLines={1}>
            {title || "做饭模式"}
          </Text>
          {resumedStep !== null ? <Text className="text-xs text-brand">已恢复到第 {resumedStep} 步</Text> : null}
          <Text className="text-brand text-[11px] font-bold mt-0.5">
            第 {currentStep + 1}/{cookingSteps.length || 1} 步 · {producedServings.trim() ? `${producedServings.trim()} 份` : "份数待确认"}
          </Text>
        </View>

        {/* Right Clean Action Controls (2 icons only) */}
        <View className="flex-row items-center gap-2">
          {/* TTS Speech Mute/Unmute */}
          <TouchableOpacity
            onPress={() => {
              const nextState = !autoSpeechEnabled;
              setAutoSpeechEnabled(nextState);
              if (nextState && cookingSteps[currentStep]) {
                speakStep(cookingSteps[currentStep].text, currentStep);
              }
            }}
            className={`w-9 h-9 rounded-full items-center justify-center border ${
              autoSpeechEnabled
                ? "bg-brand-soft border-brand/20"
                : "bg-background-secondary border-line"
            }`}
          >
            <FontAwesome6
              name={autoSpeechEnabled ? "volume-high" : "volume-xmark"}
              size={13}
              colorClassName={autoSpeechEnabled ? "accent-brand" : "accent-copy-muted"}
            />
          </TouchableOpacity>

          {/* Timeline Switcher */}
          <TouchableOpacity
            onPress={() => setViewMode((prev) => (prev === "hero" ? "timeline" : "hero"))}
            className={`w-9 h-9 rounded-full items-center justify-center border ${
              viewMode === "timeline"
                ? "bg-brand-fill border-brand"
                : "bg-background-secondary border-line"
            }`}
          >
            <FontAwesome6
              name={viewMode === "hero" ? "list-ul" : "layer-group"}
              size={13}
              colorClassName={viewMode === "timeline" ? "accent-on-brand" : "accent-ink"}
            />
          </TouchableOpacity>
        </View>

        {/* Flush 3px Progress Line attached to header bottom */}
        <View className="hidden">
          <View
            className="h-full bg-brand-fill"
            style={{ width: `${progressPercent}%` }}
          />
        </View>
      </View>

      <View className="px-4 pb-2 flex-row items-center gap-2">
        <View className="flex-row rounded-full bg-warm-soft p-1">
          {(["hero","timeline"] as const).map(mode => <TouchableOpacity key={mode} accessibilityRole="button" onPress={() => setViewMode(mode)} className={"min-h-10 justify-center rounded-full px-4 "+(viewMode === mode ? "bg-brand-fill" : "")}><Text className={"font-bold "+(viewMode===mode ? "text-white" : "text-copy-muted")}>{mode==="hero" ? "灶台" : "全览"}</Text></TouchableOpacity>)}
        </View>
        <View className="flex-1" />
        <TouchableOpacity accessibilityRole="button" onPress={() => setFarText(value => !value)} className={"min-h-11 justify-center rounded-full border px-3 "+(farText ? "border-brand bg-brand-soft" : "border-line bg-surface")}><Text className="text-xs font-bold text-ink">远距大字</Text></TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" onPress={() => setShowIngredientsDrawer(true)} className="min-h-11 justify-center rounded-full border border-line bg-surface px-3"><Text className="text-xs font-bold text-ink">备料单</Text></TouchableOpacity>
      </View>
      <View className="mx-4 mb-3 flex-row gap-1.5">{cookingSteps.map((_,index) => <TouchableOpacity key={index} accessibilityLabel={"跳转第 "+(index+1)+" 步"} onPress={() => {moveToStep(index);setViewMode("hero");}} className="flex-1 py-1"><View className={"h-1.5 rounded-full "+(index===currentStep ? "bg-brand-fill" : progress.completed.includes(index) ? "bg-brand/50" : "bg-line")} /></TouchableOpacity>)}</View>
      {activeTimerFromOtherStep && <TouchableOpacity accessibilityRole="button" onPress={() => {moveToStep(timerOriginStep!);setViewMode("hero")}} className="mx-4 mb-2 min-h-11 flex-row items-center justify-between rounded-2xl bg-brand-fill px-4"><Text className="flex-1 text-sm font-bold text-white">第 {timerOriginStep!+1} 步 · {isTimerRunning?"计时中":"计时已暂停"}</Text><Text className="font-black text-white">{formatTime(timerSeconds)}{"\u3000"}查看 ›</Text></TouchableOpacity>}
      <ScrollView className="flex-1 px-4" contentContainerStyle={{flexGrow:1,paddingBottom:12}} showsVerticalScrollIndicator={false}>
        <KitchenwareSafetyHints recipeId={Number(recipeId)} />
        {viewMode === "hero" ? (
          <View className="flex-1 gap-2">
            {cookingSteps.length > 0 && <View className="flex-1 rounded-[26px] border border-line bg-surface p-4">
              <Text pointerEvents="none" className="absolute right-4 top-0 text-[72px] font-black text-brand-soft">{String(currentStep+1).padStart(2,"0")}</Text>
              <View className="mb-3 flex-row flex-wrap items-center gap-2">
                <Text className="rounded-full bg-brand-soft px-3 py-1.5 text-xs font-black text-brand-strong">第 {currentStep+1} / {cookingSteps.length} 步</Text>
                <View className={"flex-row items-center gap-1.5 rounded-full px-3 py-1.5 "+actionTag.bg}><FontAwesome6 name={actionTag.icon} size={12} color="currentColor" className={actionTag.text}/><Text className={"text-xs font-bold "+actionTag.text}>{actionTag.label}</Text></View>
              </View>
              <Text className={farText ? "mb-4 text-[32px] font-black leading-[45px] text-ink" : "mb-4 text-2xl font-black leading-9 text-ink"}>{cookingSteps[currentStep]?.text}</Text>
              {relatedIngredients.length > 0 ? <View className="mb-4 gap-2"><Text className="text-xs text-copy-muted">本步提及食材 · 原配方参考量</Text><View className="flex-row flex-wrap gap-2">{relatedIngredients.map(index => {const item=ingredients[index];return <TouchableOpacity key={index} accessibilityRole="checkbox" accessibilityState={{checked:item.checked}} onPress={()=>handleCheckIngredient(index)} className={"min-h-11 flex-row items-center gap-2 rounded-2xl border px-3 "+(item.checked?"bg-brand-soft border-brand":"bg-warm-soft border-line")}><FontAwesome6 name={item.checked?"check":"circle"} size={12} colorClassName={item.checked?"accent-brand":"accent-copy-muted"}/><Text className="text-sm font-bold text-ink">{item.name} {item.amount}</Text></TouchableOpacity>})}</View></View> : <TouchableOpacity onPress={()=>setShowIngredientsDrawer(true)} className="mb-4 min-h-11 self-start justify-center"><Text className="text-xs font-semibold text-copy-muted">本步食材未明确关联 · 查看全部备料 ›</Text></TouchableOpacity>}
              <View className="flex-1" />
              {targetStepDuration && !isTimerRunning && timerSeconds===0 ? <View className="mb-2 rounded-2xl bg-brand-soft p-3"><Text className="text-xs font-bold text-brand-strong">原方时长 · {formatDurationText(targetStepDuration)}</Text><TouchableOpacity accessibilityRole="button" onPress={()=>configureTimer("countdown",targetStepDuration,true,currentStep)} className="mt-2 min-h-11 items-center justify-center rounded-xl bg-brand-fill"><Text className="font-bold text-white">按原方倒计时 {formatDurationText(targetStepDuration)}</Text></TouchableOpacity></View> : null}
              <View className={"rounded-2xl border p-3 "+(targetStepDuration?"border-brand/30 bg-brand-soft":"border-line bg-warm-soft")}>
                <TouchableOpacity accessibilityRole="button" onPress={()=>setShowTimerModal(true)} className="mb-2 min-h-9 flex-row items-center justify-between gap-2"><Text className="flex-1 text-sm font-bold text-ink">{activeTimerFromOtherStep ? "当前保留第 "+(timerOriginStep!+1)+" 步计时" : targetStepDuration ? "原方时长："+formatDurationText(targetStepDuration) : "手动计时 · 按实际火候"}</Text><FontAwesome6 name="ellipsis" size={16} colorClassName="accent-ink"/></TouchableOpacity>
                <View className="flex-row items-center gap-2">
                  <View className="h-[70px] w-[70px] items-center justify-center rounded-full border-[5px] border-brand"><Text className="text-lg font-black text-brand-strong">{formatTime(timerSeconds)}</Text><Text className="text-[10px] font-semibold text-copy-muted">{!timer.ready?"恢复中":timerMode==="countdown"&&timerSeconds===0?"倒计时已结束":timerMode==="countdown"?"倒计时":"正计时"}</Text></View>
                  <View className="flex-1 gap-1"><TouchableOpacity accessibilityRole="button" onPress={handleStartPauseTimer} className="min-h-11 items-center justify-center rounded-xl bg-brand-fill"><Text className="font-bold text-white">{isTimerRunning?"暂停":"开始"}</Text></TouchableOpacity>{timerMode==="countdown" && <View className="flex-row gap-1"><TouchableOpacity accessibilityLabel="减一分钟" onPress={()=>handleAddMinutes(-1)} className="flex-1 min-h-10 items-center justify-center rounded-xl border border-line bg-surface"><Text className="font-bold text-ink">-1分</Text></TouchableOpacity><TouchableOpacity accessibilityLabel="加一分钟" onPress={()=>handleAddMinutes(1)} className="flex-1 min-h-10 items-center justify-center rounded-xl border border-line bg-surface"><Text className="font-bold text-ink">+1分</Text></TouchableOpacity></View>}</View>
                </View>
                {activeTimerFromOtherStep && <Text className="mt-2 text-xs text-copy-muted">当前计时由第 {timerOriginStep!+1} 步启动；不会随步骤自动替换。{!targetStepDuration ? "本步需手动计时。" : ""}</Text>}
                {(isTimerRunning || timerSeconds>0) && timerOriginStep === undefined && <Text className="mt-2 text-xs text-copy-muted">旧计时来源未记录，保留当前计时。</Text>}
              </View>
            </View>}
            {cookingSteps[currentStep+1] && <TouchableOpacity onPress={handleNextStep} className="mx-2 min-h-11 flex-row items-center gap-2 rounded-2xl bg-warm-soft px-4"><Text className="font-bold text-brand">下一步</Text><Text numberOfLines={1} className="flex-1 text-xs text-copy-muted">{cookingSteps[currentStep+1].text}</Text><FontAwesome6 name="chevron-right" size={12} colorClassName="accent-brand"/></TouchableOpacity>}
          </View>
        ) : (
          /* 📋 FULL TIMELINE OVERVIEW (全部步骤总览视图) */
          <View className="pb-3 pt-2">
            <View className="bg-surface rounded-[24px] p-5 border border-line shadow-sm">
              <View className="flex-row items-center justify-between mb-4">
                <Text className="text-base font-bold text-brand-strong">全部烹饪步骤</Text>
                <Text className="text-xs text-copy-muted">点击可直接跳转对应步骤</Text>
              </View>

              <View className="gap-3">
                {cookingSteps.map((step, idx) => {
                  const isCurrent = idx === currentStep;
                  const isCompleted = progress.completed.includes(idx);
                  return (
                    <TouchableOpacity
                      key={idx}
                      onPress={() => {
                        moveToStep(idx);
                        setViewMode("hero");
                      }}
                      className={`flex-row items-start p-4 rounded-2xl border ${
                        isCurrent
                          ? "bg-brand-soft border-brand"
                          : isCompleted
                          ? "bg-background-secondary border-transparent opacity-60"
                          : "bg-surface border-line"
                      }`}
                    >
                      <View
                        className={`w-7 h-7 rounded-full items-center justify-center mr-3 mt-0.5 ${
                          isCompleted
                            ? "bg-brand-fill"
                            : isCurrent
                            ? "bg-highlight"
                            : "bg-background-secondary"
                        }`}
                      >
                        {isCompleted ? (
                          <FontAwesome6 name="check" size={12} colorClassName="accent-on-brand" />
                        ) : (
                          <Text
                            className={`text-xs font-bold ${
                              isCurrent ? "text-ink" : "text-copy-muted"
                            }`}
                          >
                            {idx + 1}
                          </Text>
                        )}
                      </View>
                      <View className="flex-1">
                        <Text
                          className={`text-sm leading-6 font-bold ${
                            isCompleted
                              ? "text-copy-muted line-through"
                              : isCurrent
                              ? "text-brand-strong"
                              : "text-ink"
                          }`}
                        >
                          {step.text}
                        </Text>
                        {step.duration ? (
                          <Text className="text-[11px] text-copy-muted mt-1">
                            原方时长：{formatDurationText(step.duration)}
                          </Text>
                        ) : null}
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </View>
        )}
      </ScrollView>

      {/* LIVE SEMI-TRANSPARENT FROSTED GLASS VOICE HUD TOAST */}
      {voiceHudState.visible && (
        <View className="absolute bottom-32 left-4 right-4 z-50 bg-surface/95 backdrop-blur-md rounded-2xl p-4 border border-line shadow-2xl">
          <View className="flex-row items-center justify-between mb-2 pb-1.5 border-b border-line">
            <View className="flex-1 flex-row items-center gap-2">
              <View
                className={`w-2.5 h-2.5 rounded-full ${
                  realtimeVoice.muted ? "bg-copy-muted" : realtimeVoice.active || isVoiceRecording ? "bg-critical-fill" : "bg-brand-fill"
                }`}
              />
              <Text className="flex-1 text-xs font-black text-brand-strong tracking-wide">
                {connectingVoice
                  ? "正在连接持续语音，点麦克风取消"
                  : realtimeVoice.active
                  ? realtimeVoice.muted ? "持续监听已静音，点麦克风恢复" : realtimeVoice.state === "reconnecting" ? "连接较弱，正在恢复连续语音..." : Platform.OS === "web" ? "连续语音已开启，可直接说话或插话" : "连续语音已开启，请等回复结束后再说话"
                  : isVoiceTranscribing
                  ? "正在转写本轮录音..."
                  : isVoiceRecording
                  ? "正在录制本轮语音，请说话..."
                  : voiceHudState.type === "processing"
                  ? "正在调用 AI 大模型解答中..."
                  : voiceHudState.type === "notice" ? "语音提示" : "AI 厨艺语音解答"}
              </Text>
            </View>
            {realtimeVoice.active ? (
              <TouchableOpacity
                onPress={connectingVoice ? handleToggleDirectMic : () => void realtimeVoice.toggleMute()}
                accessibilityRole="button"
                accessibilityLabel={connectingVoice ? "取消开启持续监听" : realtimeVoice.muted ? "恢复持续监听" : "静音持续监听"}
                className="mx-1 h-10 w-10 items-center justify-center rounded-full bg-background-secondary"
              >
                <FontAwesome6 name={realtimeVoice.muted ? "microphone-slash" : "microphone"} size={14} colorClassName="accent-copy-muted" />
              </TouchableOpacity>
            ) : null}
            {voiceSource ? (
              <Text className="mr-2 rounded-full bg-background-secondary px-2 py-1 text-[9px] font-black text-copy-muted">
                {voiceSource === "local" ? "本地音色" : voiceSource === "server" ? "云端语音" : "系统语音"}
              </Text>
            ) : null}
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="关闭语音助手"
              onPress={() => {
                voiceGeneration.current += 1;
                setVoiceHudState((prev) => ({ ...prev, visible: false }));
                if (isVoiceRecording || isVoiceTranscribing) discardVoiceRecording();
                if (realtimeVoice.active) void realtimeVoice.stop();
                else void stopVoiceOutput();
              }}
              className="w-10 h-10 rounded-full bg-background-secondary border border-line items-center justify-center active:bg-background-secondary"
            >
              <FontAwesome6 name="xmark" size={11} colorClassName="accent-ink" />
            </TouchableOpacity>
          </View>

          {/* Listening State Mode */}
          {voiceHudState.type === "notice" ? (
            <View className="gap-2">
              <Text accessibilityLiveRegion="polite" className="text-xs font-bold text-copy-muted">{voiceHudState.aiText}</Text>
              {realtimeVoice.canRecordOnce && !isVoiceRecording && !isVoiceTranscribing ? (
                <View className="gap-2">
                  <Text className="text-xs text-copy-muted">点按后仅录一轮，结束后将录音发送给食光烙记转写。</Text>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="改用按轮录音"
                    className="min-h-11 items-center justify-center rounded-xl bg-brand-fill"
                    onPress={() => {
                      if (!focused || !isVoiceScopeCurrent()) return;
                      setVoiceHudState({ visible: true, type: "listening" });
                      toggleVoiceRecording();
                    }}
                  >
                    <Text className="text-sm font-bold text-white">改用按轮录音</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>
          ) : voiceHudState.type === "listening" && !isVoiceTranscribing ? (
            <View className="gap-2">
              {voiceHudState.userText ? (
                <View className="flex-row items-start gap-1.5 bg-brand-soft p-2.5 rounded-xl border border-brand/20">
                  <Text className="text-xs font-bold text-brand">识别中:</Text>
                  <Text className="text-xs font-bold text-brand-strong flex-1">{voiceHudState.userText}</Text>
                </View>
              ) : (
                <Text className="text-xs font-bold text-copy-muted">
                  {!isVoiceRecording && !realtimeVoice.active
                    ? "当前未录音，可点麦克风重试或使用下方常用指令。"
                    : connectingVoice || realtimeVoice.muted ? "可以点击下方常用指令" : "请直接说出问题，或点击下方常用指令："}
                </Text>
              )}

              <View className="flex-row flex-wrap gap-1.5 pt-0.5">
                {["怎么切方块", "老抽放多少", "下一步", "上一步", "火候怎么掌握"].map((cmd, i) => (
                  <TouchableOpacity
                    key={i}
                    onPress={() => {
                      if (isVoiceRecording) stopVoiceRecording();
                      void executeDirectVoiceCommand(cmd);
                    }}
                    className="bg-background-secondary px-3 py-1.5 rounded-full border border-line active:bg-brand-soft"
                  >
                    <Text className="text-xs font-bold text-brand">“{cmd}”</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          ) : voiceHudState.type === "processing" || isVoiceTranscribing ? (
            <View className="flex-row items-center gap-2.5 py-1.5">
              <ActivityIndicator size="small" colorClassName="accent-brand" />
              <Text className="text-xs text-brand-strong font-bold">正在为您识别语音并检索烹饪数据库...</Text>
            </View>
          ) : (
            /* Result Toast Mode */
            <View className="gap-2">
              {voiceHudState.userText ? (
                <View className="flex-row items-start gap-1.5">
                  <Text className="text-xs font-bold text-warm">你问:</Text>
                  <Text className="text-xs font-bold text-brand-strong flex-1">{voiceHudState.userText}</Text>
                </View>
              ) : null}

              {voiceHudState.actionDoneText ? (
                <View className="bg-brand-soft p-2.5 rounded-xl border border-brand/20 flex-row items-center gap-2">
                  <FontAwesome6 name="circle-check" size={13} colorClassName="accent-brand" />
                  <Text className="text-xs font-bold text-brand-strong">{voiceHudState.actionDoneText}</Text>
                </View>
              ) : null}

              {voiceHudState.aiText ? (
                <View className="bg-brand-soft/90 p-3 rounded-xl border border-brand/20 gap-1 mt-1">
                  <View className="flex-row items-center gap-1.5">
                    <FontAwesome6 name="robot" size={12} colorClassName="accent-brand" />
                    <Text className="text-xs font-black text-brand">AI 大厨解答</Text>
                  </View>
                  <Text className="text-xs leading-5 font-bold text-brand-strong mt-0.5" numberOfLines={4}>
                    {voiceHudState.aiText}
                  </Text>
                </View>
              ) : null}

            </View>
          )}
        </View>
      )}

      <View className="mx-4 mb-1 flex-row justify-end items-center gap-2">        <TouchableOpacity accessibilityLabel="语音助手" onPress={handleToggleDirectMic} className={"h-11 w-10 items-center justify-center rounded-full "+(realtimeVoice.active||isVoiceRecording?"bg-critical-fill":"bg-warm-soft")}><FontAwesome6 name={realtimeVoice.active||isVoiceRecording?"square":"microphone"} size={14} colorClassName={realtimeVoice.active||isVoiceRecording?"accent-on-brand":"accent-ink"}/></TouchableOpacity>
        <TouchableOpacity accessibilityLabel="AI 烹饪导师" onPress={()=>setShowAIChat(true)} className="h-11 w-10 items-center justify-center rounded-full bg-brand-soft"><FontAwesome6 name="robot" size={14} colorClassName="accent-brand"/></TouchableOpacity>
      </View>
      <View className="mx-4 mb-2 flex-row items-center gap-2">
        <TouchableOpacity accessibilityLabel="上一步" onPress={handlePrevStep} disabled={currentStep===0} className={"min-h-14 items-center justify-center rounded-2xl border border-line bg-surface px-3 "+(currentStep===0?"opacity-40":"")}><FontAwesome6 name="chevron-left" size={12} colorClassName="accent-ink"/><Text className="mt-1 text-xs font-bold text-ink">上一步</Text></TouchableOpacity>
        <TouchableOpacity accessibilityLabel="全览" onPress={()=>setViewMode(value=>value==="hero"?"timeline":"hero")} className="min-h-14 items-center justify-center rounded-2xl border border-line bg-surface px-3"><FontAwesome6 name="list-ul" size={12} colorClassName="accent-ink"/><Text className="mt-1 text-xs font-bold text-ink">全览</Text></TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" onPress={handleNextStep} className="min-h-14 flex-1 items-center justify-center rounded-2xl bg-brand-fill px-2"><Text className="text-sm font-black text-white" numberOfLines={1}>{currentStep<cookingSteps.length-1?"完成此步，下一步":"完成烹饪!"}</Text></TouchableOpacity>
      </View>

      {/* ⏱️ TIMER QUICK CONTROLS MODAL */}
      <Modal
        visible={showTimerModal}
        animationType="fade"
        transparent
        onRequestClose={() => setShowTimerModal(false)}
      >
        <View className="flex-1 bg-black/60 justify-center px-6">
          <View className="bg-surface rounded-[32px] p-6 items-center shadow-2xl border border-line">
            <View className="flex-row items-center justify-between w-full mb-4">
              <View className="flex-row items-center gap-2">
                <View className="w-8 h-8 rounded-full bg-brand-soft items-center justify-center">
                  <FontAwesome6 name="clock" size={14} colorClassName="accent-brand" />
                </View>
                <Text className="text-base font-bold text-brand-strong">厨房智能计时器</Text>
              </View>
              <TouchableOpacity onPress={() => setShowTimerModal(false)} className="p-1">
                <FontAwesome6 name="xmark" size={18} colorClassName="accent-copy-muted" />
              </TouchableOpacity>
            </View>

            {/* Huge Time Display */}
            <Text className="text-6xl font-black text-brand-strong tracking-wider my-3">
              {formatTime(timerSeconds)}
            </Text>

            <Text className="text-sm text-copy-muted mb-3">{timerMode === "countdown" && timerSeconds === 0 ? "计时已结束。" : ""}{timer.notice || "切换步骤保留计时，重置会清零。倒计时可手动加时。"}</Text>
            {/* Mode Switcher */}
            <TouchableOpacity
              onPress={toggleTimerMode}
              className="bg-background-secondary px-4 py-2 rounded-full border border-line mb-5"
            >
            <Text className="text-xs font-bold text-brand">
                当前为{timerMode === "countdown" ? "【倒计时模式】点击切为正计时" : "【正计时模式】点击切为倒计时"}
              </Text>
            </TouchableOpacity>

            {/* Quick Modifiers */}
            <View className="flex-row gap-3 mb-6">
              <TouchableOpacity
                onPress={() => handleAddMinutes(1)}
                disabled={timerMode !== "countdown"}
                className="bg-background-secondary px-5 py-2.5 rounded-full border border-line active:bg-highlight"
              >
                <Text className="text-xs font-bold text-ink">+1 分钟</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => handleAddMinutes(5)}
                disabled={timerMode !== "countdown"}
                className="bg-background-secondary px-5 py-2.5 rounded-full border border-line active:bg-highlight"
              >
                <Text className="text-xs font-bold text-ink">+5 分钟</Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleResetTimer}
                className="bg-background-secondary px-5 py-2.5 rounded-full border border-line active:bg-background-secondary"
              >
                <Text className="text-xs font-bold text-copy-muted">重置</Text>
              </TouchableOpacity>
            </View>

            {/* Primary Action Button */}
            <TouchableOpacity
              onPress={() => {
                handleStartPauseTimer();
                setShowTimerModal(false);
              }}
              className={`w-full py-4 rounded-2xl flex-row items-center justify-center gap-2 shadow-md active:opacity-90 ${
                isTimerRunning ? "bg-critical-fill" : "bg-brand-fill"
              }`}
            >
              <FontAwesome6
                name={isTimerRunning ? "pause" : "play"}
                size={16}
                colorClassName="accent-on-brand"
              />
              <Text className="text-white font-black text-sm">
                {isTimerRunning ? "暂停计时" : "开始计时"}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* 🥗 INGREDIENTS SHEET MODAL */}
      <Modal
        visible={showIngredientsDrawer}
        animationType="slide"
        transparent
        onRequestClose={() => setShowIngredientsDrawer(false)}
      >
        <View className="flex-1 bg-black/60 justify-end">
          <View className="bg-surface rounded-t-3xl px-5 pt-2" style={{ maxHeight: "80%", paddingBottom: Math.max(16, insets.bottom) }}>
            <View className="flex-row items-center border-b border-line">
              <Text className="text-base font-bold text-brand-strong">备料清单</Text>
              <Text className="ml-2 flex-1 text-sm text-copy-muted">{checkedIngredientsCount}/{ingredients.length}</Text>
              <TouchableOpacity className="min-h-11 justify-center px-2" onPress={handleToggleSelectAllIngredients}>
                <Text className="text-sm font-semibold text-brand">{checkedIngredientsCount === ingredients.length ? "取消全选" : "全选"}</Text>
              </TouchableOpacity>
              <TouchableOpacity accessibilityLabel="关闭备料清单" onPress={() => setShowIngredientsDrawer(false)} className="min-h-11 min-w-11 items-end justify-center">
                <FontAwesome6 name="xmark" size={18} colorClassName="accent-copy-muted" />
              </TouchableOpacity>
            </View>
            {/* Start with a definite native viewport, then fit the measured rows. Only the list may shrink. */}
            <ScrollView
              style={{ height: Math.min(listHeight ?? windowHeight, windowHeight * 0.6), flexGrow: 0, flexShrink: 1 }}
              onContentSizeChange={(_, height) => { if (height > 0) setListHeight(Math.ceil(height)); }}
            >
              {ingredientRows(false)}
            </ScrollView>
            <TouchableOpacity
              onPress={() => setShowIngredientsDrawer(false)}
              className="bg-brand-fill min-h-12 rounded-2xl items-center justify-center mt-4"
            >
              <Text className="text-white font-bold text-sm">完成备料确认</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* 🎉 COOKING FINISH CELEBRATION MODAL */}
      <Modal
        visible={showFinishModal || Boolean(receipt)}
        animationType="fade"
        transparent
        onRequestClose={() => receipt ? openReceiptDestination() : !isCompleting && setShowFinishModal(false)}
      >
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <View className="flex-1 bg-background" style={{paddingTop:insets.top,paddingBottom:insets.bottom}}>
          <View className="flex-row items-center px-4 border-b border-line">
            <TouchableOpacity accessibilityLabel="返回灶台" onPress={()=>receipt ? openReceiptDestination() : !isCompleting && setShowFinishModal(false)} className="min-h-12 justify-center pr-4">
              <Text className="text-brand font-semibold">{receipt ? "‹ 返回" : "‹ 回灶台"}</Text>
            </TouchableOpacity>
            <Text className="flex-1 text-right text-sm text-copy-muted">{receipt ? "制作已确认" : "完成确认"}</Text>
          </View>
          <ScrollView
            ref={finishScroll}
            className="flex-1" contentContainerClassName="p-4 items-center" keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
            onLayout={() => {
              // The keyboard lifts the fixed actions over the previously visible time field.
              if (Platform.OS === "ios" && minutesInput.current?.isFocused()) {
                finishScroll.current?.scrollTo({ y: minutesY.current, animated: false });
              }
            }}
          >
            {receipt ? receiptContent : productionConflict ? (
              <View className="w-full gap-4">
                <Text accessibilityRole="alert" className="text-critical">{productionConflict}</Text>
                <TouchableOpacity onPress={openPreparedMeals} className="min-h-12 items-center justify-center rounded-xl bg-brand-fill">
                  <Text className="font-bold text-white">查看待吃餐</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={continueQueue} className="min-h-11 items-center justify-center">
                  <Text className="font-bold text-brand">返回队列</Text>
                </TouchableOpacity>
              </View>
            ) : completion.pending ? (
              <View className="w-full gap-3">
                {pendingNotice}
                <TouchableOpacity disabled={isCompleting} onPress={() => setShowFinishModal(false)} className="min-h-11 justify-center">
                  <Text className="text-center text-copy-muted">稍后确认</Text>
                </TouchableOpacity>
              </View>
            ) : (<>
            <Text className="mb-3 w-full text-lg font-bold text-brand-strong">{title || "自制菜品"}</Text>
            {(queueContext?.productionMeals?.length ?? 0) > 1 && <View className="mb-3 w-full"><Text className="font-bold text-ink">共用一次制作 · 共 {queueContext?.plannedServings} 份</Text>{queueContext?.productionMeals?.map((meal, index) => <Text key={index} className="mt-1 text-copy-muted">{meal.date} · {({ breakfast: "早餐", lunch: "午餐", dinner: "晚餐", snack: "加餐" })[meal.mealType]} · {meal.servings} 份</Text>)}</View>}
            <MealProductionFields compact produced={producedServings} eaten={eatenServings} onProducedChange={setProducedServings} onEatenChange={setEatenServings} />
            <View className="w-full mt-5">
              <View className="flex-row items-center justify-between">
                <Text className="text-base font-bold text-ink">库存扣减</Text>
                <Text className="text-xs text-copy-muted">只扣勾选的 {checkedIngredientsCount} 项</Text>
              </View>
                <View className="mt-2 flex-row gap-1.5">
                  {([
                    ["estimated", "按菜谱预计"],
                    ["actual", "修改实际用量"],
                    ["all", "整项用完"],
                  ] as const).map(([value, label]) => (
                    <TouchableOpacity
                      key={value}
                      onPress={() => { setInventoryConsumptionMode(value); setFinishError(""); }}
                      className={`flex-1 min-h-11 items-center justify-center rounded-xl px-1 py-2 border ${inventoryConsumptionMode === value ? "bg-brand-soft border-brand" : "bg-surface border-line"}`}
                    >
                      <Text className={`text-xs font-semibold ${inventoryConsumptionMode === value ? "text-brand-strong" : "text-ink"}`}>{label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              {ingredientRows(true)}
                {inventoryConsumptionMode === "all" ? <Text className="mt-2 text-xs text-warm">整项用完会扣除所选同名食材的现有库存批次，仅在确实用完时选择。</Text> : null}
            </View>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ expanded: showDetails }}
              onPress={() => { Keyboard.dismiss(); setShowDetails(open => !open); }}
              className="w-full flex-row items-center min-h-12 gap-2"
            >
              <Text className="flex-1 text-sm text-copy-muted">{calories || protein || carbs || fat ? "制作耗时与营养参考" : "制作耗时（可选）"}</Text>
              {!!reportedMinutes && <Text className="text-sm text-brand">{reportedMinutes} 分钟</Text>}
              <FontAwesome6 name={showDetails ? "chevron-up" : "chevron-down"} size={12} colorClassName="accent-copy-muted" />
            </TouchableOpacity>
            {showDetails && <>
              <TextInput
                ref={minutesInput}
                onLayout={event => { minutesY.current = event.nativeEvent.layout.y; }}
                accessibilityLabel="用户报告的实际制作分钟" editable={!isCompleting && !completion.pending} value={reportedMinutes} onChangeText={setReportedMinutes} keyboardType="number-pad" placeholder="实际耗时（分钟，可留空）" className="mb-3 w-full rounded-xl border border-line bg-surface p-3 text-ink" />
            {(calories || protein || carbs || fat) ? (
              <View className="w-full py-2">
                <Text className="text-xs font-bold text-brand-strong mb-3 text-center">
                  菜谱营养参考（多份制作的每份营养待核实）
                </Text>
                <View className="flex-row justify-around">
                  {calories ? (
                    <View className="items-center">
                      <Text className="text-base font-black text-brand">{calories}</Text>
                      <Text className="text-[10px] font-bold text-copy-muted">热量 kcal</Text>
                    </View>
                  ) : null}
                  {protein ? (
                    <View className="items-center">
                      <Text className="text-base font-black text-brand">{protein}g</Text>
                      <Text className="text-[10px] font-bold text-copy-muted">蛋白质</Text>
                    </View>
                  ) : null}
                  {carbs ? (
                    <View className="items-center">
                      <Text className="text-base font-black text-brand">{carbs}g</Text>
                      <Text className="text-[10px] font-bold text-copy-muted">碳水</Text>
                    </View>
                  ) : null}
                  {fat ? (
                    <View className="items-center">
                      <Text className="text-base font-black text-brand">{fat}g</Text>
                      <Text className="text-[10px] font-bold text-copy-muted">脂肪</Text>
                    </View>
                  ) : null}
                </View>
              </View>
            ) : null}
            </>}
            </>)}
          </ScrollView>
          {!receipt && !productionConflict && !completion.pending ? <View className="border-t border-line bg-surface px-4 pt-2 pb-1 gap-1">
              {!!finishError && (
                <ScrollView style={{ maxHeight: windowHeight * 0.15, flexGrow: 0 }}>
                  <Text accessibilityRole="alert" accessibilityLiveRegion="assertive" className="text-sm leading-5 text-critical">{finishError}</Text>
                </ScrollView>
              )}
              <TouchableOpacity
                onPress={() => finishCooking(true)}
                disabled={isCompleting}
                className="bg-brand-fill min-h-12 py-3 rounded-2xl items-center justify-center flex-row gap-2 shadow-sm active:opacity-90"
              >
                {isCompleting ? (
                  <ActivityIndicator size="small" colorClassName="accent-on-brand" />
                ) : (
                  <>
                    <FontAwesome6 name="boxes-packing" size={15} colorClassName="accent-on-brand" />
                    <Text className="text-white font-black text-sm">
                      {inventoryConsumptionMode === "estimated" ? "按预计扣减并保存制作" : inventoryConsumptionMode === "actual" ? "按实际用量扣减并保存" : "整项用完并保存制作"}
                    </Text>
                  </>
                )}
              </TouchableOpacity>

              <View className="flex-row gap-2">
              <TouchableOpacity
                onPress={() => finishCooking(false)}
                disabled={isCompleting}
                className="flex-1 min-h-11 items-center justify-center flex-row gap-2"
              >
                <Text className="text-brand font-semibold text-sm">保存制作，不扣原料</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => setShowFinishModal(false)}
                disabled={isCompleting}
                className="flex-1 min-h-11 items-center justify-center"
              >
                <Text className="text-copy-muted text-sm">稍后保存</Text>
              </TouchableOpacity>
              </View>
</View> : null}
        </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* 🤖 AI CHAT MODAL */}
      <Modal
        visible={showAIChat}
        animationType="slide"
        transparent
        onRequestClose={() => setShowAIChat(false)}
      >
        <View className="flex-1 bg-black/60 justify-end">
          <View className="bg-surface rounded-t-[32px] max-h-[80%]">
            {/* Header */}
            <View className="flex-row items-center justify-between p-4 border-b border-line">
              <View className="flex-row items-center">
                <View className="w-10 h-10 rounded-full bg-brand-fill items-center justify-center">
                  <FontAwesome6 name="robot" size={18} colorClassName="accent-on-brand" />
                </View>
                <View className="ml-3">
                  <Text className="text-base font-bold text-brand-strong">AI 烹饪导师</Text>
                  <Text className="text-xs text-copy-muted">有任何烹饪疑问随问随答</Text>
                </View>
              </View>
              <TouchableOpacity onPress={() => setShowAIChat(false)} className="p-2">
                <FontAwesome6 name="xmark" size={20} colorClassName="accent-copy-muted" />
              </TouchableOpacity>
            </View>

            {/* Chat Messages */}
            <ScrollView
              className="flex-1 p-4"
              style={{ maxHeight: 400 }}
              showsVerticalScrollIndicator={false}
            >
              {chatMessages.length === 0 && (
                <View className="items-center py-6">
                  <FontAwesome6 name="utensils" size={36} colorClassName="accent-brand" />
                  <Text className="text-copy-muted text-xs mt-3 text-center leading-5">
                    正在烹饪【{title || "菜品"}】第 {currentStep + 1} 步{"\n"}
                    遇到调料放多少、火候问题？随时向我提问！
                  </Text>
                  <View className="mt-4 gap-2">
                    {[
                      "这一步火候怎么掌握？",
                      "没有老抽可以用什么代替？",
                      "怎样判断食材是否已经熟透？",
                    ].map((q, i) => (
                      <TouchableOpacity
                        key={i}
                        onPress={() => setChatInput(q)}
                        className="bg-background-secondary px-4 py-2.5 rounded-full border border-line active:bg-brand-soft"
                      >
                        <Text className="text-xs font-semibold text-brand">{q}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </View>
              )}
              {chatMessages.map((msg) => (
                <View
                  key={msg.id}
                  className={`mb-3 ${msg.role === "user" ? "items-end" : "items-start"}`}
                >
                  <View
                    className={`max-w-[80%] px-4 py-3 rounded-2xl ${
                      msg.role === "user"
                        ? "bg-brand-fill"
                        : "bg-background-secondary border border-line"
                    }`}
                  >
                    <Text
                      className={`text-sm leading-6 ${
                        msg.role === "user" ? "text-white" : "text-ink"
                      }`}
                    >
                      {msg.content}
                    </Text>
                    {msg.role === "assistant" && typeof msg.responseTimeMs === "number" ? (
                      <Text className="mt-1 text-[10px] text-copy-muted">
                        回复耗时 {msg.responseTimeMs < 1000 ? `${Math.round(msg.responseTimeMs)} ms` : `${(msg.responseTimeMs / 1000).toFixed(2)} 秒`}
                      </Text>
                    ) : null}
                  </View>
                </View>
              ))}
              {isAILoading && (
                <View className="items-start mb-3">
                  <View className="bg-background-secondary px-4 py-3 rounded-2xl border border-line">
                    <Text className="text-xs text-copy-muted">思考中...</Text>
                  </View>
                </View>
              )}
            </ScrollView>

            {/* Input */}
            <View className="p-4 border-t border-line">
              <View className="flex-row items-center bg-background-secondary rounded-full px-4 py-2 border border-line">
                <TextInput
                  className="flex-1 text-sm text-ink px-2"
                  placeholder="问点什么..."
                  placeholderTextColorClassName="accent-copy-muted"
                  value={chatInput}
                  onChangeText={setChatInput}
                  onSubmitEditing={handleSendChat}
                  returnKeyType="send"
                />
                <TouchableOpacity
                  onPress={handleSendChat}
                  disabled={!chatInput.trim() || isAILoading}
                  className={`w-8 h-8 rounded-full items-center justify-center ${
                    chatInput.trim() && !isAILoading ? "bg-brand-fill" : "bg-background-secondary"
                  }`}
                >
                  <FontAwesome6
                    name="paper-plane"
                    size={12}
                    colorClassName={chatInput.trim() && !isAILoading ? "accent-on-brand" : "accent-copy-muted"}
                  />
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}
