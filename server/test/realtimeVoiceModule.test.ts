import assert from "node:assert/strict";
import { setImmediate as waitForImmediate } from "node:timers/promises";
import { describe, test } from "node:test";
import Database from "better-sqlite3";
import { AIMessageChunk } from "@langchain/core/messages";
import { FakeStreamingChatModel } from "@langchain/core/utils/testing";
import { RealtimeVoiceError } from "../src/modules/realtimeVoice/errors.js";
import type { RealtimeVoiceRepository } from "../src/modules/realtimeVoice/repository.js";
import { RealtimeVoiceService } from "../src/modules/realtimeVoice/service.js";
import { SqliteRealtimeVoiceRepository } from "../src/modules/realtimeVoice/sqliteRepository.js";
import type { RealtimeVoiceEvent, RealtimeVoiceSession, RealtimeVoiceTurn, TranscriptChunk } from "../src/modules/realtimeVoice/types.js";
import { StructuredReplyDecoder, StructuredReplyStreamHandler } from "../src/services/agent/replyStream.js";

function activeSession(overrides: Partial<RealtimeVoiceSession> = {}): RealtimeVoiceSession {
  return { id: "session-1", userId: 42, recipeId: 7, status: "active", platform: "ios", context: { recipeTitle: "番茄炒蛋" },
    version: 1, connectedAt: new Date(Date.now() - 100).toISOString(), expiresAt: new Date(Date.now() + 60_000).toISOString(),
    firstTranscriptMs: null, firstResponseMs: null, interruptions: 0, reconnects: 0, fallbacks: 0, ...overrides };
}

function fakeRepository(overrides: Partial<RealtimeVoiceRepository> = {}) {
  const state = { session: activeSession(), chunks: new Map<string, TranscriptChunk>(), turns: new Map<string, RealtimeVoiceTurn>(),
    events: [] as RealtimeVoiceEvent[], completed: [] as Array<{ text: string; status: string }>, cancelled: [] as string[] };
  const repository: RealtimeVoiceRepository = {
    createSession: async () => ({ status: "created", session: state.session }),
    session: async (_sessionId, userId) => userId === state.session.userId ? state.session : null,
    heartbeat: async (_sessionId, _userId, version, status, reconnect) => {
      if (version !== state.session.version) return null;
      state.session = { ...state.session, status, version: version + 1, reconnects: state.session.reconnects + Number(reconnect) };
      return state.session;
    },
    transcript: async (_sessionId, turnId, sequence) => state.chunks.get(`${turnId}:${sequence}`) ?? null,
    recordTranscript: async (input) => { state.chunks.set(`${input.turnId}:${input.sequence}`,
      { transcript: input.transcript, final: input.final, latencyMs: input.latencyMs }); },
    turn: async (_sessionId, _userId, turnId) => state.turns.get(turnId) ?? null,
    recordTurnActivity: async () => state.session.interruptions,
    interruptedTurn: async () => ({ id: "old-turn", agentRunId: "old-run" }),
    recordTurn: async (input) => { state.turns.set(input.id, { id: input.id, intent: input.intent, action: input.action,
      agentRunId: input.agentRunId ?? null }); return true; },
    emitEvent: async (_sessionId, type, payload) => { const sequence = state.events.length + 1;
      state.events.push({ sequence, type, payload, createdAt: new Date().toISOString() }); return sequence; },
    appendResponseDelta: async (input) => { const sequence = state.events.length + 1;
      state.events.push({ sequence, type: "response.text.delta", payload: { turnId: input.turnId, index: input.index,
        delta: input.delta, upstream: true }, createdAt: new Date().toISOString() }); return true; },
    events: async (_sessionId, after) => state.events.filter((event) => event.sequence > after),
    completeResponse: async (input) => { state.completed.push({ text: input.text, status: input.status }); },
    recentAnswers: async () => [],
    pendingRuns: async () => ["pending-run"],
    close: async () => { state.session = { ...state.session, status: "closed", version: state.session.version + 1 }; return state.session; },
    ...overrides,
  };
  return { repository, state };
}

function service(repository: RealtimeVoiceRepository, overrides: Partial<ConstructorParameters<typeof RealtimeVoiceService>[1]> = {}) {
  return new RealtimeVoiceService(repository, {
    transcribe: async () => ({ text: "  切好的番茄  " }),
    startRun: async () => ({ run: { id: "run-1", status: "queued" } }),
    waitForRun: async () => ({ id: "run-1", status: "completed", reply: "保持中火翻炒。" }),
    cancelRun: async () => {},
    ...overrides,
  });
}

