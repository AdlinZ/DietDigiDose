import { Router } from "express";
import { isAbsolute, join } from "node:path";
import { lstat, open } from "node:fs/promises";
import { APP_UPDATE_MANIFEST_MAX_BYTES, appUpdateManifestSchema, appUpdateQuerySchema } from "@dietdigidose/contracts";
import { sendError } from "../utils/http.js";
import { validateAllowedOrigins } from "../services/appUpdateManifestService.js";

type UpdateOptions = {
  manifestPath?: string;
  allowedOrigins?: string;
  previewDirectory?: string;
};

export function createAppUpdatesRouter(options: UpdateOptions = {
  previewDirectory: process.env.APP_UPDATE_PREVIEW_DIR,
  manifestPath: process.env.APP_UPDATE_MANIFEST_PATH,
  allowedOrigins: process.env.APP_UPDATE_ALLOWED_ORIGINS,
}) {
  const router = Router();
  // Only the dedicated, read-only preview directory is public. The file must be
  // reachable before publication so the publisher can verify its complete body.
  router.get("/preview/:file", async (req, res) => {
    res.set("Cache-Control", "no-store, no-transform");
    const root = options.previewDirectory;
    const name = req.params.file;
    if (!root || !isAbsolute(root) || !/^[a-f0-9]{64}\.apk$/.test(name)) {
      return res.sendStatus(404);
    }
    const path = join(root, name);
    const entry = await lstat(path).catch(() => null);
    if (!entry?.isFile() || !entry.size || entry.size > 512 * 1024 * 1024) return res.sendStatus(404);
    res.set("X-Content-Type-Options", "nosniff");
    res.type("application/vnd.android.package-archive");
    res.sendFile(path, { acceptRanges: false, cacheControl: false, lastModified: false }, (error) => {
      if (!error) return;
      if (res.headersSent) res.destroy();
      else res.status(404).end();
    });
  });

  router.get("/", (req, res) => {
    res.set("Cache-Control", "no-store");
    const query = appUpdateQuerySchema.safeParse(req.query);
    if (!query.success) return sendError(res, 400, "更新检查参数无效", "INVALID_UPDATE_QUERY");
    const unavailable = () => sendError(res, 503, "暂时无法检查更新，请稍后重试", "APP_UPDATES_UNAVAILABLE");
    const { origins, error: originsError } = validateAllowedOrigins(options.allowedOrigins);
    if (!options.manifestPath || originsError || origins.length === 0) return unavailable();
    void (async () => {
      const file = await open(options.manifestPath!, "r");
      let contents: string;
      try {
        const buffer = Buffer.alloc(APP_UPDATE_MANIFEST_MAX_BYTES + 1);
        const { bytesRead } = await file.read(buffer);
        if (bytesRead > APP_UPDATE_MANIFEST_MAX_BYTES) throw new Error("Update manifest is too large");
        contents = buffer.subarray(0, bytesRead).toString("utf8");
      } finally { await file.close(); }
      const manifest = appUpdateManifestSchema.parse(JSON.parse(contents));
      if (manifest.releases.some((release) => !origins.includes(new URL(release.url).origin))) throw new Error("Untrusted APK origin");
      const update = manifest.releases.find((release) => release.applicationId === query.data.applicationId
        && release.channel === query.data.channel && release.buildNumber > query.data.buildNumber) ?? null;
      res.json({ update });
    })().catch(unavailable);
  });
  return router;
}
