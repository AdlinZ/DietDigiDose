import { randomUUID } from "node:crypto";
import { parseCookingVoiceIntent } from "./intent.js";
import type { RealtimeVoiceRepository } from "./repository.js";
import { RealtimeVoiceError } from "./errors.js";
import type { RealtimeVoiceSession } from "./types.js";

interface SupervisorRun {
  id: string; status: string; reply?: string | null; error?: { message?: string } | null;
}

export interface RealtimeVoiceDependencies {
  transcribe(audioBase64: string, input: { userId: number; mimeType: string; agentName: string; phase: string }): Promise<{ text: string }>;
  startRun(userId: number, input: Record<string, unknown>, priority: number,
    onReplyDelta?: (runId: string, delta: string) => Promise<void> | void): Promise<{ run: SupervisorRun }>;
  waitForRun(runId: string): Promise<SupervisorRun>;
  cancelRun(userId: number, runId: string): Promise<void>;
}

function timestamp(value: string) {
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  return Date.parse(normalized);
}

export function publicRealtimeVoiceSession(session: RealtimeVoiceSession) {
  return { id: session.id, recipeId: session.recipeId, status: session.status, platform: session.platform,
    version: session.version, connectedAt: session.connectedAt, expiresAt: session.expiresAt, metrics: {
      firstTranscriptMs: session.firstTranscriptMs, firstResponseMs: session.firstResponseMs,
      interruptions: session.interruptions, reconnects: session.reconnects, fallbacks: session.fallbacks,
    } };
}

export class RealtimeVoiceService {
  private readonly repository: RealtimeVoiceRepository;
  private readonly dependencies: RealtimeVoiceDependencies;
  constructor(repository: RealtimeVoiceRepository, dependencies: RealtimeVoiceDependencies) {
    this.repository = repository; this.dependencies = dependencies;
  }

  async create(userId: number, input: { recipeId: number; platform: string; idempotencyKey: string; currentStep: number;
    recipeSteps: unknown[]; recipeIngredients: string[] }) {
    const result = await this.repository.createSession({ id: randomUUID(), userId, recipeId: input.recipeId, platform: input.platform,
      idempotencyKey: input.idempotencyKey, context: { currentStep: input.currentStep, recipeSteps: input.recipeSteps,
        recipeIngredients: input.recipeIngredients } });
    if (result.status === "recipe_missing") throw new RealtimeVoiceError(404, "RECIPE_NOT_AVAILABLE", "菜谱不存在或不可用于实时语音");
    return { session: publicRealtimeVoiceSession(result.session), repeated: result.status === "repeated" };
  }

  async heartbeat(userId: number, sessionId: string, input: { version: number; muted?: boolean; reconnect?: boolean }) {
    const session = await this.repository.session(sessionId, userId);
    if (!session || session.status === "closed") throw new RealtimeVoiceError(404, "REALTIME_VOICE_SESSION_NOT_FOUND", "实时语音会话不存在");
    if (session.version !== input.version) throw new RealtimeVoiceError(409, "REALTIME_VOICE_VERSION_CONFLICT", "会话状态已更新");
    const status = input.muted === undefined ? session.status : input.muted ? "muted" : "active";
    const updated = await this.repository.heartbeat(sessionId, userId, input.version, status, Boolean(input.reconnect));
    if (!updated) throw new RealtimeVoiceError(409, "REALTIME_VOICE_VERSION_CONFLICT", "会话状态已更新");
    return { session: publicRealtimeVoiceSession(updated) };
  }

  async audio(userId: number, sessionId: string, input: { turnId: string; sequence: number; audioBase64: string; mimeType: string; final: boolean }) {
    const session = await this.repository.session(sessionId, userId);
    if (!session) throw new RealtimeVoiceError(404, "REALTIME_VOICE_SESSION_NOT_FOUND", "实时语音会话不存在");
    this.assertActive(session);
    const prior = await this.repository.transcript(sessionId, input.turnId, input.sequence);
    if (prior) return { turnId: input.turnId, sequence: input.sequence, transcript: prior.transcript,
      final: prior.final, latencyMs: prior.latencyMs, repeated: true };
    const startedAt = Date.now();
    let result: { text: string };
    try { result = await this.dependencies.transcribe(input.audioBase64, { userId, mimeType: input.mimeType,
      agentName: "RealtimeVoiceAgent", phase: input.final ? "final-transcript" : "partial-transcript" }); }
    catch { throw new RealtimeVoiceError(503, "REALTIME_TRANSCRIPTION_UNAVAILABLE", "增量语音识别暂不可用"); }
    const transcript = result.text.trim(); const latencyMs = Date.now() - startedAt;
    const audioBytes = Math.floor(String(input.audioBase64).replace(/^data:[^,]+,/, "").length * 0.75);
    await this.repository.recordTranscript({ sessionId, turnId: input.turnId, userId, sequence: input.sequence, transcript,
      final: input.final, audioBytes, latencyMs, firstTranscriptMs: Math.max(0, Date.now() - timestamp(session.connectedAt)) });
    return { turnId: input.turnId, sequence: input.sequence, transcript, final: input.final, latencyMs, repeated: false };
  }

