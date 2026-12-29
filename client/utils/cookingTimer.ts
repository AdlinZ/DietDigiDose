export type CookingTimer = { mode: "countdown" | "stopwatch"; seconds: number; startedAt: number | null; originStep?: number };
export function timerValue(timer: CookingTimer, now: number) {
  const elapsed = timer.startedAt === null ? 0 : Math.max(0, (now - timer.startedAt) / 1000);
  return Math.max(0, timer.seconds + (timer.mode === "countdown" ? -elapsed : elapsed));
}
export function changeTimer(timer: CookingTimer, patch: Partial<CookingTimer>, now: number): CookingTimer {
  const next = { ...timer, seconds: timerValue(timer, now), startedAt: timer.startedAt === null ? null : now, ...patch };
  if (next.mode === "countdown" && next.seconds <= 0) next.startedAt = null;
  return next;
}
export function parseTimer(raw: string | null): CookingTimer | null {
  try {
    const value = JSON.parse(raw || "null");
    if (!value || !["countdown", "stopwatch"].includes(value.mode) || !Number.isFinite(value.seconds) || value.seconds < 0 ||
      !(value.startedAt === null || (Number.isFinite(value.startedAt) && value.startedAt > 0))) return null;
    return { mode: value.mode, seconds: value.seconds, startedAt: value.startedAt, ...(Number.isInteger(value.originStep) && value.originStep >= 0 ? {originStep: value.originStep} : {}) };
  } catch { return null; }
}


// A countdown is offered only for one exact duration at the end of the instruction.
export function exactStepSeconds(value: string): number | undefined {
  const text = value.normalize("NFKC").trim();
  const times = [...text.matchAll(/(\d+(?:\.\d+)?)\s*(小时|分钟|秒钟|秒)/g)];
  if (times.length !== 1) return;
  const match = times[0];
  const before = text.slice(0, match.index);
  const after = text.slice((match.index ?? 0) + match[0].length).trim();
  // Qualifiers can appear before the action, not only before the duration.
  if (!before.trim() ||
      /至少|起码|不少于|不低于|不超过|不多于|至多|最多|超过|大约|约莫|约|大概|将近|接近|差不多|如果|假如|倘若|若|否则|根据.*(?:情况|程度)|视.*(?:情况|程度)/u.test(before) ||
      /[-~～–—至到\d./]\s*$/u.test(before) ||
      !/^(?:(?:即可|为止)\s*)?[。！!；;]?$/u.test(after)) return;
  const seconds = Number(match[1]) * (match[2] === "小时" ? 3600 : match[2] === "分钟" ? 60 : 1);
  return Number.isInteger(seconds) && seconds > 0 ? seconds : undefined;
}
