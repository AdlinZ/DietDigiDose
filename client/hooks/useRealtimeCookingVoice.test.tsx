import React from "react";
import { AppState, Platform } from "react-native";
import renderer, { act } from "react-test-renderer";
import * as Network from "expo-network";
import { Audio } from "expo-av";
import { Base64 } from "js-base64";

import { ApiError, ApiTransportError, aiApi, realtimeVoiceApi, type RealtimeVoiceSession } from "@/services/api";
import { beginVoiceOutput, noteWebVoicePlayback } from "@/services/voiceCaptureGate";
import { useRealtimeCookingVoice } from "./useRealtimeCookingVoice";

const mockStartNativeRecording = jest.fn();
const mockStopNativeRecording = jest.fn();
const mockPauseNativeRecording = jest.fn();
const mockResumeNativeRecording = jest.fn();
const mockAuthFetch = jest.fn();

jest.mock("@/contexts/AuthContext", () => ({ useAuthFetch: () => mockAuthFetch }));
jest.mock("@siteed/audio-studio", () => ({
  useAudioRecorder: () => ({
    startRecording: mockStartNativeRecording,
    stopRecording: mockStopNativeRecording,
    pauseRecording: mockPauseNativeRecording,
    resumeRecording: mockResumeNativeRecording,
  }),
}));
jest.mock("expo-network", () => ({
  addNetworkStateListener: jest.fn(), getNetworkStateAsync: jest.fn(),
}));
jest.mock("expo-av", () => ({ Audio: { requestPermissionsAsync: jest.fn() } }));
jest.mock("expo-crypto", () => {
  let serial = 0;
  return { randomUUID: () => `00000000-0000-4000-8000-${String(++serial).padStart(12, "0")}` };
});
jest.mock("@/services/api", () => {
  class ApiError extends Error {
    status: number;
    code?: string;
    constructor(message: string, status: number, body?: { code?: string }) {
      super(message); this.status = status; this.code = body?.code;
    }
  }
  return {
    ApiError,
    ApiTransportError: class ApiTransportError extends Error {},
    aiApi: { transcribe: jest.fn() },
    waitForAgentRun: jest.fn(),
    realtimeVoiceApi: {
      create: jest.fn(), heartbeat: jest.fn(), events: jest.fn(), close: jest.fn(),
      audioChunk: jest.fn(), turn: jest.fn(),
    },
  };
});

const createdSession: RealtimeVoiceSession = {
  id: "00000000-0000-4000-8000-000000000002",
  recipeId: 42,
  status: "active",
  platform: "android",
  version: 1,
  connectedAt: "2026-09-06T00:00:00.000Z",
  expiresAt: "2026-09-06T02:00:00.000Z",
  metrics: { firstTranscriptMs: null, firstResponseMs: null, interruptions: 0, reconnects: 0, fallbacks: 0 },
};

const options = {
  recipeId: 42,
  currentStep: 0,
  timerSeconds: 0,
  timerRunning: false,
  recipeSteps: ["准备", "完成"],
  recipeIngredients: ["番茄 2个"],
  onTranscript: jest.fn(), onBargeIn: jest.fn(), onStopOutput: jest.fn(), onControl: jest.fn(),
  onAnswerDelta: jest.fn(), onAnswer: jest.fn(), onConfirmationRequired: jest.fn(), onError: jest.fn(),
};