  async turn(userId: number, sessionId: string, input: { turnId: string; transcript: string; currentStep: number;
    timerSeconds: number; timerRunning?: boolean; interruptedResponse?: boolean }) {
    const session = await this.repository.session(sessionId, userId);
    if (!session) throw new RealtimeVoiceError(410, "REALTIME_VOICE_SESSION_EXPIRED", "实时语音会话已结束");
    this.assertActive(session);
    const prior = await this.repository.turn(sessionId, userId, input.turnId);
    if (prior) return { turnId: prior.id, intent: prior.intent, action: prior.action, repeated: true };
    const text = String(input.transcript); const parsed = parseCookingVoiceIntent(text);
    const connectedMs = Math.max(0, Date.now() - timestamp(session.connectedAt));
    const expectedInterruptions = await this.repository.recordTurnActivity(sessionId, connectedMs, Boolean(input.interruptedResponse));
    if (expectedInterruptions === null) throw new RealtimeVoiceError(410, "REALTIME_VOICE_SESSION_EXPIRED", "实时语音会话已结束");
    if (input.interruptedResponse) {
      const interrupted = await this.repository.interruptedTurn(sessionId, userId);
      if (interrupted?.agentRunId) {
        // Fence the answer before asking the provider to cancel. Its callback
        // can settle successfully while cancellation is still in flight.
        const sequence = await this.repository.emitEvent(sessionId, "response.cancelled", { turnId: interrupted.id,
          interruptedByTurnId: input.turnId, reason: "barge_in" });
        if (sequence) void this.cancelQuietly(userId, interrupted.agentRunId);
      }
    }
    if (parsed.intent !== "question") {
      const action = parsed.intent === "confirmation_required"
        ? { action: parsed.action, requiresConfirmation: true, message: parsed.message }
        : { action: parsed.action, seconds: parsed.seconds || 0 };
      const recorded = await this.repository.recordTurn({ id: input.turnId, sessionId, userId, transcript: text, intent: parsed.intent,
        expectedInterruptions, action, eventType: parsed.intent === "control" ? "control.ready" : "confirmation.required",
        eventPayload: { turnId: input.turnId, ...action } });
      if (!recorded) throw new RealtimeVoiceError(409, "REALTIME_VOICE_TURN_SUPERSEDED", "会话已结束或已被新一轮打断");
      return { turnId: input.turnId, intent: parsed.intent, action, repeated: false };
    }
    const stream = { text: "", nextIndex: 0, turnReady: false, retired: false, pending: [] as Array<{ runId: string; delta: string }>,
      writes: Promise.resolve() };
    const appendDelta = async (runId: string, delta: string) => {
      const accepted = await this.repository.appendResponseDelta({ sessionId, userId, turnId: input.turnId, runId,
        index: stream.nextIndex, delta, firstResponseMs: Math.max(0, Date.now() - timestamp(session.connectedAt)) });
      if (accepted) { stream.text += delta; stream.nextIndex += 1; }
    };
    const onReplyDelta = (runId: string, delta: string) => {
      if (stream.retired) return Promise.resolve();
      if (!stream.turnReady) { stream.pending.push({ runId, delta }); return Promise.resolve(); }
      stream.writes = stream.writes.then(() => appendDelta(runId, delta));
      return stream.writes;
    };
    const previous = await this.repository.recentAnswers(sessionId, userId);
    const { recipeTitle, recipeSteps, recipeIngredients } = session.context;
    const step = Array.isArray(recipeSteps) ? recipeSteps[input.currentStep] : "";
    const ingredients = Array.isArray(recipeIngredients) ? recipeIngredients.join("；").slice(0, 2000) : "";
    const timer = input.timerRunning ? "计时中" : "计时未运行";
    const response = await this.dependencies.startRun(userId, { modality: "cooking", source: "realtime_cooking_voice", sessionId,
      idempotencyKey: `realtime-voice:${sessionId}:${input.turnId}`,
      messages: previous.flatMap(({ question, answer }) => [
        { role: "user", content: question }, { role: "assistant", content: answer },
      ]),
      prompt: `${text}\n当前菜品：${recipeTitle || "当前菜品"}；食材：${ingredients || "未提供"}；`
        + `第 ${input.currentStep + 1} 步：${step || "未提供"}；${timer}，${input.timerSeconds} 秒。回答限 80 字。`,
      metadata: { realtimeVoiceSessionId: sessionId, turnId: input.turnId, currentStep: input.currentStep,
        timerRunning: Boolean(input.timerRunning) } }, 0, onReplyDelta);
    // Startup can outlive a barge-in or close before we even have a run ID.
    const recorded = await this.repository.recordTurn({ id: input.turnId, sessionId, userId, transcript: text, intent: "question",
      expectedInterruptions, action: {}, agentRunId: response.run.id, eventType: "response.started",
      eventPayload: { turnId: input.turnId, runId: response.run.id } });
    if (!recorded) {
      stream.retired = true;
      stream.pending.length = 0;
      void this.cancelQuietly(userId, response.run.id);
      throw new RealtimeVoiceError(409, "REALTIME_VOICE_TURN_SUPERSEDED", "会话已结束或已被新一轮打断");
    }
    for (const pending of stream.pending.splice(0)) stream.writes = stream.writes.then(() => appendDelta(pending.runId, pending.delta));
    stream.turnReady = true;
    void this.completeRun(userId, sessionId, input.turnId, response.run.id, stream);
    return { turnId: input.turnId, intent: "question", run: response.run, repeated: false };
  }

