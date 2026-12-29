import { replyFailure, shiyuError, visibleScanError, scanFailure } from "./errorCopy";

test.each([
  [{ name: "ApiTransportError" }, "检查网络"],
  [{ status: 504 }, "没收到结果"],
  [{ status: 401 }, "重新登录"],
  [{ status: 403 }, "没有权限"],
  [{ status: 413 }, "图片太大"],
  [{ code: "AI_RATE_LIMITED" }, "过一会儿"],
  [{ code: "AI_NETWORK_ERROR" }, "暂时不可用"],
  [{ code: "AI_CONFIGURATION_SNAPSHOT_LOST" }, "重试任务"],
])("shows a next action without echoing provider details for %j", (error, hint) => {
  expect(shiyuError({ ...error, message: "upstream/internal details" }, replyFailure)).toContain(hint);
});

test("unknown and historical scan errors do not expose implementation details", () => {
  expect(shiyuError(new Error("upstream/internal details"), replyFailure)).toBe(replyFailure);
  expect(visibleScanError("upstream/internal details")).toBe(scanFailure);
});
