import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import { isVoiceOffline, useVoiceNetwork } from "./useVoiceNetwork";
import * as Crypto from "expo-crypto";
import { Audio } from "expo-av";
import { useAudioRecorder, type AudioDataEvent, type AudioAnalysis } from "@siteed/audio-studio";
import { Base64 } from "js-base64";

import { useAuthFetch } from "@/contexts/AuthContext";
import { ApiError, ApiTransportError, aiApi, realtimeVoiceApi, waitForAgentRun, type RealtimeVoiceSession } from "@/services/api";
import { heartbeatWithVersionRecovery, RealtimeVoiceSessionUpdater } from "@/services/realtimeVoiceSessionUpdater";

import { hasPendingVoiceOutput, isLikelyWebVoiceEcho, isVoiceOutputBlockingCapture } from "@/services/voiceCaptureGate";

type Options = {
  focused?: boolean;
  scopeKey?: string;
  recipeId: number;
  currentStep: number;
  timerSeconds: number;
  timerRunning: boolean;
  recipeSteps: string[];
  recipeIngredients: string[];
  onTranscript: (text: string, final: boolean) => void;
  onBargeIn: () => void;
  onStopOutput: () => void;
  onControl: (action: string, seconds: number) => void;
  onAnswerDelta: (text: string, delta: string, turnId: string) => void;
  onAnswer: (text: string, streamed: boolean, turnId: string) => void;
  onConfirmationRequired: (message: string) => void;
  onError: (message: string) => void;
};

type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: any) => void) | null;
  onspeechstart: (() => void) | null;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: any) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

function recognitionConstructor() {
  if (Platform.OS !== "web" || typeof window === "undefined") return null;
  const scope = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return scope.SpeechRecognition || scope.webkitSpeechRecognition || null;
}

const RELEASE_WARNING = "无法确认麦克风已关闭，请退出语音页面并检查系统麦克风使用情况";

function stopRecognition(recognition: Recognition) {
  try {
    recognition.abort();
  } catch {
    // Some engines reject abort() while the microphone is still starting.
    try { recognition.stop(); } catch { return false; }
  }
  return true;
}

