import { beginVoiceOutput, isLikelyWebVoiceEcho, isVoiceOutputBlockingCapture, nativeVoiceCaptureMode, noteWebVoicePlayback } from "./voiceCaptureGate";

describe("native echo safety", () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { const finish = beginVoiceOutput(true); finish(); jest.advanceTimersByTime(301); jest.useRealTimers(); });

  it("does not claim AEC or headset detection from communication focus", () => {
    expect(nativeVoiceCaptureMode).toBe("half-duplex");
  });
  it("keeps queued output blocked until the last chunk and echo tail finish", () => {
    const first = beginVoiceOutput(true);
    const second = beginVoiceOutput();
    first();
    expect(isVoiceOutputBlockingCapture()).toBe(true);
    second();
    expect(isVoiceOutputBlockingCapture()).toBe(true);
    jest.advanceTimersByTime(301);
    expect(isVoiceOutputBlockingCapture()).toBe(false);
  });
  it("matches dispatched Web chunks across punctuation, then allows repeats after the tail", () => {
    const first = beginVoiceOutput(true);
    const second = beginVoiceOutput();
    noteWebVoicePlayback("下一");
    expect(isLikelyWebVoiceEcho("下一步")).toBe(false);
    first();
    noteWebVoicePlayback("步，保持中火。");
    expect(isLikelyWebVoiceEcho("下一步！")).toBe(true);
    expect(isLikelyWebVoiceEcho("保持 中火")).toBe(true);
    expect(isLikelyWebVoiceEcho("上一步")).toBe(false);
    second();
    jest.advanceTimersByTime(299);
    expect(isLikelyWebVoiceEcho("下一步")).toBe(true);
    jest.advanceTimersByTime(2);
    expect(isLikelyWebVoiceEcho("下一步")).toBe(false);
    const next = beginVoiceOutput();
    expect(isLikelyWebVoiceEcho("下一步")).toBe(false);
    next();
  });

  it("ignores old completion after replacement or stop", () => {
    const old = beginVoiceOutput(true);
    const current = beginVoiceOutput(true);
    old();
    jest.advanceTimersByTime(1000);
    expect(isVoiceOutputBlockingCapture()).toBe(true);
    current();
    jest.advanceTimersByTime(301);
    expect(isVoiceOutputBlockingCapture()).toBe(false);
  });
});
