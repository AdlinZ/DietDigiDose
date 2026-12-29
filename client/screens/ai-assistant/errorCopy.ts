export const replyFailure = "这次没能回复。你的消息还在，可以稍后再发一次。";
export const scanFailure = "这次没能识别照片。可以稍后再试，或手动录入。";
export const scanUnclear = "没认出照片里的食材。可以换一张更清楚的照片，或手动录入。";
export const scanWaiting = "还没收到识别结果。可以稍后回来查看，先不用再拍。";

export function shiyuError(error: unknown, fallback: string): string {
  const failure = error !== null && typeof error === "object"
    ? error as { name?: unknown; message?: unknown; status?: unknown; code?: unknown }
    : {};
  const { code, status } = failure;
  if (code === "AI_TIMEOUT" || status === 408 || status === 504 ||
    (failure.name === "ApiTransportError" && failure.message === "网络请求超时")) {
    return "这次等得有点久，没收到结果。请稍后再试。";
  }
  if (failure.name === "ApiTransportError") {
    return "暂时连不上食语。检查网络后再试。";
  }
  if (status === 401) return "登录状态已过期，请重新登录后再试。";
  if (status === 403) return "当前账号没有权限完成这项操作。";
  if (status === 413) return "这张图片太大了。换一张，或裁剪后再试。";
  if (code === "AI_RATE_LIMITED" || status === 429) return "食语现在有点忙，请过一会儿再试。";
  if (code === "AI_CONFIGURATION_SNAPSHOT_LOST") return "食语服务重启了。点「重试任务」可以重新开始。";
  if (code === "AI_NOT_CONFIGURED" || code === "AI_PROVIDER_ERROR" || code === "AI_NETWORK_ERROR" ||
    status === 502 || status === 503) {
    return "食语暂时不可用，请稍后再试。";
  }
  return fallback;
}

export function visibleScanError(text?: string): string {
  if ([scanFailure, scanUnclear, scanWaiting, shiyuError({ name: "ApiTransportError" }, ""),
    shiyuError({ status: 504 }, ""), shiyuError({ status: 401 }, ""), shiyuError({ status: 429 }, ""),
    shiyuError({ status: 503 }, "")].some(copy => copy === text)) return text!;
  return scanFailure;
}