function pcm16WavBase64(chunks: string[], sampleRate = 16_000) {
  const parts = chunks.map((chunk) => Base64.toUint8Array(chunk));
  const pcmLength = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const output = new Uint8Array(44 + pcmLength);
  const view = new DataView(output.buffer);
  const write = (offset: number, value: string) => [...value].forEach((character, index) => view.setUint8(offset + index, character.charCodeAt(0)));
  write(0, "RIFF"); view.setUint32(4, 36 + pcmLength, true); write(8, "WAVE"); write(12, "fmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
  write(36, "data"); view.setUint32(40, pcmLength, true);
  let offset = 44;
  for (const part of parts) { output.set(part, offset); offset += part.byteLength; }
  return Base64.fromUint8Array(output);
}

// audio-studio's controls target a platform singleton. A lease must outlive
// pending start/resume operations, including when the owning hook unmounts.
let audioStudioQueue: Promise<void> = Promise.resolve();
async function acquireAudioStudio(stopHardware: () => Promise<unknown>) {
  const previous = audioStudioQueue;
  let release!: () => void;
  audioStudioQueue = new Promise<void>(resolve => { release = resolve; });
  await previous;
  let operations: Promise<unknown> = Promise.resolve();
  let stopping: Promise<void> | undefined;
  let touched = false;
  return {
    run(operation: () => Promise<unknown>) {
      if (stopping) return Promise.resolve();
      const result = operations.then(async () => {
        if (stopping) return;
        touched = true;
        await operation();
      });
      operations = result.catch(() => undefined);
      return result;
    },
    stop() {
      if (!stopping) stopping = operations.then(async () => {
        try { if (touched) await stopHardware(); }
        finally { release(); }
      });
      return stopping;
    },
  };
}
type AudioStudioLease = Awaited<ReturnType<typeof acquireAudioStudio>>;

export function useRealtimeCookingVoice(options: Options) {
  const authFetch = useAuthFetch();
  const {
    startRecording: startNativeRecording,
    stopRecording: stopNativeRecording,
    pauseRecording: pauseNativeRecording,
    resumeRecording: resumeNativeRecording,
  } = useAudioRecorder();
  const ownership = useMemo(() => ({ scopeKey: options.scopeKey, focused: options.focused }), [options.scopeKey, options.focused]);
  const ownerRef = useRef(ownership);
  const mountedRef = useRef(false);
  const optionsRef = useRef(options);
  const foregroundRef = useRef(AppState.currentState !== "background" && AppState.currentState !== "inactive");
  const nativeLeaseRef = useRef<AudioStudioLease | null>(null);
  const recognitionRef = useRef<Recognition | null>(null);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sessionRef = useRef<RealtimeVoiceSession | null>(null);
  const activeRef = useRef(false);
  const lifecycleRef = useRef(0);
  const startingRef = useRef(false);
  const stoppingRef = useRef(0);
  const responseGeneration = useRef(0);
  const interruptedRef = useRef(false);
  const pendingTurnRef = useRef(false);
  const heartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const nativeChunksRef = useRef<string[]>([]);
  const nativePreRollRef = useRef<string[]>([]);
  const nativeSpeakingRef = useRef(false);
  const nativeSpeechStartedAtRef = useRef(0);
  const nativeSilenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const nativeTranscribingRef = useRef<symbol | null>(null);
  const nativeTurnIdRef = useRef("");
  const nativeSequenceRef = useRef(0);
  const nativePartialSentLengthRef = useRef(0);
  const nativePartialInFlightRef = useRef<symbol | null>(null);
  const mutedRef = useRef(false);
  const muteTransitionRef = useRef<symbol | null>(null);
  const [session, setSession] = useState<RealtimeVoiceSession | null>(null);
  const [state, setState] = useState<"off" | "connecting" | "listening" | "processing" | "reconnecting" | "muted" | "fallback">("off");
  const stateRef = useRef(state);
  const [canRecordOnce, setCanRecordOnce] = useState(false);
  const supported = Boolean(recognitionConstructor()) || Platform.OS === "android" || Platform.OS === "ios";
  const sessionUpdaterRef = useRef<RealtimeVoiceSessionUpdater<RealtimeVoiceSession> | null>(null);
  if (!sessionUpdaterRef.current) {
    sessionUpdaterRef.current = new RealtimeVoiceSessionUpdater({
      current: () => sessionRef.current,
      commit: (updated) => { sessionRef.current = updated; setSession(updated); },
    });
  }

  useLayoutEffect(() => { optionsRef.current = options; }, [options]);
  useEffect(() => { stateRef.current = state; }, [state]);

  // Keep only failed DELETEs, in memory and bound to this authenticated client.
  // Connectivity may recover before the failed fetch rejects. Neither path opens input.
  const remote = useMemo(() => {
    const pending = new Set<string>();
    let recovery = 0;
    async function close(id: string, retryOnRecovery = true): Promise<void> {
      const generation = recovery;
      try { await realtimeVoiceApi.close(authFetch, id); }
      catch (error) {
        if (!(error instanceof ApiTransportError || (error instanceof ApiError && error.status >= 500))) return;
        if (retryOnRecovery && generation !== recovery) return close(id, false);
        pending.add(id);
      }
    }
    function retryCloses() {
      recovery += 1;
      for (const id of pending) {
        pending.delete(id);
        void close(id);
      }
    }
    return { close, retryCloses };
  }, [authFetch]);

  const retireRecognition = useCallback(() => {
    if (restartTimerRef.current !== null) clearTimeout(restartTimerRef.current);
    restartTimerRef.current = null;
    const recognition = recognitionRef.current;
    // Invalidate even synchronous callbacks from abort() before releasing the device.
    recognitionRef.current = null;
    return !recognition || stopRecognition(recognition);
  }, []);

  const stop = useCallback(async (notice?: string, offerPerTurn = false) => {
    if (stoppingRef.current || (!activeRef.current && !startingRef.current && !sessionRef.current)) return;
    stoppingRef.current += 1;
    const stopOwner = ownerRef.current;
    try {
      lifecycleRef.current += 1;
      const current = sessionRef.current;
      sessionRef.current = null;
      setSession(null);
      setState("off");
      activeRef.current = false;
      mutedRef.current = false;
      muteTransitionRef.current = null;
      interruptedRef.current = false;
      pendingTurnRef.current = false;
      try { optionsRef.current.onStopOutput(); } catch { /* Always release input. */ }
      responseGeneration.current += 1;
      sessionUpdaterRef.current!.invalidate();
      if (heartbeatRef.current) clearInterval(heartbeatRef.current);
      heartbeatRef.current = null;
      let released = retireRecognition();
      if (nativeSilenceTimerRef.current) clearTimeout(nativeSilenceTimerRef.current);
      nativeSilenceTimerRef.current = null;
      nativeSpeakingRef.current = false;
      nativeChunksRef.current = [];
      nativePreRollRef.current = [];
      nativeTurnIdRef.current = "";
      nativeSequenceRef.current = 0;
      nativePartialSentLengthRef.current = 0;
      nativePartialInFlightRef.current = null;
      nativeTranscribingRef.current = null;
      const nativeLease = nativeLeaseRef.current;
      nativeLeaseRef.current = null;
      if (nativeLease) {
        try { await nativeLease.stop(); } catch { released = false; }
      }
      if (current) void remote.close(current.id);
      // A permission or network notice must never mask a failed hardware release.
      const message = released ? notice : RELEASE_WARNING;
      if (message && mountedRef.current && ownerRef.current === stopOwner) {
        if (released && offerPerTurn && foregroundRef.current) {
          setCanRecordOnce(true);
          setState("fallback");
        }
        optionsRef.current.onError(message);
      }
    } finally { stoppingRef.current -= 1; }
  }, [remote, retireRecognition]);

  const interruptConnection = useCallback((message = "网络连接中断，已停止持续监听，请联网后手动开启") => {
    if (!activeRef.current && !startingRef.current) return;
    void stop(message); // Local invalidation and recorder stop precede every close request.
    setState("fallback");
  }, [stop]);

  const handleConnectionError = useCallback((error: unknown) => {
    if (error instanceof ApiTransportError) {
      interruptConnection("语音服务连接失败，已停止持续监听，请检查网络后手动开启");
      return true;
    }
    if (error instanceof ApiError && [401, 403, 404, 410].includes(error.status)) {
      interruptConnection("实时语音会话已失效，已停止持续监听，请重新开启");
      return true;
    }
    return false;
  }, [interruptConnection]);

  const pollAnswer = useCallback(async (sessionId: string, turnId: string, generation: number) => {
    let after = 0;
    let combined = "";
    let receivedDelta = false;
    const deadline = Date.now() + 120_000;
    while (activeRef.current && responseGeneration.current === generation && Date.now() < deadline) {
      const page = await realtimeVoiceApi.events(authFetch, sessionId, after);
      if (!activeRef.current || mutedRef.current || responseGeneration.current !== generation) return;
      for (const event of page.events) {
        after = Math.max(after, event.sequence);
        if (event.payload.turnId !== turnId) continue;
        if (event.type === "response.text.delta") {
          const delta = String(event.payload.delta || "");
          combined += delta;
          receivedDelta = true;
          optionsRef.current.onAnswerDelta(combined, delta, turnId);
        }
        if (event.type === "response.completed") {
          const answer = String(event.payload.text || combined);
          optionsRef.current.onAnswer(answer, receivedDelta, turnId);
          setState("listening");
          return;
        }
        if (event.type === "response.failed") throw new Error("实时回答失败");
      }
      await new Promise((resolve) => setTimeout(resolve, 350));
    }
    if (activeRef.current && !mutedRef.current && responseGeneration.current === generation) {
      await stop("等待回答超时，已停止监听。本轮未自动重试。", true);
    }
  }, [authFetch, stop]);

  const submitTurn = useCallback(async (transcript: string) => {
    const currentSession = sessionRef.current;
    if (!currentSession || !activeRef.current || mutedRef.current) return;
    setState("processing");
    pendingTurnRef.current = true;
    const generation = responseGeneration.current + 1;
    responseGeneration.current = generation;
    try {
      const result = await realtimeVoiceApi.turn(authFetch, currentSession.id, {
        turnId: Crypto.randomUUID(), transcript,
        currentStep: optionsRef.current.currentStep,
        timerSeconds: optionsRef.current.timerSeconds,
        timerRunning: optionsRef.current.timerRunning,
        interruptedResponse: interruptedRef.current,
      });
      if (!activeRef.current || mutedRef.current || responseGeneration.current !== generation) return;
      interruptedRef.current = false;
      if (result.intent === "control") {
        optionsRef.current.onControl(String(result.action?.action || ""), Number(result.action?.seconds || 0));
        setState("listening");
      } else if (result.intent === "confirmation_required") {
        optionsRef.current.onConfirmationRequired(String(result.action?.message || "该操作需要在屏幕上确认"));
        setState("listening");
      } else {
        await pollAnswer(currentSession.id, result.turnId, generation);
      }
    } catch (error) {
      if (!activeRef.current || mutedRef.current || responseGeneration.current !== generation) return;
      if (handleConnectionError(error)) return;
      if (error instanceof ApiError && error.status >= 500) {
        await stop("连续语音服务暂不可用，已停止监听。本轮未自动重试。", true);
        return;
      }
      optionsRef.current.onError(error instanceof Error ? error.message : "实时语音处理失败");
      if (activeRef.current && !mutedRef.current) setState("listening");
    } finally {
      if (responseGeneration.current === generation) pendingTurnRef.current = false;
    }
  }, [authFetch, handleConnectionError, pollAnswer, stop]);

  // Communication audio focus is not proof of AEC or an isolated headset route.
  // Until a recorder exposes verified echo isolation, native input is half-duplex.
  const nativeCaptureBlocked = useCallback(() => {
    if (stateRef.current !== "processing" && !isVoiceOutputBlockingCapture()) return false;
    if (nativeSilenceTimerRef.current) clearTimeout(nativeSilenceTimerRef.current);
    nativeSilenceTimerRef.current = null;
    nativeSpeakingRef.current = false;
    nativeChunksRef.current = [];
    nativePreRollRef.current = [];
    nativeTurnIdRef.current = "";
    nativePartialSentLengthRef.current = 0;
    nativePartialInFlightRef.current = null;
    return true;
  }, []);

  const flushNativeUtterance = useCallback(async () => {
    if (nativeCaptureBlocked()) return;
    if (nativeTranscribingRef.current || !nativeChunksRef.current.length) return;
    const chunks = nativeChunksRef.current.splice(0);
    const turnId = nativeTurnIdRef.current || Crypto.randomUUID();
    const sequence = nativeSequenceRef.current + 1;
    const currentSession = sessionRef.current;
    nativeTurnIdRef.current = "";
    nativeSequenceRef.current = sequence;
    nativeSpeakingRef.current = false;
    if (!currentSession || !activeRef.current || mutedRef.current || Date.now() - nativeSpeechStartedAtRef.current < 250 || chunks.length < 2) return;
    const transcription = Symbol("native-transcription");
    const generation = responseGeneration.current;
    const lifecycle = lifecycleRef.current;
    const isCurrent = () => lifecycleRef.current === lifecycle && responseGeneration.current === generation
      && activeRef.current && !mutedRef.current;
    nativeTranscribingRef.current = transcription;
    setState("processing");
    try {
      let transcript = "";
      try {
        const partial = await realtimeVoiceApi.audioChunk(authFetch, currentSession.id, {
          turnId, sequence, audioBase64: pcm16WavBase64(chunks), mimeType: "audio/wav", final: true,
        });
        transcript = partial.transcript.trim();
      } catch (error) {
        if (!isCurrent() || handleConnectionError(error)) return;
        const result = await aiApi.transcribe<{
          transcript?: string;
          text?: string;
          run: { id: string; status: string; transcript?: string; error?: { message?: string } };
        }>(authFetch, pcm16WavBase64(chunks), "audio/wav");
        if (!isCurrent()) return;
        const completed = await waitForAgentRun(authFetch, result.run);
        transcript = String(result.transcript || result.text || completed.transcript || "").trim();
      }
      if (!isCurrent()) return;
      if (!transcript) throw new Error("没有识别到清晰语音");
      if (!activeRef.current || mutedRef.current || sessionRef.current?.id !== currentSession.id) return;
      optionsRef.current.onTranscript(transcript, true);
      await submitTurn(transcript);
    } catch (error) {
      if (!isCurrent()) return;
      if (handleConnectionError(error)) return;
      optionsRef.current.onError(error instanceof Error ? error.message : "连续语音转写失败");
      if (activeRef.current && !mutedRef.current) setState("listening");
    } finally {
      if (nativeTranscribingRef.current === transcription) nativeTranscribingRef.current = null;
    }
  }, [authFetch, handleConnectionError, nativeCaptureBlocked, submitTurn]);

  const handleNativeAudio = useCallback(async (event: AudioDataEvent) => {
    if (!activeRef.current || mutedRef.current || nativeCaptureBlocked() || typeof event.data !== "string") return;
    nativePreRollRef.current.push(event.data);
    nativePreRollRef.current = nativePreRollRef.current.slice(-3);
    if (nativeSpeakingRef.current) {
      nativeChunksRef.current.push(event.data);
      const shouldSendPartial = nativeChunksRef.current.length - nativePartialSentLengthRef.current >= 10;
      const currentSession = sessionRef.current;
      if (shouldSendPartial && currentSession && !nativePartialInFlightRef.current && nativeTurnIdRef.current) {
        const chunks = [...nativeChunksRef.current];
        const lifecycle = lifecycleRef.current;
        const generation = responseGeneration.current;
        const turnId = nativeTurnIdRef.current;
        const sequence = nativeSequenceRef.current + 1;
        nativeSequenceRef.current = sequence;
        nativePartialSentLengthRef.current = chunks.length;
        const partialRequest = Symbol("native-partial");
        nativePartialInFlightRef.current = partialRequest;
        void realtimeVoiceApi.audioChunk(authFetch, currentSession.id, {
          turnId, sequence, audioBase64: pcm16WavBase64(chunks), mimeType: "audio/wav", final: false,
        }).then((result) => {
          if (lifecycleRef.current === lifecycle && responseGeneration.current === generation
            && activeRef.current && !mutedRef.current && !nativeCaptureBlocked()
            && turnId === nativeTurnIdRef.current && result.transcript.trim()) {
            optionsRef.current.onTranscript(result.transcript.trim(), false);
          }
        }).catch((error) => {
          if (lifecycleRef.current === lifecycle && responseGeneration.current === generation && activeRef.current) {
            handleConnectionError(error);
          }
        }).finally(() => {
          if (nativePartialInFlightRef.current === partialRequest) nativePartialInFlightRef.current = null;
        });
      }
    }
    if (nativeChunksRef.current.length > 160) void flushNativeUtterance();
  }, [authFetch, flushNativeUtterance, handleConnectionError, nativeCaptureBlocked]);

  const handleNativeAnalysis = useCallback(async (event: AudioAnalysis) => {
    if (!activeRef.current || mutedRef.current || nativeCaptureBlocked()) return;
    const speaking = event.dataPoints.some((point) => !point.silent && point.rms >= 0.018);
    if (speaking) {
      if (nativeSilenceTimerRef.current) clearTimeout(nativeSilenceTimerRef.current);
      nativeSilenceTimerRef.current = null;
      if (!nativeSpeakingRef.current) {
        nativeSpeakingRef.current = true;
        nativeSpeechStartedAtRef.current = Date.now();
        nativeChunksRef.current = [...nativePreRollRef.current];
        nativeTurnIdRef.current = Crypto.randomUUID();
        nativeSequenceRef.current = 0;
        nativePartialSentLengthRef.current = 0;
      }
      setState("listening");
      return;
    }
    if (nativeSpeakingRef.current && !nativeSilenceTimerRef.current) {
      nativeSilenceTimerRef.current = setTimeout(() => {
        nativeSilenceTimerRef.current = null;
        void flushNativeUtterance();
      }, 650);
    }
  }, [flushNativeUtterance, nativeCaptureBlocked]);

  const updateSession = useCallback((input: { muted: boolean; reconnect: boolean }) => {
    const lifecycle = lifecycleRef.current;
    return sessionUpdaterRef.current!.enqueue(async (current) => {
      const updated = await heartbeatWithVersionRecovery(current, input, {
        heartbeat: async (active, heartbeatInput) => {
          if (active.id !== current.id || lifecycle !== lifecycleRef.current) throw new Error("实时语音会话已变更");
          return (await realtimeVoiceApi.heartbeat(authFetch, active.id, { version: active.version, ...heartbeatInput })).session;
        },
        refresh: async (sessionId) => (await realtimeVoiceApi.events(authFetch, sessionId, Number.MAX_SAFE_INTEGER)).session,
        isVersionConflict: (error) => error instanceof ApiError && error.code === "REALTIME_VOICE_VERSION_CONFLICT",
      });
      if (lifecycle === lifecycleRef.current && (updated.id !== current.id || updated.status !== (input.muted ? "muted" : "active"))) {
        interruptConnection("实时语音状态不一致，已停止持续监听，请重新开启");
      }
      return updated;
    });
  }, [authFetch, interruptConnection]);

  const startWebRecognition = useCallback(function startRecognition(Constructor: new () => Recognition): void {
    const recognition = new Constructor();
    const owner = ownerRef.current;
    let ended = false;
    let finalizedThrough = -1;
    let bargedIn = false;
    const isCurrent = () => recognitionRef.current === recognition && activeRef.current && !mutedRef.current;
    const isListening = () => !ended && isCurrent();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "zh-CN";
    recognition.onstart = () => {
      // Permission may be granted after this specific capture was cancelled.
      if (!isListening()) {
        if (!stopRecognition(recognition) && mountedRef.current && ownerRef.current === owner) {
          optionsRef.current.onError(RELEASE_WARNING);
        }
        return;
      }
      setState(pendingTurnRef.current ? "processing" : "listening");
    };
    const interrupt = () => {
      if (bargedIn || (!pendingTurnRef.current && !hasPendingVoiceOutput())) return;
      bargedIn = true;
      if (pendingTurnRef.current) {
        interruptedRef.current = true;
        pendingTurnRef.current = false;
        responseGeneration.current += 1;
        setState("listening");
      }
      optionsRef.current.onBargeIn();
    };
    recognition.onspeechstart = () => {
      // Speaker audio itself fires speechstart. During playback wait for the
      // first distinguishable interim, even if the server reply is complete.
      if (isListening() && !isVoiceOutputBlockingCapture()) interrupt();
    };
    recognition.onresult = (event: any) => {
      if (!isListening()) return;
      let interim = "";
      // Web Speech results are cumulative. Retire final slots, not phrases:
      // a user can still intentionally say the same command twice.
      for (let index = Math.max(event.resultIndex, finalizedThrough + 1); index < event.results.length; index += 1) {
        const result = event.results[index];
        const text = String(result[0]?.transcript || "").trim();
        if (result.isFinal) finalizedThrough = index;
        if (!text || isLikelyWebVoiceEcho(text)) continue;
        interrupt();
        if (result.isFinal) {
          bargedIn = false;
          optionsRef.current.onTranscript(text, true);
          void submitTurn(text);
        } else interim += text;
      }
      if (interim) optionsRef.current.onTranscript(interim, false);
    };
    recognition.onerror = (event) => {
      if (!isListening()) return;
      if (["not-allowed", "service-not-allowed", "audio-capture"].includes(event?.error)) {
        void stop("麦克风权限或设备不可用，已停止持续监听");
      } else if (event?.error === "network") interruptConnection();
      else if (event?.error === "aborted") {
        void stop("语音识别已中断，如需继续请手动开启");
      } else setState("reconnecting");
    };
    recognition.onend = () => {
      if (!isListening() || restartTimerRef.current !== null) return;
      ended = true;
      setState("reconnecting");
      restartTimerRef.current = setTimeout(() => {
        restartTimerRef.current = null;
        if (!isCurrent()) return;
        if (typeof navigator !== "undefined" && navigator.onLine === false) return interruptConnection();
        try { startRecognition(Constructor); } catch { void stop(); }
      }, 300);
    };
    recognitionRef.current = recognition;
    recognition.start();
  }, [interruptConnection, stop, submitTurn]);

  const toggleMute = useCallback(async () => {
    if (!mountedRef.current || ownerRef.current !== ownership) return false;
    // While permission or startup is pending there is no recorder to pause yet.
    if (startingRef.current) {
      await stop();
      return false;
    }
    const nativeLease = nativeLeaseRef.current;
    const sessionId = sessionRef.current?.id;
    if (!sessionId || !activeRef.current || muteTransitionRef.current) return mutedRef.current;
    const transition = Symbol("mute");
    muteTransitionRef.current = transition;
    let locallyPaused = mutedRef.current;
    const nextMuted = !locallyPaused;
    const stillActive = () => muteTransitionRef.current === transition && activeRef.current && sessionRef.current?.id === sessionId;
    const pauseInput = async () => {
      // Android rejects a second pause. A failed heartbeat does not undo a successful pause.
      if (locallyPaused) return;
      if (Platform.OS === "web") {
        if (!retireRecognition()) await stop(RELEASE_WARNING);
      } else await nativeLease?.run(pauseNativeRecording);
      locallyPaused = true;
    };
    try {
      // Stop locally before waiting for any network request. Coalesce rapid taps.
      if (nextMuted) {
        mutedRef.current = true;
        responseGeneration.current += 1;
        pendingTurnRef.current = false;
        interruptedRef.current = false;
        setState("muted");
        try { optionsRef.current.onStopOutput(); } catch { /* Always release input. */ }
        if (nativeSilenceTimerRef.current) clearTimeout(nativeSilenceTimerRef.current);
        nativeSilenceTimerRef.current = null;
        nativeSpeakingRef.current = false;
        nativeChunksRef.current = [];
        nativePreRollRef.current = [];
        nativeTurnIdRef.current = "";
        nativeTranscribingRef.current = null;
        nativePartialInFlightRef.current = null;
        await pauseInput();
        if (!stillActive()) return mutedRef.current;
      }
      const updated = await updateSession({ muted: nextMuted, reconnect: false });
      if (!updated || !stillActive()) return mutedRef.current;
      if (!nextMuted) {
        // Resume can throw after partially starting the hardware.
        locallyPaused = false;
        if (Platform.OS === "web") {
          const Constructor = recognitionConstructor();
          if (!Constructor) throw new Error("无法恢复持续监听，请重新开启");
          mutedRef.current = false;
          setState("connecting");
          startWebRecognition(Constructor);
        } else await nativeLease?.run(resumeNativeRecording);
        if (!stillActive()) {
          if (nativeLease) await nativeLease.stop().catch(() => undefined);
          return mutedRef.current;
        }
        if (nativeLease) {
          mutedRef.current = false;
          setState("listening");
        }
      }
      return nextMuted;
    } catch (error) {
      if (stillActive()) {
        if (handleConnectionError(error)) return false;
        mutedRef.current = true;
        setState("muted");
        try { await pauseInput(); }
        catch { await stop("静音失败，已结束持续语音，请重新开启"); }
        if (stillActive()) {
          void updateSession({ muted: true, reconnect: false }).catch(() => undefined);
          optionsRef.current.onError(error instanceof Error ? error.message : "静音状态同步失败，请重试");
        }
      }
      return mutedRef.current;
    } finally {
      if (muteTransitionRef.current === transition) muteTransitionRef.current = null;
    }
  }, [handleConnectionError, ownership, pauseNativeRecording, resumeNativeRecording, retireRecognition, startWebRecognition, stop, updateSession]);

  const start = useCallback(async () => {
    if (!mountedRef.current || ownerRef.current !== ownership || optionsRef.current.focused === false || !foregroundRef.current || (Platform.OS === "web" && typeof document !== "undefined" && document.hidden) || startingRef.current || stoppingRef.current || muteTransitionRef.current || activeRef.current) return false;
    setCanRecordOnce(false);
    const RecognitionConstructor = recognitionConstructor();
    const native = Platform.OS === "android" || Platform.OS === "ios";
    if ((!RecognitionConstructor && !native) || !Number.isInteger(optionsRef.current.recipeId) || optionsRef.current.recipeId <= 0) {
      setState("fallback");
      return false;
    }
    setState("connecting");
    startingRef.current = true;
    const lifecycle = ++lifecycleRef.current;
    const isCurrent = () => lifecycleRef.current === lifecycle;
    try {
      const offline = await isVoiceOffline();
      if (!isCurrent()) return false;
      if (offline) {
        interruptConnection();
        return false;
      }
      remote.retryCloses();
      const created = await realtimeVoiceApi.create(authFetch, {
        recipeId: optionsRef.current.recipeId,
        platform: Platform.OS,
        idempotencyKey: `realtime-cooking-${optionsRef.current.recipeId}-${Date.now()}`,
        currentStep: optionsRef.current.currentStep,
        recipeSteps: optionsRef.current.recipeSteps,
        recipeIngredients: optionsRef.current.recipeIngredients,
      });
      if (!isCurrent()) {
        void remote.close(created.session.id);
        return false;
      }
      sessionRef.current = created.session;
      setSession(created.session);
      if (created.session.status !== "active") throw new Error("实时语音会话不可用，请重新开启");
      activeRef.current = true;
      if (RecognitionConstructor) {
        startWebRecognition(RecognitionConstructor);
      } else {
        const permission = await Audio.requestPermissionsAsync();
        if (!isCurrent()) return false;
        if (!permission.granted) throw new Error("未获得麦克风权限，已保留文字和按轮录音");
        const nativeLease = await acquireAudioStudio(stopNativeRecording);
        if (!isCurrent()) { await nativeLease.stop(); return false; }
        nativeLeaseRef.current = nativeLease;
        await nativeLease.run(() => startNativeRecording({
          sampleRate: 16_000, channels: 1, encoding: "pcm_16bit", interval: 100,
          enableProcessing: true, keepFullAnalysis: false, intervalAnalysis: 100,
          segmentDurationMs: 100, features: { rms: true }, output: { primary: { enabled: false } },
          android: { audioFocusStrategy: "communication" }, autoResumeAfterInterruption: false,
          onAudioStream: async event => { if (isCurrent()) await handleNativeAudio(event); },
          onAudioAnalysis: async event => { if (isCurrent()) await handleNativeAnalysis(event); },
          onRecordingInterrupted: () => {
            if (isCurrent() && activeRef.current) {
              void stop("录音被系统中断，已停止持续监听");
              setState("fallback");
            }
          },
        }));
        if (!isCurrent()) {
          await nativeLease.stop().catch(() => undefined);
          return false;
        }
        setState("listening");
      }
      if (!isCurrent()) return false;
      heartbeatRef.current = setInterval(() => {
        // A transition writes its own heartbeat. Never queue the old mute flag behind it.
        if (!isCurrent() || !sessionRef.current || muteTransitionRef.current) return;
        void updateSession({ muted: mutedRef.current, reconnect: false }).catch((error) => {
          if (!isCurrent() || !activeRef.current) return;
          if (!handleConnectionError(error)) {
            optionsRef.current.onError(error instanceof Error ? error.message : "实时语音状态同步失败");
          }
        });
      }, 20_000);
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      await stop(error instanceof Error ? error.message : "实时通道不可用，请重新开启或使用文字输入",
        error instanceof ApiError && (error.status === 404 || error.status >= 500));
      if (!mountedRef.current || ownerRef.current !== ownership || !foregroundRef.current) return false;
      setState("fallback");
      return false;
    } finally {
      startingRef.current = false;
    }
  }, [authFetch, handleConnectionError, handleNativeAnalysis, handleNativeAudio, interruptConnection, startNativeRecording, stopNativeRecording, stop, startWebRecognition, updateSession, ownership, remote]);

  const onOffline = useCallback(() => interruptConnection(), [interruptConnection]);
  useVoiceNetwork(onOffline, remote.retryCloses);

  useLayoutEffect(() => {
    ownerRef.current = ownership;
    mountedRef.current = true;
    return () => { mountedRef.current = false; void stop(); };
  }, [stop, ownership]);
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      foregroundRef.current = next === "active";
      if (next !== "active" && (activeRef.current || startingRef.current)) void stop();
    });
    return () => subscription.remove();
  }, [stop]);
  useEffect(() => {
    if (Platform.OS !== "web" || typeof document === "undefined") return;
    const onHidden = () => { if (document.hidden) void stop(); };
    const onPageHide = () => { foregroundRef.current = false; void stop(); };
    const onPageShow = () => { foregroundRef.current = true; };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [stop]);

  return { supported, session, state, canRecordOnce: state === "fallback" && canRecordOnce,
    active: !["off", "fallback"].includes(state), muted: state === "muted", start, stop, toggleMute };
}
