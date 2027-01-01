import { createHash } from "node:crypto";
import { apkVerificationTimeoutMs, type AppUpdateRelease } from "@dietdigidose/contracts";

export async function verifyHostedApk(release: AppUpdateRelease, request: typeof fetch = fetch, cancelled?: AbortSignal) {
  const stalled = new AbortController();
  const deadline = AbortSignal.timeout(apkVerificationTimeoutMs(release.sizeBytes));
  const signal = AbortSignal.any([deadline, stalled.signal, ...(cancelled ? [cancelled] : [])]);
  const idle = setTimeout(() => stalled.abort(new DOMException("APK transfer stalled", "TimeoutError")), 30_000);
  try {
    // Only a directly accessible, complete HTTPS artifact may enter a channel manifest.
    const response = await request(release.url, {
      redirect: "manual", signal, headers: { "Accept-Encoding": "identity" },
    });
    if (response.status !== 200 || !response.body || (response.headers.get("content-encoding") ?? "identity") !== "identity") {
      await response.body?.cancel();
      throw new Error("Public APK must return HTTP 200 without login or redirects");
    }
    idle.refresh();
    const length = response.headers.get("content-length");
    if (length !== null && Number(length) !== release.sizeBytes) {
      await response.body.cancel();
      throw new Error("Public APK size differs from the signed local artifact");
    }
    const hash = createHash("sha256");
    let size = 0;
    for await (const chunk of response.body) {
      signal.throwIfAborted();
      if (chunk.length) idle.refresh();
      size += chunk.length;
      if (size > release.sizeBytes) throw new Error("Public APK exceeds the expected size");
      hash.update(chunk);
    }
    signal.throwIfAborted();
    if (size !== release.sizeBytes || hash.digest("hex") !== release.sha256) throw new Error("Public APK checksum or size mismatch");
  } finally {
    clearTimeout(idle);
  }
}
