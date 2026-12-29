import { shiyuError } from "./errorCopy";
import { MEAL_PHOTO_UNCLEAR, readMealPhotoEstimate } from "@/utils/mealPhotoEstimate";
import { normalizeInventoryScanItems } from "@dietdigidose/contracts/inventory-scan";
import type { AgentResponse, AgentRunEvent, AgentRunSummary, Message } from "./types";
const finalRunStatuses = new Set<AgentRunSummary["status"]>(["completed", "cancelled", "expired"]);
function runTimestamp(value: string) {
  return Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(?:\.\d+)?$/.test(value) ? `${value.replace(" ", "T")}Z` : value);
}
export function agentMessageText(run: AgentRunSummary, reply?: string) {
  if (run.status === "failed") return shiyuError(run.error, "这项任务没完成，可以点下方重试。");
  if (run.status === "awaiting_input") return run.pendingInput?.question || "请补充信息以继续当前任务。";
  if (run.status === "awaiting_approval") return "方案已经准备好，请检查并确认下方操作。";
  if (run.status === "cancelled") return "任务已取消；已提交的操作不会自动撤销，请查看操作记录。";
  if (run.status === "expired") return "任务已过期，请新建任务。";
  if (reply || run.reply) return reply || run.reply || "";
  if (run.status === "queued") return "任务正在排队，我会在这里持续更新进度。";
  return "正在处理这项任务…";
}
function receiptMessageText(response: AgentResponse & { items?: unknown }) {
  const { run } = response;
  if (run.status === "queued" || run.status === "running") return "正在识别小票…";
  if (run.status !== "completed") return agentMessageText(run, response.reply);
  const vision = (response.artifacts ?? run.artifacts).find(artifact => artifact.type === "vision")?.data as { items?: unknown } | undefined;
  const items = normalizeInventoryScanItems(vision?.items ?? response.items);
  if (!items.length) return "没有识别到可入库的食材。请换张清晰的小票，或到保鲜库手动录入。";
  const lines = items.map(item => {
    const details = [item.quantity || "数量待确认", item.suggestedStorageLocation,
      item.estimatedExpireDays ? "建议期限 " + item.estimatedExpireDays + " 天（待核对）" : ""];
    return "• " + item.foodName + "：" + details.filter(Boolean).join("，");
  });
  return ["小票识别结果（待核对，未入库）：", "", ...lines, "", "请到保鲜库核对后录入。"].join("\n");
}

function mealPhotoMessageText(response: AgentResponse & { data?: unknown }) {
  const { run } = response;
  if (run.status === "queued" || run.status === "running") return "正在识别餐食照片…";
  if (run.status === "failed") return "餐食照片识别失败，请重试或手动记录。";
  if (run.status !== "completed") return agentMessageText(run);
  const estimate = readMealPhotoEstimate((response.artifacts ?? run.artifacts)
    .find(artifact => artifact.type === "vision")?.data ?? response.data);
  if (!estimate) return MEAL_PHOTO_UNCLEAR;
  const fields = [
    ["分量", estimate.estimatedWeightGrams, "g"],
    ["热量", estimate.calories, " kcal"],
    ["蛋白质", estimate.proteinGrams, "g"],
    ["碳水", estimate.carbsGrams, "g"],
    ["脂肪", estimate.fatGrams, "g"],
  ] as const;
  const lines = fields.flatMap(([label, value, unit]) => value === null ? [] : [`• ${label}：${value}${unit}`]);
  return [
    `识别到：${estimate.foodName}（待核对，未记餐）`,
    ...lines,
    estimate.nameOnly ? "本次只识别菜名，不估算分量或营养。" : lines.length === fields.length ? "以上数值仅为照片估算。" : "未显示的分量或营养数据暂无法估算。",
  ].join("\n");
}

export function mergeTaskResponse(message: Message, response: AgentResponse & { events?: AgentRunEvent[]; items?: unknown; data?: unknown }): Message {
  const previous = message.agentRun;
  if (previous) {
    if (previous.run.id !== response.run.id) return message;
    // SQLite timestamps can tie within a second. These terminal runs cannot
    // restart; preserve the receipt when a delayed response still asks for action.
    // Failed runs are deliberately excluded so explicit retry remains possible.
    if (finalRunStatuses.has(previous.run.status) && previous.run.status !== response.run.status) return message;
    if (runTimestamp(previous.run.updatedAt) > runTimestamp(response.run.updatedAt)) return message;
  }
  const events = [...new Map([...(previous?.events || []), ...(response.events || [])].map((event) => [event.sequence, event])).values()].sort((a, b) => a.sequence - b.sequence);
  const streamStart = [...events].reverse().find((event) => event.eventType === "reply_started")?.sequence;
  const partialReply = streamStart === undefined ? "" : events.filter((event) => event.sequence > streamStart && event.eventType === "reply_delta")
    .map((event) => typeof event.payload?.delta === "string" ? event.payload.delta : "").join("");
  const text = response.run.source === "scan-receipt" ? receiptMessageText(response)
    : response.run.source === "vision-food" ? mealPhotoMessageText(response)
    : response.run.status === "running" && partialReply ? partialReply : agentMessageText(response.run, response.reply);
  return { ...message, text,
    status: response.run.status === "failed" ? "failed" : response.run.status === "completed" ? "completed" : undefined,
    solutionCards: response.solutionCards ?? message.solutionCards,
    responseTimeMs: response.run.durationMs,
    agentRun: { ...previous, connectionError: false, run: response.run, events, actions: response.actions ?? previous?.actions } };
}
