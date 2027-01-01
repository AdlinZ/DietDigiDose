/** No recorder route/AEC verification exists yet. Use half-duplex, not RMS barge-in. */
export const nativeVoiceCaptureMode = "half-duplex" as const;

const pendingOutput = new Set<symbol>();
let quietAfter = 0;
const ECHO_TAIL_MS = 300;
let webPlayback = "";
let forgetPlayback: ReturnType<typeof setTimeout> | undefined;

function normalizedSpeech(text: string) {
  return text.normalize("NFKC").toLowerCase().replace(/[\s,.!?;:。、…‘’“”"'()【】—-]/gu, "");
}

/** Web Speech gives us text, not an isolated microphone signal. Only compare
 * against audio dispatched for playback, never queued or unspoken answers. */
export function noteWebVoicePlayback(text: string) {
  if (!pendingOutput.size) return;
  clearTimeout(forgetPlayback);
  webPlayback = (webPlayback + normalizedSpeech(text)).slice(-512);
}

export function isLikelyWebVoiceEcho(text: string) {
  if (!webPlayback || !isVoiceOutputBlockingCapture()) return false;
  const candidate = normalizedSpeech(text);
  return Boolean(candidate) && webPlayback.includes(candidate);
}

export function hasPendingVoiceOutput() {
  return pendingOutput.size > 0;
}

/** Includes queued audio and synthesis, so gaps between chunks do not reopen capture. */
export function beginVoiceOutput(replace = false) {
  if (replace) {
    pendingOutput.clear();
    clearTimeout(forgetPlayback);
    webPlayback = "";
  }
  const token = Symbol("voice-output");
  pendingOutput.add(token);
  return () => {
    if (!pendingOutput.delete(token)) return;
    if (!pendingOutput.size) {
      quietAfter = Date.now() + ECHO_TAIL_MS;
      if (webPlayback) forgetPlayback = setTimeout(() => { webPlayback = ""; }, ECHO_TAIL_MS);
    }
  };
}

export function isVoiceOutputBlockingCapture() {
  return hasPendingVoiceOutput() || Date.now() < quietAfter;
}