describe("useRealtimeCookingVoice startup cleanup", () => {
  let voice!: ReturnType<typeof useRealtimeCookingVoice>;
  let tree!: renderer.ReactTestRenderer;

  function Harness({ onUpdate, focused = true, scopeKey = "A" }: { onUpdate: (value: ReturnType<typeof useRealtimeCookingVoice>) => void; focused?: boolean; scopeKey?: string }) {
    const value = useRealtimeCookingVoice({ ...options, focused, scopeKey });
    React.useEffect(() => onUpdate(value), [onUpdate, value]);
    return null;
  }

  beforeEach(async () => {
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    jest.clearAllMocks();
    window.addEventListener = jest.fn();
    window.removeEventListener = jest.fn();
    jest.mocked(Network.addNetworkStateListener).mockReturnValue({ remove: jest.fn() });
    jest.mocked(Network.getNetworkStateAsync).mockResolvedValue({ isConnected: true });
    jest.spyOn(AppState, "addEventListener").mockReturnValue({ remove: jest.fn() });
    mockPauseNativeRecording.mockResolvedValue(undefined);
    mockResumeNativeRecording.mockResolvedValue(undefined);
    mockStartNativeRecording.mockResolvedValue(undefined);
    jest.mocked(Audio.requestPermissionsAsync).mockResolvedValue({ granted: true } as never);
    jest.mocked(realtimeVoiceApi.heartbeat).mockImplementation(async (_fetch, _id, input) => ({ session: { ...createdSession, version: input.version + 1, status: input.muted ? "muted" : "active" } }));
    mockStopNativeRecording.mockResolvedValue(undefined);
    jest.mocked(realtimeVoiceApi.create).mockResolvedValue({ session: createdSession, repeated: false });
    jest.mocked(realtimeVoiceApi.close).mockResolvedValue({ session: { ...createdSession, status: "closed" } });
    await act(async () => {
      tree = renderer.create(<Harness onUpdate={(value) => { voice = value; }} />);
    });
  });

  afterEach(async () => {
    await act(async () => { tree.unmount(); });
  });

  it.each(["blur", "account"])("invalidates a late native start on %s and requires explicit restart", async reason => {
    let resolve!: () => void;
    mockStartNativeRecording.mockReturnValueOnce(new Promise<void>(done => { resolve = done; }));
    let starting!: Promise<boolean>;
    await act(async () => { starting = voice.start(); });
    expect(mockStartNativeRecording).toHaveBeenCalledTimes(1);
    const callback = (value: ReturnType<typeof useRealtimeCookingVoice>) => { voice = value; };
    await act(async () => { tree.update(<Harness focused={reason !== "blur"} scopeKey={reason === "account" ? "B" : "A"} onUpdate={callback} />); });
    await act(async () => { resolve(); await starting; });
    expect(voice.active).toBe(false);
    expect(mockStopNativeRecording).toHaveBeenCalled();
    expect(realtimeVoiceApi.close).toHaveBeenCalledWith(mockAuthFetch, createdSession.id);
    await act(async () => { tree.update(<Harness onUpdate={callback} />); });
    expect(mockStartNativeRecording).toHaveBeenCalledTimes(1);
    expect(options.onTranscript).not.toHaveBeenCalled();
    expect(options.onControl).not.toHaveBeenCalled();
  });

  it.each(["start", "failed start", "resume"])("holds the singleton lease across unmount and late %s cleanup", async stage => {
    let hardwareOwner = "none";
    let releaseOperation!: () => void;
    let rejectOperation!: (error: Error) => void;
    let releaseCleanup!: () => void;
    const operation = new Promise<void>((resolve, reject) => { releaseOperation = resolve; rejectOperation = reject; });
    const cleanup = new Promise<void>(resolve => { releaseCleanup = resolve; });
    mockStartNativeRecording.mockImplementation(async () => { hardwareOwner = "new"; });
    mockStopNativeRecording.mockImplementation(async () => { hardwareOwner = "none"; });
    mockStopNativeRecording.mockImplementationOnce(async () => { await cleanup; hardwareOwner = "none"; });
    if (stage === "resume") {
      await act(async () => { await voice.start(); await voice.toggleMute(); });
      mockResumeNativeRecording.mockImplementationOnce(async () => { await operation; hardwareOwner = "old"; });
    } else {
      mockStartNativeRecording.mockImplementationOnce(async () => { await operation; hardwareOwner = "old"; });
    }
    let oldOperation!: Promise<boolean>;
    await act(async () => { oldOperation = stage === "resume" ? voice.toggleMute() : voice.start(); });
    await act(async () => { tree.unmount(); });
    await act(async () => { tree = renderer.create(<Harness onUpdate={value => { voice = value; }} />); });
    let newStart!: Promise<boolean>;
    await act(async () => { newStart = voice.start(); });
    expect(mockStartNativeRecording).toHaveBeenCalledTimes(1);
    expect(mockStopNativeRecording).not.toHaveBeenCalled();
    await act(async () => {
      if (stage === "failed start") rejectOperation(new Error("failed start"));
      else releaseOperation();
    });
    expect(mockStopNativeRecording).toHaveBeenCalledTimes(1);
    expect(mockStartNativeRecording).toHaveBeenCalledTimes(1);
    await act(async () => { releaseCleanup(); await oldOperation; expect(await newStart).toBe(true); });
    expect(hardwareOwner).toBe("new");
    expect(mockStartNativeRecording).toHaveBeenCalledTimes(2);
    expect(mockStopNativeRecording).toHaveBeenCalledTimes(1);
    expect(voice.state).toBe("listening");
  });

  it("does not deliver a late hardware-stop error to a new account", async () => {
    let reject!: (error: Error) => void;
    mockStopNativeRecording.mockReturnValueOnce(new Promise((_resolve, fail) => { reject = fail; }));
    await act(async () => { await voice.start(); });
    let stopping!: Promise<void>;
    await act(async () => { stopping = voice.stop(); });
    await act(async () => { tree.update(<Harness scopeKey="B" onUpdate={value => { voice = value; }} />); });
    await act(async () => { reject(new Error("old hardware error")); await stopping; });
    expect(options.onError).not.toHaveBeenCalled();
  });

  it("a cancelled FIFO waiter never stops or starts the singleton", async () => {
    await act(async () => { await voice.start(); });
    const owner = voice;
    let waiter!: ReturnType<typeof useRealtimeCookingVoice>;
    let waiterTree!: renderer.ReactTestRenderer;
    await act(async () => { waiterTree = renderer.create(<Harness onUpdate={value => { waiter = value; }} />); });
    let waiting!: Promise<boolean>;
    await act(async () => { waiting = waiter.start(); });
    await act(async () => { waiterTree.unmount(); });
    expect(mockStartNativeRecording).toHaveBeenCalledTimes(1);
    expect(mockStopNativeRecording).not.toHaveBeenCalled();
    await act(async () => { await owner.stop(); expect(await waiting).toBe(false); });
    expect(mockStopNativeRecording).toHaveBeenCalledTimes(1);
    expect(mockStartNativeRecording).toHaveBeenCalledTimes(1);
  });

  it("discards speaker output and its pre-roll without RMS interruption or ASR", async () => {
    jest.useFakeTimers();
    const finishOutput = beginVoiceOutput(true);
    try {
      await act(async () => { await voice.start(); });
      const recorder = mockStartNativeRecording.mock.calls[0][0];
      await act(async () => {
        await recorder.onAudioStream({ data: "AAAA" });
        await recorder.onAudioAnalysis({ dataPoints: [{ silent: false, rms: 0.8 }] });
        await recorder.onAudioStream({ data: "AAAA" });
        jest.advanceTimersByTime(300);
        await recorder.onAudioAnalysis({ dataPoints: [{ silent: true, rms: 0 }] });
        jest.advanceTimersByTime(650);
      });
      expect(options.onBargeIn).not.toHaveBeenCalled();
      expect(realtimeVoiceApi.audioChunk).not.toHaveBeenCalled();
      expect(realtimeVoiceApi.turn).not.toHaveBeenCalled();
      // Explicit mute/stop must remain available even when output is active.
      await act(async () => { await voice.toggleMute(); });
      expect(options.onStopOutput).toHaveBeenCalled();
      expect(voice.muted).toBe(true);
      await act(async () => { await voice.toggleMute(); await voice.stop(); });
      expect(voice.state).toBe("off");
    } finally { finishOutput(); jest.setSystemTime(0); beginVoiceOutput(true)(); jest.useRealTimers(); }
  });

  it("resumes clean native capture after output ends and ignores stale recorder callbacks", async () => {
    jest.useFakeTimers();
    try {
      jest.mocked(realtimeVoiceApi.audioChunk).mockResolvedValue({ transcript: "下一步" } as never);
      jest.mocked(realtimeVoiceApi.turn).mockResolvedValue({ intent: "control", action: { action: "NEXT_STEP" } } as never);
      await act(async () => { await voice.start(); });
      const oldRecorder = mockStartNativeRecording.mock.calls[0][0];
      await act(async () => { await voice.stop(); await voice.start(); });
      const recorder = mockStartNativeRecording.mock.calls[1][0];
      const finish = beginVoiceOutput(true);
      await act(async () => { await recorder.onAudioStream({ data: "AAAA" }); });
      finish();
      jest.advanceTimersByTime(301);
      await act(async () => {
        await oldRecorder.onAudioAnalysis({ dataPoints: [{ silent: false, rms: 0.8 }] });
        await oldRecorder.onAudioStream({ data: "AAAA" });
        await recorder.onAudioAnalysis({ dataPoints: [{ silent: false, rms: 0.1 }] });
        await recorder.onAudioStream({ data: "AAAA" });
        await recorder.onAudioStream({ data: "AAAA" });
        jest.advanceTimersByTime(300);
        await recorder.onAudioAnalysis({ dataPoints: [{ silent: true, rms: 0 }] });
        jest.advanceTimersByTime(650);
      });
      expect(realtimeVoiceApi.audioChunk).toHaveBeenCalledTimes(1);
      expect(realtimeVoiceApi.turn).toHaveBeenCalledTimes(1);
      expect(options.onBargeIn).not.toHaveBeenCalled();
    } finally { await act(async () => { await voice.stop(); }); jest.setSystemTime(0); beginVoiceOutput(true)(); jest.useRealTimers(); }
  });

  it("does not cancel a processing turn on unverified native RMS input", async () => {
    jest.useFakeTimers();
    try {
      let resolve!: (value: never) => void;
      jest.mocked(realtimeVoiceApi.audioChunk).mockReturnValueOnce(new Promise(done => { resolve = done; }));
      jest.mocked(realtimeVoiceApi.turn).mockResolvedValue({ intent: "control", action: { action: "NEXT_STEP" } } as never);
      await act(async () => { await voice.start(); });
      const recorder = mockStartNativeRecording.mock.calls[0][0];
      await act(async () => {
        await recorder.onAudioAnalysis({ dataPoints: [{ silent: false, rms: 0.1 }] });
        await recorder.onAudioStream({ data: "AAAA" });
        await recorder.onAudioStream({ data: "AAAA" });
        jest.advanceTimersByTime(300);
        await recorder.onAudioAnalysis({ dataPoints: [{ silent: true, rms: 0 }] });
        jest.advanceTimersByTime(650);
      });
      expect(voice.state).toBe("processing");
      await act(async () => {
        await recorder.onAudioAnalysis({ dataPoints: [{ silent: false, rms: 0.8 }] });
        await recorder.onAudioStream({ data: "AAAA" });
        resolve({ transcript: "下一步" } as never);
      });
      expect(options.onBargeIn).not.toHaveBeenCalled();
      expect(options.onControl).toHaveBeenCalledWith("NEXT_STEP", 0);
      expect(voice.state).toBe("listening");
    } finally { await act(async () => { await voice.stop(); }); jest.useRealTimers(); }
  });

  it("closes the remote session and resets local state when microphone permission is denied", async () => {
    jest.mocked(Audio.requestPermissionsAsync).mockResolvedValue({ granted: false } as never);
    let started = true;

    await act(async () => { started = await voice.start(); });

    expect(started).toBe(false);
    expect(realtimeVoiceApi.close).toHaveBeenCalledWith(expect.any(Function), createdSession.id);
    expect(mockStopNativeRecording).not.toHaveBeenCalled();
    expect(voice.session).toBeNull();
    expect(voice.active).toBe(false);
    expect(voice.state).toBe("fallback");
  });

  it("closes a late created session without starting recording after stop", async () => {
    let resolve!: (value: Awaited<ReturnType<typeof realtimeVoiceApi.create>>) => void;
    jest.mocked(realtimeVoiceApi.create).mockReturnValueOnce(new Promise(done => { resolve = done; }));
    let pending!: Promise<boolean>;
    await act(async () => { pending = voice.start(); });
    await act(async () => { expect(await voice.start()).toBe(false); await voice.stop(); });
    await act(async () => { resolve({ session: createdSession, repeated: false }); expect(await pending).toBe(false); });
    expect(mockStartNativeRecording).not.toHaveBeenCalled();
    expect(realtimeVoiceApi.close).toHaveBeenCalledWith(mockAuthFetch, createdSession.id);
    expect(voice.state).toBe("off");
  });

  it("does not start the microphone after delayed permission resolves on an exited page", async () => {
    let resolve!: (value: never) => void;
    jest.mocked(Audio.requestPermissionsAsync).mockReturnValueOnce(new Promise(done => { resolve = done; }));
    let pending!: Promise<boolean>;
    await act(async () => { pending = voice.start(); });
    await act(async () => { await voice.stop(); });
    await act(async () => { resolve({ granted: true } as never); await pending; });
    expect(mockStartNativeRecording).not.toHaveBeenCalled();
    expect(voice.state).toBe("off");
  });

  it("stops a native recorder that finishes starting after the page exits", async () => {
    let recording = false;
    let release!: () => void;
    mockStartNativeRecording.mockImplementationOnce(async () => {
      await new Promise<void>(resolve => { release = resolve; });
      recording = true;
    });
    mockStopNativeRecording.mockImplementation(async () => { recording = false; });
    let pending!: Promise<boolean>;
    await act(async () => { pending = voice.start(); });
    let stopping!: Promise<void>;
    await act(async () => { stopping = voice.stop(); });
    await act(async () => { release(); expect(await pending).toBe(false); await stopping; });
    expect(recording).toBe(false);
    expect(voice.state).toBe("off");
  });

  it.each(["android", "ios"] as const)("stops active %s capture before remote close and stays off on foreground", async platform => {
    Platform.OS = platform;
    await act(async () => { tree.unmount(); tree = renderer.create(<Harness onUpdate={value => { voice = value; }} />); });
    let recording = false;
    mockStartNativeRecording.mockImplementation(async () => { recording = true; });
    mockStopNativeRecording.mockImplementation(async () => { recording = false; });
    const change = jest.mocked(AppState.addEventListener).mock.calls.at(-1)![1];
    await act(async () => { await voice.start(); });
    expect(recording).toBe(true);
    await act(async () => { change("background"); });
    expect(recording).toBe(false);
    expect(mockStopNativeRecording.mock.invocationCallOrder[0])
      .toBeLessThan(jest.mocked(realtimeVoiceApi.close).mock.invocationCallOrder[0]);
    await act(async () => { expect(await voice.start()).toBe(false); change("active"); });
    expect(mockStartNativeRecording).toHaveBeenCalledTimes(1);
    expect(voice.active).toBe(false);
    await act(async () => { expect(await voice.start()).toBe(true); });
    expect(recording).toBe(true);
  });

  it("invalidates pending startup when the app backgrounds", async () => {
    let onChange!: (state: "background") => void;
    const spy = jest.spyOn(AppState, "addEventListener").mockImplementation((_event, listener) => {
      onChange = listener;
      return { remove: jest.fn() };
    });
    await act(async () => { tree.unmount(); tree = renderer.create(<Harness onUpdate={value => { voice = value; }} />); });
    let resolve!: (value: Awaited<ReturnType<typeof realtimeVoiceApi.create>>) => void;
    jest.mocked(realtimeVoiceApi.create).mockReturnValueOnce(new Promise(done => { resolve = done; }));
    let pending!: Promise<boolean>;
    await act(async () => { pending = voice.start(); onChange("background"); });
    await act(async () => { resolve({ session: createdSession, repeated: false }); await pending; });
    expect(mockStartNativeRecording).not.toHaveBeenCalled();
    expect(voice.state).toBe("off");
    spy.mockReturnValue({ remove: jest.fn() });
  });

  it("does not upload fallback audio when a pending transcription fails after mute", async () => {
    jest.useFakeTimers();
    try {
      let reject!: (error: Error) => void;
      jest.mocked(realtimeVoiceApi.audioChunk).mockReturnValueOnce(new Promise((_done, fail) => { reject = fail; }));
      await act(async () => { await voice.start(); });
      const recorder = mockStartNativeRecording.mock.calls[0][0];
      await act(async () => {
        await recorder.onAudioAnalysis({ dataPoints: [{ silent: false, rms: 0.1 }] });
        await recorder.onAudioStream({ data: "AAAA" });
        await recorder.onAudioStream({ data: "AAAA" });
        jest.advanceTimersByTime(300);
        await recorder.onAudioAnalysis({ dataPoints: [{ silent: true, rms: 0 }] });
        jest.advanceTimersByTime(650);
      });
      expect(realtimeVoiceApi.audioChunk).toHaveBeenCalled();
      await act(async () => { await voice.toggleMute(); reject(new Error("offline")); });
      expect(aiApi.transcribe).not.toHaveBeenCalled();
      expect(realtimeVoiceApi.turn).not.toHaveBeenCalled();
      expect(voice.state).toBe("muted");
    } finally { await act(async () => { await voice.stop(); }); jest.setSystemTime(0); beginVoiceOutput(true)(); jest.useRealTimers(); }
  });

  it("ignores recorder interruption callbacks from a closed session", async () => {
    await act(async () => { await voice.start(); });
    const oldRecorder = mockStartNativeRecording.mock.calls[0][0];
    await act(async () => { await voice.stop(); await voice.start(); });
    const stops = mockStopNativeRecording.mock.calls.length;
    await act(async () => { oldRecorder.onRecordingInterrupted(); });
    expect(mockStopNativeRecording).toHaveBeenCalledTimes(stops);
    expect(voice.state).toBe("listening");
  });

  it("stops capture when Web microphone permission is revoked", async () => {
    Object.defineProperty(Platform, "OS", { value: "web", configurable: true });
    const recognizers: Array<{ onerror?: (event: { error: string }) => void }> = [];
    let recording = false;
    Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: class {
      constructor() { recognizers.push(this); }
      onerror?: (event: { error: string }) => void;
      start() { recording = true; }
      abort() { recording = false; }
    } });
    try {
      await act(async () => { await voice.start(); });
      await act(async () => { recognizers[0].onerror!({ error: "not-allowed" }); });
      expect(recording).toBe(false);
      expect(voice.state).toBe("off");
      expect(options.onStopOutput).toHaveBeenCalled();
    } finally { Reflect.deleteProperty(window, "SpeechRecognition"); }
  });

  it("closes the remote session and releases partial recording state when native startup fails", async () => {
    jest.mocked(Audio.requestPermissionsAsync).mockResolvedValue({ granted: true } as never);
    mockStartNativeRecording.mockRejectedValue(new Error("native recorder failed"));
    let started = true;

    await act(async () => { started = await voice.start(); });

    expect(started).toBe(false);
    expect(realtimeVoiceApi.close).toHaveBeenCalledWith(expect.any(Function), createdSession.id);
    expect(mockStopNativeRecording).toHaveBeenCalled();
    expect(voice.session).toBeNull();
    expect(voice.state).toBe("fallback");
    expect(options.onError).toHaveBeenCalledWith("native recorder failed");
  });
  it.each(["create", "permission", "start"])("cancels pending %s when mute is pressed before capture is ready", async stage => {
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let recording = false;
    if (stage === "create") jest.mocked(realtimeVoiceApi.create).mockImplementationOnce(async () => {
      await gate;
      return { session: createdSession, repeated: false };
    });
    if (stage === "permission") jest.mocked(Audio.requestPermissionsAsync).mockImplementationOnce(async () => {
      await gate;
      return { granted: true } as never;
    });
    mockStartNativeRecording.mockImplementation(async () => {
      if (stage === "start") await gate;
      recording = true;
    });
    mockStopNativeRecording.mockImplementation(async () => { recording = false; });
    mockPauseNativeRecording.mockImplementation(async () => { recording = false; });
    let starting!: Promise<boolean>;
    let cancelling!: Promise<boolean>;
    await act(async () => { starting = voice.start(); });
    expect(voice.state).toBe("connecting");
    await act(async () => { cancelling = voice.toggleMute(); });
    await act(async () => { release(); await Promise.all([starting, cancelling]); });
    expect(recording).toBe(false);
    expect(voice.active).toBe(false);
    expect(voice.session).toBeNull();
    expect(mockStartNativeRecording).toHaveBeenCalledTimes(stage === "start" ? 1 : 0);
    expect(realtimeVoiceApi.close).toHaveBeenCalledTimes(1);
    expect(realtimeVoiceApi.heartbeat).not.toHaveBeenCalled();
  });

  it("does not queue the old mute flag behind a resume spanning a periodic heartbeat", async () => {
    jest.useFakeTimers();
    let recording = false;
    mockStartNativeRecording.mockImplementation(async () => { recording = true; });
    mockPauseNativeRecording.mockImplementation(async () => { recording = false; });
    mockResumeNativeRecording.mockImplementation(async () => { recording = true; });
    mockStopNativeRecording.mockImplementation(async () => { recording = false; });
    try {
      await act(async () => { await voice.start(); await voice.toggleMute(); });
      // Resume just before the scheduled heartbeat. Its response arrives 200 ms later.
      await act(async () => { jest.advanceTimersByTime(19_900); });
      let resume!: Promise<boolean>;
      jest.mocked(realtimeVoiceApi.heartbeat).mockImplementationOnce(async () => {
        await new Promise(resolve => setTimeout(resolve, 200));
        return { session: { ...createdSession, version: 3 } };
      });
      await act(async () => { resume = voice.toggleMute(); });
      expect(recording).toBe(false);
      await act(async () => { jest.advanceTimersByTime(200); await resume; });
      expect(recording).toBe(true);
      expect(voice.state).toBe("listening");
      expect(voice.session?.status).toBe("active");
      expect(jest.mocked(realtimeVoiceApi.heartbeat).mock.calls.map(([, , input]) => input.muted)).toEqual([true, false]);
      await act(async () => { jest.advanceTimersByTime(20_000); });
      expect(realtimeVoiceApi.heartbeat).toHaveBeenLastCalledWith(mockAuthFetch, createdSession.id,
        expect.objectContaining({ muted: false, version: 3 }));
    } finally { jest.useRealTimers(); }
  });

  it("does not resume the recorder when the server still reports a muted session", async () => {
    await act(async () => { await voice.start(); await voice.toggleMute(); });
    jest.mocked(realtimeVoiceApi.heartbeat).mockResolvedValueOnce({ session: { ...createdSession, version: 3, status: "muted" } });
    await act(async () => { await voice.toggleMute(); });
    expect(mockResumeNativeRecording).not.toHaveBeenCalled();
    expect(voice.state).not.toBe("listening");
  });

  async function withWebVoice(run: (instances: WebRecognition[]) => Promise<void>) {
    Platform.OS = "web";
    const instances: WebRecognition[] = [];
    Object.defineProperty(window, "SpeechRecognition", { configurable: true,
      value: class extends WebRecognition { constructor() { super(); instances.push(this); } } });
    jest.useFakeTimers();
    try {
      await act(async () => { tree.unmount(); tree = renderer.create(<Harness onUpdate={value => { voice = value; }} />); });
      await act(async () => { await voice.start(); });
      await run(instances);
    } finally {
      await act(async () => { await voice.stop(); });
      Reflect.deleteProperty(window, "SpeechRecognition");
      jest.setSystemTime(0);
      beginVoiceOutput(true)();
      jest.useRealTimers();
      jest.mocked(realtimeVoiceApi.turn).mockReset();
      jest.mocked(realtimeVoiceApi.events).mockReset();
    }
  }

  class WebRecognition {
    onstart?: () => void;
    onend?: () => void;
    onspeechstart?: () => void;
    onresult?: (event: unknown) => void;
    start() { this.onstart?.(); }
    abort = jest.fn();
    results: Array<{ 0: { transcript: string }; isFinal: boolean }> = [];
    send(text: string, index = 0, final = true) {
      this.results[index] = { 0: { transcript: text }, isFinal: final };
      this.onresult?.({ resultIndex: index, results: this.results });
    }
  }

  it("ignores Web speaker echo, interrupts a pending answer once and discards its late events", async () => {
    await withWebVoice(async ([mic]) => {
      let resolve!: (value: never) => void;
      jest.mocked(realtimeVoiceApi.turn).mockResolvedValueOnce({ turnId: "question", intent: "question" } as never)
        .mockResolvedValue({ intent: "control", action: { action: "PAUSE_TIMER" } } as never);
      jest.mocked(realtimeVoiceApi.events).mockReturnValueOnce(new Promise(done => { resolve = done; }));
      await act(async () => { mic.send("怎么做"); });
      const finish = beginVoiceOutput(true);
      noteWebVoicePlayback("下一步，保持中火。");
      await act(async () => { mic.onspeechstart?.(); mic.send("下一", 1, false); mic.send("下一步！", 1); });
      expect(options.onBargeIn).not.toHaveBeenCalled();
      expect(realtimeVoiceApi.turn).toHaveBeenCalledTimes(1);
      expect(options.onTranscript).toHaveBeenCalledTimes(1);
      await act(async () => { mic.onspeechstart?.(); mic.send("暂停", 2, false); });
      expect(options.onBargeIn).toHaveBeenCalledTimes(1);
      expect(options.onTranscript).toHaveBeenCalledTimes(2);
      finish();
      await act(async () => { mic.send("暂停计时", 2); });
      expect(realtimeVoiceApi.turn).toHaveBeenLastCalledWith(mockAuthFetch, createdSession.id,
        expect.objectContaining({ transcript: "暂停计时", interruptedResponse: true }));
      await act(async () => { resolve({ events: [
        { sequence: 1, type: "response.text.delta", payload: { turnId: "question", delta: "迟到" } },
        { sequence: 2, type: "response.completed", payload: { turnId: "question", text: "旧答案" } },
      ] } as never); });
      expect(options.onBargeIn).toHaveBeenCalledTimes(1);
      expect(options.onControl).toHaveBeenCalledTimes(1);
      expect(options.onAnswerDelta).not.toHaveBeenCalled();
      expect(options.onAnswer).not.toHaveBeenCalled();
    });
  });

  it("stops still-playing Web speech on the first different interim even after response completion", async () => {
    await withWebVoice(async ([mic]) => {
      const finish = beginVoiceOutput(true);
      noteWebVoicePlayback("计时已开始");
      await act(async () => { mic.onspeechstart?.(); mic.send("上一步", 0, false); });
      expect(options.onBargeIn).toHaveBeenCalledTimes(1);
      expect(options.onTranscript.mock.calls).toEqual([["上一步", false]]);
      expect(realtimeVoiceApi.turn).not.toHaveBeenCalled();
      finish();
    });
  });

  it.each(["turn", "events"] as const)("stops before offering per-turn input on a Web %s outage", async phase => {
    await withWebVoice(async ([mic]) => {
      if (phase === "events") jest.mocked(realtimeVoiceApi.turn).mockResolvedValueOnce({
        turnId: "question", intent: "question",
      } as never);
      jest.mocked(realtimeVoiceApi[phase]).mockRejectedValueOnce(new ApiError("通道暂不可用", 503));
      await act(async () => { mic.send("怎么做"); });
      expect(mic.abort).toHaveBeenCalledTimes(1);
      expect(voice.state).toBe("fallback");
      expect(voice.canRecordOnce).toBe(true);
      expect(options.onStopOutput).toHaveBeenCalled();
      await act(async () => { mic.send("上一条的迟到回调", 1); });
      expect(realtimeVoiceApi.turn).toHaveBeenCalledTimes(1);
    });
  });

  it("closes a stalled answer instead of leaving the mic stuck in processing", async () => {
    await withWebVoice(async ([mic]) => {
      jest.mocked(realtimeVoiceApi.turn).mockResolvedValueOnce({ turnId: "question", intent: "question" } as never);
      jest.mocked(realtimeVoiceApi.events).mockResolvedValue({ events: [] } as never);
      await act(async () => { mic.send("怎么做"); });
      await act(async () => { await jest.advanceTimersByTimeAsync(120_500); });
      expect(mic.abort).toHaveBeenCalledTimes(1);
      expect(voice.state).toBe("fallback");
      expect(voice.canRecordOnce).toBe(true);
      expect(options.onError).toHaveBeenCalledWith(expect.stringContaining("超时"));
    });
  });

  it("never offers a second input when Web release is uncertain during an outage", async () => {
    await withWebVoice(async ([mic]) => {
      mic.abort.mockImplementation(() => { throw new Error("synthetic abort failure"); });
      jest.mocked(realtimeVoiceApi.turn).mockRejectedValueOnce(new ApiError("unavailable", 503));
      await act(async () => { mic.send("怎么做"); });
      expect(voice.canRecordOnce).toBe(false);
      expect(options.onError).toHaveBeenCalledWith(expect.stringContaining("无法确认麦克风已关闭"));
    });
  });

  it("deduplicates final Web slots but allows an intentional repeat and a fresh recognizer", async () => {
    await withWebVoice(async instances => {
      const mic = instances[0];
      jest.mocked(realtimeVoiceApi.turn).mockResolvedValue({ intent: "control", action: { action: "NEXT_STEP" } } as never);
      await act(async () => { mic.send("下一步"); });
      await act(async () => { mic.send("下一步"); mic.send("下一步", 1); });
      expect(realtimeVoiceApi.turn).toHaveBeenCalledTimes(2);
      await act(async () => { mic.onend?.(); jest.advanceTimersByTime(320); });
      await act(async () => { mic.send("迟到的指令", 2); instances.at(-1)!.send("下一步"); });
      expect(realtimeVoiceApi.turn).toHaveBeenCalledTimes(3);
      expect(options.onControl).toHaveBeenCalledTimes(3);
      expect(options.onTranscript.mock.calls).toEqual(Array(3).fill(["下一步", true]));
    });
  });

  it.each(["stopped", "muted", "resumed", "offline"])("retires late Web recognition callbacks when %s", async phase => {
    Platform.OS = "web";
    const instances: FakeRecognition[] = [];
    class FakeRecognition {
      recording = false;
      onstart?: () => void;
      onend?: () => void;
      onresult?: (event: unknown) => void;
      constructor() { instances.push(this); }
      start() { this.recording = true; this.onstart?.(); }
      abort() { this.recording = false; }
    }
    Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: FakeRecognition });
    jest.useFakeTimers();
    try {
      await act(async () => { tree.unmount(); tree = renderer.create(<Harness onUpdate={value => { voice = value; }} />); });
      await act(async () => { await voice.start(); });
      const first = instances[0];
      const lateResult = first.onresult!;
      const lateStart = first.onstart!;
      const lateEnd = first.onend!;
      await act(async () => {
        if (phase === "stopped") await voice.stop();
        else if (phase === "offline") {
          (jest.mocked(window.addEventListener).mock.calls.find(([event]) => event === "offline")![1] as () => void)();
        } else {
          await voice.toggleMute();
          if (phase === "resumed") await voice.toggleMute();
        }
      });
      await act(async () => {
        // A queued permission/start callback can arrive after the first abort.
        first.recording = true;
        lateStart();
        lateResult({ resultIndex: 0, results: [{ 0: { transcript: "过期模拟指令" }, isFinal: true }] });
        lateEnd();
        jest.advanceTimersByTime(500);
      });
      expect(first.recording).toBe(false);
      expect(instances.filter(item => item.recording)).toHaveLength(phase === "resumed" ? 1 : 0);
      expect(options.onTranscript).not.toHaveBeenCalled();
      expect(realtimeVoiceApi.turn).not.toHaveBeenCalled();
      expect(voice.state).toBe(phase === "resumed" ? "listening" : phase === "muted" ? "muted" : phase === "offline" ? "fallback" : "off");
    } finally { Reflect.deleteProperty(window, "SpeechRecognition"); jest.useRealTimers(); }
  });

  it("cancels a pending Web end timer across a quick mute and resume", async () => {
    Platform.OS = "web";
    const start = jest.fn();
    const recognizers: { onend?: () => void }[] = [];
    Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: class {
      constructor() { recognizers.push(this); }
      onend?: () => void;
      onstart?: () => void;
      start() { start(); this.onstart?.(); }
      abort = jest.fn();
    } });
    jest.useFakeTimers();
    try {
      await act(async () => { await voice.start(); });
      await act(async () => { recognizers[0].onend!(); await voice.toggleMute(); await voice.toggleMute(); });
      await act(async () => { jest.advanceTimersByTime(500); });
      expect(start).toHaveBeenCalledTimes(2);
      expect(voice.state).toBe("listening");
    } finally { Reflect.deleteProperty(window, "SpeechRecognition"); jest.useRealTimers(); }
  });

  it("starts a fresh session after offline without waiting for a stale resume heartbeat", async () => {
    let release!: () => void;
    const pendingResponse = new Promise<void>(done => { release = done; });
    await act(async () => { await voice.start(); await voice.toggleMute(); });
    jest.mocked(realtimeVoiceApi.heartbeat).mockImplementationOnce(async () => {
      await pendingResponse;
      return { session: { ...createdSession, version: 3 } };
    });
    let pending!: Promise<boolean>;
    await act(async () => { pending = voice.toggleMute(); });
    await act(async () => { networkChange({ isConnected: false }); });
    await act(async () => { networkChange({ isConnected: true }); });
    expect(mockResumeNativeRecording).not.toHaveBeenCalled();
    expect(mockStartNativeRecording).toHaveBeenCalledTimes(1);
    await act(async () => { expect(await voice.start()).toBe(true); });
    let newMute!: Promise<boolean>;
    await act(async () => { newMute = voice.toggleMute(); });
    expect(realtimeVoiceApi.heartbeat).toHaveBeenCalledTimes(3);
    await act(async () => { release(); await Promise.all([pending, newMute]); });
    expect(mockResumeNativeRecording).not.toHaveBeenCalled();
    expect(voice.muted).toBe(true);
    expect(voice.session).toMatchObject({ status: "muted", version: 2 });
  });

  it.each(["muted", "closed", "expired"] as const)("refuses to capture when create returns a %s session", async status => {
    jest.mocked(realtimeVoiceApi.create).mockResolvedValueOnce({ session: { ...createdSession, status }, repeated: true });
    await act(async () => { expect(await voice.start()).toBe(false); });
    expect(Audio.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(mockStartNativeRecording).not.toHaveBeenCalled();
    expect(voice.session).toBeNull();
    expect(realtimeVoiceApi.close).toHaveBeenCalledTimes(1);
  });

  it("closes the original session if a response belongs to a different recorder", async () => {
    await act(async () => { await voice.start(); await voice.toggleMute(); });
    jest.mocked(realtimeVoiceApi.heartbeat).mockResolvedValueOnce({ session: { ...createdSession, id: "unrelated" } });
    await act(async () => { await voice.toggleMute(); });
    expect(mockResumeNativeRecording).not.toHaveBeenCalled();
    expect(voice.active).toBe(false);
    expect(realtimeVoiceApi.close).toHaveBeenCalledWith(mockAuthFetch, createdSession.id);
  });

  it.each(["mute", "resume"])("keeps Android paused after a failed %s heartbeat without issuing a second pause", async target => {
    let recording = false;
    mockStartNativeRecording.mockImplementation(async () => { recording = true; });
    mockStopNativeRecording.mockImplementation(async () => { recording = false; });
    mockPauseNativeRecording.mockImplementation(async () => {
      // AudioStudio's Android recorder rejects a duplicate pause.
      if (!recording) throw new Error("NOT_RECORDING_OR_ALREADY_PAUSED");
      recording = false;
    });
    await act(async () => { await voice.start(); });
    if (target === "resume") await act(async () => { await voice.toggleMute(); });
    jest.mocked(realtimeVoiceApi.heartbeat).mockRejectedValueOnce(new ApiError("temporary", 503));
    await act(async () => { await voice.toggleMute(); });
    expect(recording).toBe(false);
    expect(mockPauseNativeRecording).toHaveBeenCalledTimes(1);
    expect(mockResumeNativeRecording).not.toHaveBeenCalled();
    expect(mockStopNativeRecording).not.toHaveBeenCalled();
    expect(voice.muted).toBe(true);
    expect(voice.session?.status).toBe("muted");
  });

  it("pauses the native microphone immediately even while the heartbeat hangs or fails", async () => {
    let recording = false;
    mockStartNativeRecording.mockImplementation(async () => { recording = true; });
    mockPauseNativeRecording.mockImplementation(async () => { recording = false; });
    await act(async () => { await voice.start(); });
    expect(recording).toBe(true);
    let reject!: (error: Error) => void;
    jest.mocked(realtimeVoiceApi.heartbeat).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    let pending!: Promise<boolean>;
    await act(async () => { pending = voice.toggleMute(); });
    expect(mockPauseNativeRecording.mock.invocationCallOrder[0])
      .toBeLessThan(jest.mocked(realtimeVoiceApi.heartbeat).mock.invocationCallOrder[0]);
    expect(recording).toBe(false);
    expect(voice.muted).toBe(true);
    expect(options.onStopOutput).toHaveBeenCalled();
    await act(async () => { reject(new Error("offline")); await pending; });
    expect(recording).toBe(false);
    expect(voice.muted).toBe(true);
  });

  it.each(["HTTP 503", "timeout", "connection lost"])("Web abort precedes a failed DDD heartbeat (%s), without a browser offline event", async failure => {
    Platform.OS = "web";
    let recording = false;
    const order: string[] = [];
    const start = jest.fn(() => { recording = true; });
    Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: class {
      start = start;
      abort() { recording = false; order.push("abort"); }
    } });
    try {
      await act(async () => { await voice.start(); });
      expect(recording).toBe(true);
      jest.mocked(realtimeVoiceApi.heartbeat).mockImplementationOnce(async () => {
        order.push(recording ? "still capturing" : "heartbeat");
        if (failure === "HTTP 503") throw new ApiError("unavailable", 503);
        throw new ApiTransportError(failure, null);
      });
      await act(async () => { await voice.toggleMute(); });
      expect(order).toEqual(["abort", "heartbeat"]);
      expect(recording).toBe(false);
      expect(start).toHaveBeenCalledTimes(1);
      if (failure === "HTTP 503") {
        expect(voice.muted).toBe(true);
        expect(voice.session?.status).toBe("muted");
      } else {
        expect(voice.active).toBe(false);
        expect(options.onError).toHaveBeenCalledWith(expect.stringContaining("请检查网络后手动开启"));
      }
    } finally { Reflect.deleteProperty(window, "SpeechRecognition"); }
  });

  it.each([true, false])("tries stop when Web abort throws and reports unconfirmed release (stop succeeds: %s)", async succeeds => {
    Platform.OS = "web";
    let recording = false;
    const stop = jest.fn(() => {
      if (!succeeds) throw new Error("synthetic stop failure");
      recording = false;
    });
    Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: class {
      start() { recording = true; }
      abort() { throw new Error("synthetic abort failure"); }
      stop = stop;
    } });
    try {
      await act(async () => { await voice.start(); await voice.toggleMute(); });
      expect(stop).toHaveBeenCalledTimes(1);
      if (succeeds) {
        expect(recording).toBe(false);
        expect(voice.muted).toBe(true);
      } else {
        expect(voice.active).toBe(false);
        expect(options.onError).toHaveBeenCalledWith(expect.stringContaining("无法确认麦克风已关闭"));
        expect(realtimeVoiceApi.close).toHaveBeenCalledTimes(1);
      }
    } finally { Reflect.deleteProperty(window, "SpeechRecognition"); }
  });

  it.each(["network", "not-allowed"])("does not hide a failed release behind the Web %s notice", async error => {
    Platform.OS = "web";
    const engines: { onerror?: (event: { error: string }) => void }[] = [];
    Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: class {
      constructor() { engines.push(this); }
      onerror?: (event: { error: string }) => void;
      start = jest.fn();
      abort() { throw new Error("synthetic abort failure"); }
      stop() { throw new Error("synthetic stop failure"); }
    } });
    try {
      await act(async () => { await voice.start(); });
      await act(async () => { engines[0].onerror?.({ error }); });
      expect(voice.active).toBe(false);
      expect(options.onError).toHaveBeenLastCalledWith(expect.stringContaining("无法确认麦克风已关闭"));
    } finally { Reflect.deleteProperty(window, "SpeechRecognition"); }
  });

  it("coalesces rapid Web resume taps and never restarts after stop", async () => {
    Object.defineProperty(Platform, "OS", { value: "web", configurable: true });
    let recording = false;
    const start = jest.fn(() => { if (recording) throw new Error("already started"); recording = true; });
    const abort = jest.fn(() => { recording = false; });
    Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: class {
      start = start;
      abort = abort;
    } });
    try {
      await act(async () => { await voice.start(); await voice.toggleMute(); });
      expect(recording).toBe(false);
      let resolve!: (value: Awaited<ReturnType<typeof realtimeVoiceApi.heartbeat>>) => void;
      jest.mocked(realtimeVoiceApi.heartbeat).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
      let first!: Promise<boolean>;
      await act(async () => { first = voice.toggleMute(); await voice.toggleMute(); });
      await act(async () => { resolve({ session: { ...createdSession, version: 3 } }); await first; });
      expect(recording).toBe(true);
      expect(voice.muted).toBe(false);
      expect(start).toHaveBeenCalledTimes(2);
      await act(async () => { await voice.toggleMute(); });
      jest.mocked(realtimeVoiceApi.heartbeat).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
      await act(async () => { first = voice.toggleMute(); });
      await act(async () => { await voice.stop(); });
      await act(async () => { resolve({ session: { ...createdSession, version: 5 } }); await first; });
      expect(recording).toBe(false);
      expect(voice.state).toBe("off");
      expect(start).toHaveBeenCalledTimes(2);
    } finally {
      Reflect.deleteProperty(window, "SpeechRecognition");
    }
  });

  it("stops a partially resumed native recorder if resume throws", async () => {
    let recording = false;
    mockStartNativeRecording.mockImplementation(async () => { recording = true; });
    mockPauseNativeRecording.mockImplementation(async () => { recording = false; });
    mockResumeNativeRecording.mockImplementation(async () => { recording = true; throw new Error("resume failed"); });
    await act(async () => { await voice.start(); await voice.toggleMute(); });
    await act(async () => { await voice.toggleMute(); });
    expect(recording).toBe(false);
    expect(voice.muted).toBe(true);
  });

  function networkChange(network: Network.NetworkState) {
    const listener = jest.mocked(Network.addNetworkStateListener).mock.calls.at(-1)![0];
    listener(network);
  }

  async function utterance() {
    const recorder = mockStartNativeRecording.mock.calls.at(-1)![0];
    await recorder.onAudioAnalysis({ dataPoints: [{ silent: false, rms: 0.1 }] });
    await recorder.onAudioStream({ data: "AAAA" });
    await recorder.onAudioStream({ data: "AAAA" });
    jest.advanceTimersByTime(300);
    await recorder.onAudioAnalysis({ dataPoints: [{ silent: true, rms: 0 }] });
    jest.advanceTimersByTime(650);
  }

  it("stops locally on a transport heartbeat failure before best-effort close settles", async () => {
    jest.useFakeTimers();
    try {
      jest.mocked(realtimeVoiceApi.heartbeat).mockRejectedValueOnce(new ApiTransportError("offline", null));
      jest.mocked(realtimeVoiceApi.close).mockReturnValueOnce(new Promise(() => { /* Remote close may remain unavailable. */ }));
      await act(async () => { await voice.start(); });
      await act(async () => { jest.advanceTimersByTime(20_000); });
      expect(mockStopNativeRecording).toHaveBeenCalledTimes(1);
      expect(options.onStopOutput).toHaveBeenCalledTimes(1);
      expect(voice.active).toBe(false);
      expect(voice.session).toBeNull();
      await act(async () => { networkChange({ isConnected: true }); jest.advanceTimersByTime(60_000); await voice.stop(); });
      expect(mockStartNativeRecording).toHaveBeenCalledTimes(1);
      expect(mockStopNativeRecording).toHaveBeenCalledTimes(1);
      expect(realtimeVoiceApi.close).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
  });

  it.each([401, 403, 404, 410])("stops on invalid session HTTP %s without claiming network loss", async status => {
    jest.useFakeTimers();
    try {
      jest.mocked(realtimeVoiceApi.heartbeat).mockRejectedValueOnce(new ApiError("expired", status));
      await act(async () => { await voice.start(); });
      await act(async () => { jest.advanceTimersByTime(20_000); });
      expect(voice.active).toBe(false);
      expect(options.onError).toHaveBeenCalledWith(expect.stringContaining("会话已失效"));
    } finally { jest.useRealTimers(); }
  });

  it.each([503, 409, 0])("does not classify HTTP/schema error %s as offline", async status => {
    jest.useFakeTimers();
    try {
      jest.mocked(realtimeVoiceApi.heartbeat).mockRejectedValueOnce(new ApiError("provider or schema failure", status));
      await act(async () => { await voice.start(); });
      await act(async () => { jest.advanceTimersByTime(20_000); });
      expect(voice.state).toBe("listening");
      expect(mockStopNativeRecording).not.toHaveBeenCalled();
      expect(options.onError).toHaveBeenCalledWith("provider or schema failure");
    } finally { await act(async () => { await voice.stop(); }); jest.useRealTimers(); }
  });

  it.each(["resolve", "reject"])("discards pending ASR on network loss (%s), never uploading fallback audio", async result => {
    jest.useFakeTimers();
    try {
      let resolve!: (value: never) => void;
      let reject!: (error: Error) => void;
      jest.mocked(realtimeVoiceApi.audioChunk).mockReturnValueOnce(new Promise((done, fail) => { resolve = done; reject = fail; }));
      await act(async () => { await voice.start(); });
      await act(utterance);
      await act(async () => { networkChange({ isInternetReachable: false }); });
      await act(async () => { if (result === "resolve") resolve({ transcript: "下一步" } as never); else reject(new Error("offline")); });
      expect(options.onTranscript).not.toHaveBeenCalled();
      expect(realtimeVoiceApi.turn).not.toHaveBeenCalled();
      expect(aiApi.transcribe).not.toHaveBeenCalled();
      expect(voice.active).toBe(false);
    } finally { jest.useRealTimers(); }
  });

  it("runs six PCM16 turns with partial + final WAV and drops simulated playback and its tail", async () => {
    jest.useFakeTimers();
    const rounds = [
      ["开始计时", "START_TIMER"], ["暂停计时", "PAUSE_TIMER"], ["继续计时", "START_TIMER"],
      ["下一步", "NEXT_STEP"], ["上一步", "PREV_STEP"], ["增加5分钟", "ADD_TIMER"],
    ];
    // Fixed 100 ms square waves, not speech. Their amplitudes select canned transcripts.
    function frame(id: number) {
      const data = new Uint8Array(3200);
      const view = new DataView(data.buffer);
      for (let i = 0; i < 1600; i++) view.setInt16(2 * i, (i % 40 < 20 ? 1 : -1) * (2000 + id), true);
      return Base64.fromUint8Array(data);
    }
    const packets: Array<{ id: number; header: string; format: number[]; bytes: number }> = [];
    jest.mocked(realtimeVoiceApi.audioChunk).mockImplementation(async (_fetch, _session, input) => {
      const wav = Base64.toUint8Array(input.audioBase64);
      const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
      const id = view.getInt16(44, true) - 2000;
      packets.push({ id, header: String.fromCharCode(...wav.slice(0, 4), ...wav.slice(8, 12)),
        format: [view.getUint16(22, true), view.getUint32(24, true), view.getUint16(34, true)], bytes: wav.byteLength });
      return { transcript: input.final ? rounds[id][0] : rounds[id][0].slice(0, 2) } as never;
    });
    jest.mocked(realtimeVoiceApi.turn).mockImplementation(async (_fetch, _session, input) => ({
      intent: "control", action: { action: rounds.find(([text]) => text === input.transcript)![1] },
    } as never));
    try {
      await act(async () => { await voice.start(); });
      const recorder = mockStartNativeRecording.mock.calls[0][0];
      const send = async (id: number, count: number) => {
        const data = frame(id);
        await recorder.onAudioAnalysis({ dataPoints: [{ silent: false, rms: 0.061 }] });
        for (let i = 0; i < count; i++) {
          await recorder.onAudioStream({ data });
          jest.advanceTimersByTime(100);
        }
      };
      for (const [id, [text]] of rounds.entries()) {
        await act(async () => { await send(id, 11); });
        expect(options.onTranscript).toHaveBeenLastCalledWith(text.slice(0, 2), false);
        expect(realtimeVoiceApi.turn).toHaveBeenCalledTimes(id);
        await act(async () => {
          await recorder.onAudioAnalysis({ dataPoints: [{ silent: true, rms: 0 }] });
          jest.advanceTimersByTime(650);
        });
        expect(options.onTranscript).toHaveBeenLastCalledWith(text, true);
        const finish = beginVoiceOutput(true);
        await act(async () => { await send(99, 10); finish(); await send(99, 2); jest.advanceTimersByTime(101); });
        expect(voice.state).toBe("listening");
      }
      expect(mockStartNativeRecording).toHaveBeenCalledTimes(1);
      expect(options.onControl.mock.calls.map(([action]) => action)).toEqual(rounds.map(([, action]) => action));
      expect(packets).toEqual(rounds.flatMap((_, id) => [10, 11].map(count => ({
        id, header: "RIFFWAVE", format: [1, 16000, 16], bytes: 44 + 3200 * count,
      }))));
      const parts = jest.mocked(realtimeVoiceApi.audioChunk).mock.calls.map(([, , input]) => input);
      expect(parts.map(part => [part.sequence, part.final])).toEqual(rounds.flatMap(() => [[1, false], [2, true]]));
      expect(new Set(parts.map(part => part.turnId)).size).toBe(rounds.length);
      expect(aiApi.transcribe).not.toHaveBeenCalled();
      expect(options.onBargeIn).not.toHaveBeenCalled();
    } finally {
      await act(async () => { await voice.stop(); });
      jest.mocked(realtimeVoiceApi.audioChunk).mockReset();
      jest.mocked(realtimeVoiceApi.turn).mockReset();
      jest.setSystemTime(0);
      beginVoiceOutput(true)();
      jest.useRealTimers();
    }
  });

  it("recovers after mute without waiting for a superseded native transcription", async () => {
    jest.useFakeTimers();
    try {
      let resolve!: (value: never) => void;
      jest.mocked(realtimeVoiceApi.audioChunk).mockReturnValueOnce(new Promise(done => { resolve = done; }))
        .mockResolvedValueOnce({ transcript: "暂停计时" } as never);
      jest.mocked(realtimeVoiceApi.turn).mockResolvedValueOnce({ intent: "control", action: { action: "PAUSE_TIMER" } } as never);
      await act(async () => { await voice.start(); });
      await act(utterance);
      await act(async () => { await voice.toggleMute(); await voice.toggleMute(); });
      await act(utterance);
      await act(async () => { resolve({ transcript: "下一步" } as never); });
      expect(options.onTranscript.mock.calls).toEqual([["暂停计时", true]]);
      expect(options.onControl.mock.calls).toEqual([["PAUSE_TIMER", 0]]);
    } finally {
      await act(async () => { await voice.stop(); });
      jest.mocked(realtimeVoiceApi.audioChunk).mockReset();
      jest.mocked(realtimeVoiceApi.turn).mockReset();
      jest.useRealTimers();
    }
  });

  it("halts on ASR transport failure instead of trying fallback", async () => {
    jest.useFakeTimers();
    try {
      jest.mocked(realtimeVoiceApi.audioChunk).mockRejectedValueOnce(new ApiTransportError("offline", null));
      await act(async () => { await voice.start(); });
      await act(utterance);
      expect(aiApi.transcribe).not.toHaveBeenCalled();
      expect(mockStopNativeRecording).toHaveBeenCalledTimes(1);
      expect(voice.active).toBe(false);
    } finally { jest.useRealTimers(); }
  });

  it("ignores unknown reachability but cancels startup on explicit offline and allows only manual restart", async () => {
    let resolve!: (value: never) => void;
    jest.mocked(Audio.requestPermissionsAsync).mockReturnValueOnce(new Promise(done => { resolve = done; }));
    let pending!: Promise<boolean>;
    await act(async () => { pending = voice.start(); });
    await act(async () => { networkChange({}); });
    expect(voice.state).toBe("connecting");
    await act(async () => { networkChange({ isConnected: false }); });
    await act(async () => { resolve({ granted: true } as never); expect(await pending).toBe(false); networkChange({ isConnected: true }); });
    expect(mockStartNativeRecording).not.toHaveBeenCalled();
    await act(async () => { expect(await voice.start()).toBe(true); });
    expect(mockStartNativeRecording).toHaveBeenCalledTimes(1);
  });

  it.each(["turn", "events"])("discards pending %s responses and stops output on network loss", async phase => {
    jest.useFakeTimers();
    try {
      let resolve!: (value: never) => void;
      jest.mocked(realtimeVoiceApi.audioChunk).mockResolvedValue({ transcript: "下一步" } as never);
      jest.mocked(realtimeVoiceApi.turn).mockResolvedValue({ intent: "answer", turnId: "turn" } as never);
      jest.mocked(realtimeVoiceApi[phase as "turn" | "events"]).mockReturnValueOnce(new Promise(done => { resolve = done; }));
      await act(async () => { await voice.start(); });
      await act(utterance);
      await act(async () => { networkChange({ isConnected: false }); });
      await act(async () => { resolve((phase === "turn"
        ? { intent: "control", action: { action: "NEXT_STEP" } }
        : { events: [{ sequence: 1, type: "response.text.delta", payload: { turnId: "turn", delta: "text" } }, { sequence: 2, type: "response.completed", payload: { turnId: "turn", text: "text" } }] }) as never); });
      expect(options.onControl).not.toHaveBeenCalled();
      expect(options.onAnswerDelta).not.toHaveBeenCalled();
      expect(options.onAnswer).not.toHaveBeenCalled();
      expect(options.onStopOutput).toHaveBeenCalledTimes(1);
    } finally { jest.useRealTimers(); }
  });

  it.each(["network", "aborted"])("never restarts Web recognition after a %s error or offline event", async error => {
    Object.defineProperty(Platform, "OS", { value: "web", configurable: true });
    const start = jest.fn(); const abort = jest.fn();
    const recognitions: any[] = [];
    Object.defineProperty(window, "SpeechRecognition", { configurable: true, value: class {
      constructor() { recognitions.push(this); }
      start = start; abort = abort;
    } });
    jest.useFakeTimers();
    try {
      await act(async () => { tree.unmount(); tree = renderer.create(<Harness onUpdate={value => { voice = value; }} />); });
      await act(async () => { await voice.start(); });
      await act(async () => { recognitions.at(-1).onerror({ error }); recognitions.at(-1).onend();  jest.advanceTimersByTime(1000); });
      expect(start).toHaveBeenCalledTimes(1);
      expect(abort).toHaveBeenCalledTimes(1);
      await act(async () => { await voice.start(); (jest.mocked(window.addEventListener).mock.calls.find(([event]) => event === "offline")![1] as () => void)(); recognitions.at(-1).onend(); jest.advanceTimersByTime(1000); });
      expect(start).toHaveBeenCalledTimes(2);
      expect(abort).toHaveBeenCalledTimes(2);
      expect(voice.active).toBe(false);
    } finally { Reflect.deleteProperty(window, "SpeechRecognition"); jest.useRealTimers(); }
  });

  it("discards partial ASR and buffered audio, with no stale flush after a manual restart", async () => {
    jest.useFakeTimers();
    try {
      let resolve!: (value: never) => void;
      jest.mocked(realtimeVoiceApi.audioChunk).mockReturnValueOnce(new Promise(done => { resolve = done; }));
      await act(async () => { await voice.start(); });
      const recorder = mockStartNativeRecording.mock.calls.at(-1)![0];
      await act(async () => {
        await recorder.onAudioAnalysis({ dataPoints: [{ silent: false, rms: 0.1 }] });
        for (let i = 0; i < 10; i++) await recorder.onAudioStream({ data: "AAAA" });
        await recorder.onAudioAnalysis({ dataPoints: [{ silent: true, rms: 0 }] });
        networkChange({ isConnected: false });
      });
      await act(async () => { await voice.start(); resolve({ transcript: "stale" } as never); jest.advanceTimersByTime(1000); });
      expect(options.onTranscript).not.toHaveBeenCalled();
      expect(realtimeVoiceApi.audioChunk).toHaveBeenCalledTimes(1);
      expect(realtimeVoiceApi.turn).not.toHaveBeenCalled();
      expect(voice.state).toBe("listening");
    } finally { await act(async () => { await voice.stop(); }); jest.useRealTimers(); }
  });

  it("warns if native stop fails rather than claiming the microphone is closed", async () => {
    await act(async () => { await voice.start(); });
    mockStopNativeRecording.mockRejectedValueOnce(new Error("stop failed"));
    await act(async () => { networkChange({ isConnected: false }); });
    expect(options.onError).toHaveBeenCalledWith(expect.stringContaining("无法确认麦克风已关闭"));
    expect(voice.active).toBe(false);
    expect(realtimeVoiceApi.close).toHaveBeenCalledTimes(1);
  });

  it.each(["before", "after"])("retries only the close when its failure arrives %s connectivity returns", async timing => {
    let reject!: (error: Error) => void;
    jest.mocked(realtimeVoiceApi.close).mockReturnValueOnce(new Promise((_resolve, fail) => { reject = fail; }));
    await act(async () => { await voice.start(); });
    await act(async () => { networkChange({ isConnected: false }); });
    expect(mockStopNativeRecording).toHaveBeenCalledTimes(1);
    expect(realtimeVoiceApi.close).toHaveBeenCalledTimes(1);
    const failClose = () => reject(new ApiTransportError("offline", null));
    if (timing === "before") await act(async () => { failClose(); });
    await act(async () => { networkChange({}); networkChange({ isInternetReachable: false }); });
    expect(realtimeVoiceApi.close).toHaveBeenCalledTimes(1);
    await act(async () => { networkChange({ isInternetReachable: true }); });
    if (timing === "after") await act(async () => { failClose(); });
    await act(async () => { networkChange({ isConnected: true }); });
    expect(realtimeVoiceApi.close).toHaveBeenCalledTimes(2);
    expect(realtimeVoiceApi.close).toHaveBeenLastCalledWith(mockAuthFetch, createdSession.id);
    expect(voice.active).toBe(false);
    expect(mockStartNativeRecording).toHaveBeenCalledTimes(1);
    expect(mockResumeNativeRecording).not.toHaveBeenCalled();
    expect(realtimeVoiceApi.heartbeat).not.toHaveBeenCalled();
  });

  it("does not retry a rejected close when connectivity changes", async () => {
    jest.mocked(realtimeVoiceApi.close).mockRejectedValueOnce(new ApiError("expired", 403));
    await act(async () => { await voice.start(); await voice.stop(); });
    await act(async () => { networkChange({ isConnected: true }); });
    expect(realtimeVoiceApi.close).toHaveBeenCalledTimes(1);
  });

  it("unsubscribes from network changes on unmount", async () => {
    const subscription = jest.mocked(Network.addNetworkStateListener).mock.results.at(-1)!.value;
    await act(async () => { tree.unmount(); });
    expect(subscription.remove).toHaveBeenCalledTimes(1);
  });

  it("serializes a pending native resume against manual restart after offline", async () => {
    let recording = false;
    let resolveResume!: () => void;
    mockStartNativeRecording.mockImplementation(async () => { recording = true; });
    mockStopNativeRecording.mockImplementation(async () => { recording = false; });
    mockPauseNativeRecording.mockImplementation(async () => { recording = false; });
    mockResumeNativeRecording.mockImplementationOnce(async () => {
      await new Promise<void>(resolve => { resolveResume = resolve; });
      recording = true;
    });
    await act(async () => { await voice.start(); await voice.toggleMute(); });
    let pending!: Promise<boolean>;
    await act(async () => { pending = voice.toggleMute(); });
    await act(async () => { networkChange({ isConnected: false }); });
    await act(async () => { expect(await voice.start()).toBe(false); });
    expect(recording).toBe(false);
    await act(async () => { resolveResume(); await pending; });
    expect(recording).toBe(false);
    await act(async () => { expect(await voice.start()).toBe(true); });
    expect(recording).toBe(true);
    expect(voice.state).toBe("listening");
    expect(mockStartNativeRecording).toHaveBeenCalledTimes(2);
  });

});