  async sessionEvents(userId: number, sessionId: string, after: number) {
    const session = await this.repository.session(sessionId, userId);
    if (!session) throw new RealtimeVoiceError(404, "REALTIME_VOICE_SESSION_NOT_FOUND", "实时语音会话不存在");
    return { session: publicRealtimeVoiceSession(session), events: await this.repository.events(sessionId, after) };
  }

  async close(userId: number, sessionId: string) {
    const session = await this.repository.session(sessionId, userId);
    if (!session) throw new RealtimeVoiceError(404, "REALTIME_VOICE_SESSION_NOT_FOUND", "实时语音会话不存在");
    const closed = session.status === "closed" ? session : await this.repository.close(sessionId, userId);
    if (session.status !== "closed") for (const runId of await this.repository.pendingRuns(sessionId, userId)) {
      await this.cancelQuietly(userId, runId);
    }
    return { session: publicRealtimeVoiceSession(closed ?? session) };
  }

  private async cancelQuietly(userId: number, runId: string) {
    // The local terminal event already fences callbacks. A slow cancellation
    // must not delay a pause or a navigation command.
    try { await this.dependencies.cancelRun(userId, runId); } catch { /* already terminal or unavailable */ }
  }

  private assertActive(session: RealtimeVoiceSession) {
    if (!["active", "muted"].includes(session.status) || timestamp(session.expiresAt) <= Date.now())
      throw new RealtimeVoiceError(410, "REALTIME_VOICE_SESSION_EXPIRED", "实时语音会话已结束");
  }
  private async completeRun(userId: number, sessionId: string, turnId: string, runId: string,
    stream: { text: string; nextIndex: number; writes: Promise<void> }) {
    try {
      const run = await this.dependencies.waitForRun(runId);
      await stream.writes;
      const active = await this.repository.session(sessionId, userId);
      if (!active || active.status === "closed" || run.status === "cancelled" || run.status === "expired") return;
      const text = run.reply || run.error?.message || "暂时无法回答，请使用屏幕操作继续烹饪";
      if (stream.text && text.startsWith(stream.text) && text.length > stream.text.length) {
        const delta = text.slice(stream.text.length);
        const accepted = await this.repository.appendResponseDelta({ sessionId, userId, turnId, runId,
          index: stream.nextIndex, delta, firstResponseMs: Math.max(0, Date.now() - timestamp(active.connectedAt)) });
        if (accepted) { stream.text += delta; stream.nextIndex += 1; }
      }
      await this.repository.completeResponse({ sessionId, turnId, text, status: run.status,
        firstResponseMs: Math.max(0, Date.now() - timestamp(active.connectedAt)) });
    } catch { await this.repository.emitEvent(sessionId, "response.failed", { turnId }); }
  }
}