describe("realtime voice module", () => {
  test("keeps optimistic heartbeats and ownership database-neutral", async () => {
    const { repository, state } = fakeRepository(); const subject = service(repository);
    assert.equal((await subject.heartbeat(42, state.session.id, { version: 1, muted: true, reconnect: true })).session.status, "muted");
    await assert.rejects(() => subject.heartbeat(42, state.session.id, { version: 1 }),
      (error: unknown) => error instanceof RealtimeVoiceError && error.code === "REALTIME_VOICE_VERSION_CONFLICT");
    await assert.rejects(() => subject.sessionEvents(99, state.session.id, 0),
      (error: unknown) => error instanceof RealtimeVoiceError && error.status === 404);
  });

  test("deduplicates transcript chunks and does not retain audio", async () => {
    const { repository, state } = fakeRepository(); let transcriptions = 0;
    const subject = service(repository, { transcribe: async () => { transcriptions += 1; return { text: " 切好的番茄 " }; } });
    const input = { turnId: "turn-a", sequence: 1, audioBase64: "data:audio/webm;base64,YXVkaW8=", mimeType: "audio/webm", final: true };
    assert.equal((await subject.audio(42, state.session.id, input)).transcript, "切好的番茄");
    assert.equal((await subject.audio(42, state.session.id, input)).repeated, true);
    assert.equal(transcriptions, 1);
  });

  test("routes deterministic controls and persistent writes without an Agent Run", async () => {
    const { repository, state } = fakeRepository(); let runs = 0;
    const subject = service(repository, { startRun: async () => { runs += 1; return { run: { id: "unexpected", status: "queued" } }; } });
    const control = await subject.turn(42, state.session.id, { turnId: "turn-control", transcript: "增加5分钟", currentStep: 1, timerSeconds: 0 });
    assert.deepEqual(control.action, { action: "ADD_TIMER", seconds: 300 });
    const confirmation = await subject.turn(42, state.session.id,
      { turnId: "turn-write", transcript: "删除这条库存", currentStep: 1, timerSeconds: 0 });
    assert.equal(confirmation.intent, "confirmation_required");
    assert.equal(confirmation.action?.requiresConfirmation, true);
    const mealPlan = await subject.turn(42, state.session.id,
      { turnId: "turn-meal-plan", transcript: "给我创建一份一周餐单", currentStep: 1, timerSeconds: 0 });
    assert.equal(mealPlan.intent, "confirmation_required");
    assert.equal(runs, 0);
  });

  test("keeps timer continuation distinct from explicit next-step commands", async () => {
    const { repository, state } = fakeRepository(); let runs = 0;
    const subject = service(repository, { startRun: async () => { runs += 1; return { run: { id: "unexpected", status: "queued" } }; } });
    const cases = [
      ["继续计时", "START_TIMER"], ["继续倒计时", "START_TIMER"],
      ["开始倒计时", "START_TIMER"], ["暂停计时", "PAUSE_TIMER"],
      ["继续下一步", "NEXT_STEP"], ["继续", "NEXT_STEP"],
      ["下一步", "NEXT_STEP"], [" 请帮我继续下一步吧。 ", "NEXT_STEP"],
      ["上一步", "PREV_STEP"], ["增加5分钟", "ADD_TIMER"],
      ["请返回上一步吧。", "PREV_STEP"], ["请帮我暂停一下倒计时", "PAUSE_TIMER"], ["帮我开始计时器", "START_TIMER"],
    ];
    for (const [transcript, action] of cases) {
      const result = await subject.turn(42, state.session.id,
        { turnId: transcript, transcript, currentStep: 1, timerSeconds: 30 });
      assert.equal(result.intent, "control", transcript);
      assert.equal(result.action?.action, action, transcript);
    }
    assert.equal(runs, 0);
  });

  test("only explicit timer and previous-step requests control the stove UI", async () => {
    const { repository, state } = fakeRepository();
    const subject = service(repository);
    for (const transcript of ["上一步要加盐吗？", "已返回上一步", "不要暂停计时", "为什么要继续计时", "还要增加5分钟吗", "开始计时？"]) {
      const result = await subject.turn(42, state.session.id,
        { turnId: transcript, transcript, currentStep: 1, timerSeconds: 30 });
      assert.equal(result.intent, "question", transcript);
      assert.equal(result.action, undefined, transcript);
    }
  });

  test("a write mixed with a control still requires confirmation, including on replay", async () => {
    const { repository, state } = fakeRepository();
    const events: string[] = [];
    const record = repository.recordTurn;
    repository.recordTurn = async input => { events.push(input.eventType); return record(input); };
    const subject = service(repository);
    const input = { turnId: "mixed", transcript: "保存饮食记录后开始计时", currentStep: 1, timerSeconds: 30 };
    for (const repeated of [false, true]) {
      const result = await subject.turn(42, state.session.id, input);
      assert.equal(result.intent, "confirmation_required");
      assert.equal(result.action?.requiresConfirmation, true);
      assert.equal(result.repeated, repeated);
    }
    assert.deepEqual(events, ["confirmation.required"]);
  });

  test("marks the old answer cancelled before awaiting the provider and never cancels the new turn", async () => {
    let pending = true;
    const { repository, state } = fakeRepository({ interruptedTurn: async () =>
      pending ? { id: "older", agentRunId: "run-old" } : null });
    const seen: string[] = [];
    const subject = service(repository, { cancelRun: async () => {
      seen.push(...state.events.map(event => event.type));
    } });
    for (const turnId of ["first", "second"]) {
      await subject.turn(42, state.session.id, { turnId, transcript: "暂停计时", currentStep: 1,
        timerSeconds: 30, interruptedResponse: true });
      pending = false;
    }
    assert.deepEqual(seen, ["response.cancelled"]);
    assert.deepEqual(state.events.filter(event => event.type === "response.cancelled")
      .map(event => event.payload.turnId), ["older"]);
  });

  test("answers questions mentioning next steps or continuation instead of advancing", async () => {
    const { repository, state } = fakeRepository(); let runs = 0;
    const subject = service(repository, { startRun: async () => {
      runs += 1; return { run: { id: `question-${runs}`, status: "queued" } };
    } });
    for (const transcript of ["下一步是什么？", "为什么要继续翻炒？", "继续下一步之前要加盐吗？",
      "现在可以继续吗", "不要继续", "下一步需要什么食材", "继续？"]) {
      const result = await subject.turn(42, state.session.id,
        { turnId: transcript, transcript, currentStep: 1, timerSeconds: 30 });
      assert.equal(result.intent, "question", transcript);
      assert.equal(result.action, undefined, transcript);
    }
    assert.equal(runs, 7);
  });

  test("retires the session before asking a slow provider to cancel its work", async () => {
    const { state, repository } = fakeRepository();
    const statuses: string[] = [];
    const subject = service(repository, { cancelRun: async () => { statuses.push(state.session.status); } });
    await subject.close(42, state.session.id);
    assert.deepEqual(statuses, ["closed"]);
  });

  test("streams completed answers, cancels barge-ins, and cancels pending work on close", async () => {
    const { repository, state } = fakeRepository(); const cancelled: string[] = [];
    const subject = service(repository, {
      startRun: async (_userId, _input, _priority, onReplyDelta) => {
        await onReplyDelta?.("run-1", "保持中火");
        await onReplyDelta?.("run-1", "翻炒。");
        return { run: { id: "run-1", status: "queued" } };
      },
      cancelRun: async (_userId, runId) => { cancelled.push(runId); },
    });
    const result = await subject.turn(42, state.session.id,
      { turnId: "turn-question", transcript: "现在火候怎么控制", currentStep: 2, timerSeconds: 30, interruptedResponse: true });
    assert.equal(result.intent, "question");
    await waitForImmediate();
    assert.deepEqual(cancelled, ["old-run"]);
    assert.deepEqual(state.events.filter((event) => event.type === "response.text.delta").map((event) => event.payload.delta),
      ["保持中火", "翻炒。"]);
    assert.deepEqual(state.completed, [{ text: "保持中火翻炒。", status: "completed" }]);
    await subject.close(42, state.session.id);
    assert.deepEqual(cancelled, ["old-run", "pending-run"]);
  });

  test("decodes and batches genuine structured model token deltas", async () => {
    const decoder = new StructuredReplyDecoder();
    assert.equal(decoder.push('```json\n{"rep'), "");
    assert.equal(decoder.push('ly":"先加\\u5c1'), "先加");
    assert.equal(decoder.push('1量水。再翻\\n炒。"}'), "少量水。再翻\n炒。");

    const deltas: string[] = [];
    const handler = new StructuredReplyStreamHandler((delta) => { deltas.push(delta); });
    for (const token of ['{"reply":"保持中火。', '翻炒至蛋液凝固；', '立即关火。"}']) {
      await handler.handleLLMNewToken(token);
    }
    await handler.handleLLMEnd();
    assert.deepEqual(deltas, ["保持中火。", "翻炒至蛋液凝固；", "立即关火。"]);

    const modelDeltas: string[] = [];
    const modelHandler = new StructuredReplyStreamHandler((delta) => { modelDeltas.push(delta); });
    const model = new FakeStreamingChatModel({ sleep: 0, chunks: [
      new AIMessageChunk('{"reply":"上游第一句。'),
      new AIMessageChunk('上游第二句。"}'),
    ] });
    const result = await model.invoke("ignored", { callbacks: [modelHandler] });
    assert.equal(result.content, '{"reply":"上游第一句。上游第二句。"}');
    assert.deepEqual(modelDeltas, ["上游第一句。", "上游第二句。"]);
  });

  function voiceDatabase() {
    const database = new Database(":memory:");
    database.exec(`
      CREATE TABLE realtime_voice_sessions (
        id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, status TEXT NOT NULL,
        expires_at TEXT NOT NULL, first_response_ms INTEGER, first_transcript_ms INTEGER,
        version INTEGER DEFAULT 1, closed_at TEXT, last_heartbeat_at TEXT, interruption_count INTEGER DEFAULT 0,
        connected_at TEXT DEFAULT CURRENT_TIMESTAMP
      );
      CREATE TABLE realtime_voice_turns (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL, user_id INTEGER NOT NULL, agent_run_id TEXT,
        action_json TEXT DEFAULT '{}', intent TEXT NOT NULL DEFAULT 'question', transcript TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT '2027-01-01 00:00:00'
      );
      CREATE TABLE realtime_voice_events (
        session_id TEXT NOT NULL, sequence INTEGER NOT NULL, event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(session_id, sequence)
      );
      INSERT INTO realtime_voice_sessions(id,user_id,status,expires_at)
        VALUES('session-1',42,'active',datetime('now','+1 hour'));
      INSERT INTO realtime_voice_turns(id,session_id,user_id,agent_run_id)
        VALUES('turn-1','session-1',42,'run-1');
    `);
    return { database, repository: new SqliteRealtimeVoiceRepository(database) };
  }


  for (const interruption of ["control", "close"] as const) {
    test(`SQLite cancels an answer still starting at ${interruption} and discards its buffered reply`, async (t) => {
      const { database, repository } = voiceDatabase();
      t.after(() => database.close());
      database.exec("DELETE FROM realtime_voice_turns");
      const cancelled: string[] = [];
      let release!: () => void;
      const startup = new Promise<void>(resolve => { release = resolve; });
      let starts = 0;
      const subject = service(repository, {
        startRun: async (_user, _input, _priority, emit) => {
          starts++;
          await emit?.("late", "过时回答。");
          await startup;
          return { run: { id: "late", status: "queued" } };
        },
        cancelRun: async (_user, id) => { cancelled.push(id); },
      });
      const request = { turnId: "starting", transcript: "现在火候如何", currentStep: 0, timerSeconds: 8 };
      const old = subject.turn(42, "session-1", request);
      await waitForImmediate();
      assert.equal(starts, 1);
      if (interruption === "control") {
        const control = await subject.turn(42, "session-1", { ...request, turnId: "pause", transcript: "暂停计时",
          interruptedResponse: true });
        assert.equal(control.action?.action, "PAUSE_TIMER");
      } else await subject.close(42, "session-1");
      release();
      await assert.rejects(old, (e: unknown) => e instanceof RealtimeVoiceError && e.code === "REALTIME_VOICE_TURN_SUPERSEDED");
      await waitForImmediate();
      assert.deepEqual(cancelled, ["late"]);
      assert.deepEqual(await repository.recentAnswers("session-1", 42), []);
      assert.deepEqual(await repository.pendingRuns("session-1", 42), []);
      const events = await repository.events("session-1", 0);
      if (interruption === "control") {
        assert.deepEqual(events.map(event => event.type), ["control.ready", "response.cancelled"]);
        assert.equal((await subject.turn(42, "session-1", request)).repeated, true);
        assert.equal(starts, 1);
      } else assert.deepEqual(events.map(event => event.type), ["session.closed"]);
    });
  }

  test("does not wait for remote cancellation to acknowledge a local timer command", async () => {
    const { repository, state } = fakeRepository();
    let release!: () => void;
    const cancellation = new Promise<void>(resolve => { release = resolve; });
    let action: unknown;
    const subject = service(repository, { cancelRun: () => cancellation });
    const result = subject.turn(42, state.session.id, { turnId: "pause-now", transcript: "暂停计时",
      currentStep: 0, timerSeconds: 8, interruptedResponse: true }).then(turn => { action = turn.action?.action; });
    await waitForImmediate();
    try {
      assert.equal(state.events[0]?.type, "response.cancelled");
      assert.equal(action, "PAUSE_TIMER");
    } finally { release(); await result; }
  });

  test("injects only this session's recent completed answers with the active recipe step and timer", async () => {
    const { repository, state } = fakeRepository();
    state.session.context = {
      recipeTitle: "番茄豆腐菌菇汤", recipeSteps: ["切配", "把豆腐滑入锅中"], recipeIngredients: ["嫩豆腐 200g", "番茄 2个"],
    };
    const previous = [{ question: "豆腐怎么切", answer: "切成小块。" }];
    const owners: [string, number][] = [];
    repository.recentAnswers = async (id, owner) => { owners.push([id, owner]); return previous; };
    const inputs: Array<Record<string, unknown>> = [];
    const subject = service(repository, { startRun: async (_user, input) => {
      inputs.push(input); return { run: { id: "run-2", status: "queued" } };
    } });
    await subject.turn(42, state.session.id, { turnId: "follow-up", transcript: "接着怎么放进去",
      currentStep: 1, timerSeconds: 37, timerRunning: true });
    assert.deepEqual(owners, [[state.session.id, 42]]);
    assert.deepEqual(inputs[0].messages, [
      { role: "user", content: previous[0].question }, { role: "assistant", content: previous[0].answer },
    ]);
    assert.match(String(inputs[0].prompt), /把豆腐滑入锅中/);
    assert.match(String(inputs[0].prompt), /嫩豆腐 200g/);
    assert.match(String(inputs[0].prompt), /计时中.*37/);
  });

  test("SQLite history is bounded to the last three successful pairs in this user and session", async (t) => {
    const { database, repository } = voiceDatabase();
    t.after(() => database.close());
    for (const i of [1, 2, 3, 4, 5, 6]) {
      database.prepare("INSERT INTO realtime_voice_turns(id,session_id,user_id,agent_run_id,transcript) VALUES(?,?,?,?,?)")
        .run(`q-${i}`, "session-1", 42, `run-q${i}`, `问题${i}`);
      if (i === 5) await repository.emitEvent("session-1", "response.cancelled", { turnId: "q-5" });
      await repository.completeResponse({ sessionId: "session-1", turnId: `q-${i}`, text: `回答${i}`,
        status: i === 6 ? "failed" : "completed", firstResponseMs: 1 });
    }
    assert.deepEqual(await repository.recentAnswers("session-1", 42),
      [2, 3, 4].map(i => ({ question: `问题${i}`, answer: `回答${i}` })));
    assert.deepEqual(await repository.recentAnswers("session-1", 99), []);
    assert.deepEqual(await repository.recentAnswers("session-other", 42), []);
  });

  test("SQLite scopes stream writes, sequences events per session and retains first response timing", async (t) => {
    const { database, repository } = voiceDatabase();
    t.after(() => database.close());
    database.prepare(`INSERT INTO realtime_voice_sessions(id,user_id,status,expires_at)
      VALUES('session-2',42,'active',datetime('now','+1 hour'))`).run();
    const input = { sessionId: "session-1", userId: 42, turnId: "turn-1", runId: "run-1",
      index: 1, delta: "开火", firstResponseMs: 41 };
    assert.equal(await repository.appendResponseDelta({ ...input, userId: 43 }), false);
    assert.equal(await repository.appendResponseDelta({ ...input, runId: "other" }), false);
    assert.equal(await repository.appendResponseDelta(input), true);
    assert.equal(await repository.emitEvent("session-2", "session.started", {}), 1);
    await repository.completeResponse({ ...input, text: "开火", status: "completed", firstResponseMs: 85 });
    assert.deepEqual((await repository.events("session-1", 0)).map(e => e.sequence), [1, 2]);
    assert.equal(database.prepare("SELECT first_response_ms FROM realtime_voice_sessions WHERE id='session-1'").pluck().get(), 41);
  });

  test("SQLite commits only one terminal event when failure races cancellation", async (t) => {
    const { database, repository } = voiceDatabase();
    t.after(() => database.close());
    await repository.emitEvent("session-1", "response.cancelled", { turnId: "turn-1" });
    await repository.emitEvent("session-1", "response.failed", { turnId: "turn-1" });
    await repository.emitEvent("session-1", "response.cancelled", { turnId: "turn-1" });
    assert.deepEqual((await repository.events("session-1", 0)).map(event => event.type), ["response.cancelled"]);
  });

  test("SQLite rejects cancelled, expired and closed answers even without an earlier delta", async (t) => {
    for (const reason of ["cancelled", "closed", "expired"]) {
      const { database, repository } = voiceDatabase();
      t.after(() => database.close());
      if (reason === "cancelled") await repository.emitEvent("session-1", "response.cancelled", { turnId: "turn-1" });
      else if (reason === "closed") database.exec("UPDATE realtime_voice_sessions SET status='closed'");
      else database.exec("UPDATE realtime_voice_sessions SET expires_at=datetime('now','-1 minute')");
      await repository.completeResponse({ sessionId: "session-1", turnId: "turn-1", text: "迟到的回答。",
        status: "completed", firstResponseMs: 75 });
      assert.equal((await repository.events("session-1", 0)).some(event => event.type !== "response.cancelled"), false, reason);
      assert.equal(database.prepare("SELECT first_response_ms FROM realtime_voice_sessions").pluck().get(), null, reason);
    }
  });

  test("SQLite selects the newest pending turn even within one second and ignores terminal replays", async (t) => {
    const { database, repository } = voiceDatabase();
    t.after(() => database.close());
    database.exec(`INSERT INTO realtime_voice_turns(id,session_id,user_id,agent_run_id)
      VALUES('turn-2','session-1',42,'run-2')`);
    assert.equal((await repository.interruptedTurn("session-1", 42))?.id, "turn-2");
    const response = { sessionId: "session-1", turnId: "turn-2", text: "中火。", status: "completed", firstResponseMs: 30 };
    await repository.completeResponse(response);
    await repository.completeResponse(response);
    assert.equal(await repository.appendResponseDelta({ ...response, userId: 42, runId: "run-2", index: 1, delta: "迟到" }), false);
    assert.deepEqual((await repository.events("session-1", 0)).map(event => event.type),
      ["response.text.delta", "response.completed"]);
    assert.equal((await repository.interruptedTurn("session-1", 42))?.id, "turn-1");
    await repository.emitEvent("session-1", "response.cancelled", { turnId: "turn-1" });
    assert.equal(await repository.interruptedTurn("session-1", 42), null);
    assert.deepEqual(await repository.pendingRuns("session-1", 42), []);
  });

  test("SQLite accepts live deltas only for an active, uncancelled turn and avoids completion duplicates", async () => {
    const { database, repository } = voiceDatabase();
    assert.equal(await repository.appendResponseDelta({ sessionId: "session-1", userId: 42, turnId: "turn-1",
      runId: "run-1", index: 0, delta: "保持中火。", firstResponseMs: 25 }), true);
    await repository.completeResponse({ sessionId: "session-1", turnId: "turn-1", text: "保持中火。", status: "completed", firstResponseMs: 50 });
    assert.equal((database.prepare("SELECT COUNT(*) AS count FROM realtime_voice_events WHERE event_type='response.text.delta'")
      .get() as { count: number }).count, 1);
    await repository.emitEvent("session-1", "response.cancelled", { turnId: "turn-1" });
    assert.equal(await repository.appendResponseDelta({ sessionId: "session-1", userId: 42, turnId: "turn-1",
      runId: "run-1", index: 1, delta: "不应写入", firstResponseMs: 25 }), false);
    database.close();
  });
});
