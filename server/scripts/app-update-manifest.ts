import { verifyHostedApk } from "../src/services/verifyHostedApk.js";
export { verifyHostedApk };
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  APP_UPDATE_MANIFEST_MAX_BYTES, appUpdateApplicationIdSchema, appUpdateChannelSchema, appUpdateManifestSchema, appUpdateReleaseSchema,
  computeBuildNumberFromSnapshot, type AppUpdateManifest, type AppUpdateRelease,
} from "@dietdigidose/contracts";

export async function hashApk(filename: string) {
  const hash = createHash("sha256");
  let sizeBytes = 0;
  for await (const chunk of createReadStream(filename)) {
    sizeBytes += chunk.length;
    if (sizeBytes > 512 * 1024 * 1024) throw new Error("APK exceeds the 512 MiB update limit");
    hash.update(chunk);
  }
  if (!sizeBytes) throw new Error("APK is empty");
  return { sha256: hash.digest("hex"), sizeBytes };
}

export function replaceRelease(previous: AppUpdateManifest, release: AppUpdateRelease) {
  const existing = previous.releases.find((item) => item.applicationId === release.applicationId && item.channel === release.channel);
  if (existing && (release.buildNumber < existing.buildNumber
    || (release.buildNumber === existing.buildNumber && JSON.stringify(release) !== JSON.stringify(existing)))) {
    throw new Error("A channel release cannot downgrade or replace an existing build; reserve a new snapshot");
  }
  return appUpdateManifestSchema.parse({ schemaVersion: 1, releases: [
    ...previous.releases.filter((item) => item.applicationId !== release.applicationId || item.channel !== release.channel), release,
  ] });
}

type ChannelTrust = { channel: string; certificate: string; url: string };
type ApkExpectation = ChannelTrust & ({ snapshot: string } | { installedBuildNumber: number });

export function validateApkPublication(manifestXml: string, signatureOutput: string, expected: ApkExpectation) {
  const certificate = expected.certificate.replaceAll(":", "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(certificate)) throw new Error("Expected certificate SHA-256 must be a pinned 64-digit fingerprint");
  // Build Tools used for 26w41a label the sole v2 signer differently from older releases.
  const signers = [...signatureOutput.matchAll(/^(?:Signer #\d+|V2 Signer:) certificate SHA-256 digest: ([a-f0-9]+)\s*$/gim)].map((match) => match[1].toLowerCase());
  if (signers.length !== 1 || signers[0] !== certificate) throw new Error("APK signer does not match the channel certificate");
  const metadata = [...manifestXml.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<meta-data\b[^>]*>/g)].map((match) => match[0]);
  function nativeSetting(key: string) {
    const name = `com.dietdigidose.updates.${key}`;
    const tags = metadata.filter((tag) => /\bandroid:name\s*=\s*["']([^"']+)["']/.exec(tag)?.[1] === name);
    return tags.length === 1 ? /\bandroid:value\s*=\s*["']([^"']+)["']/.exec(tags[0])?.[1] : undefined;
  }
  if (nativeSetting("channel") !== expected.channel) throw new Error("APK native channel differs from the requested release");
  const snapshot = nativeSetting("snapshot");
  if (!snapshot || ("snapshot" in expected
    ? snapshot !== expected.snapshot
    : computeBuildNumberFromSnapshot(snapshot) !== expected.installedBuildNumber)) {
    throw new Error("APK native snapshot does not match the build");
  }
  if (!nativeSetting("origins")?.split(",").includes(new URL(expected.url).origin)) {
    throw new Error("APK native origins must include the download origin");
  }
}

export function validateUpgradeSource(
  source: { applicationId: string; buildNumber: number; xml: string; signature: string },
  target: ChannelTrust & { applicationId: string; buildNumber: number },
) {
  if (source.applicationId !== target.applicationId) throw new Error("Installed APK package differs from the candidate");
  if (!Number.isSafeInteger(source.buildNumber) || source.buildNumber <= 0 || source.buildNumber >= target.buildNumber) {
    throw new Error("Installed APK versionCode must be lower than the candidate");
  }
  const { channel, certificate, url } = target;
  validateApkPublication(source.xml, source.signature, { channel, certificate, url, installedBuildNumber: source.buildNumber });
}

// Node cannot safely launch SDK .bat wrappers directly. Keep APK paths out of cmd.exe.
function runSdk(tool: string, args: string[]) {
  const opts = { encoding: "utf8", timeout: 30_000 } as const;
  if (process.platform !== "win32" || !tool.toLowerCase().endsWith(".bat")) {
    return execFileSync(tool, args, opts);
  }
  const java = process.env.JAVA_HOME ? resolve(process.env.JAVA_HOME, "bin/java.exe") : "java";
  const dir = dirname(resolve(tool));
  switch (basename(tool).toLowerCase()) {
    case "apkanalyzer.bat":
      return execFileSync(java, ["-Dcom.android.sdklib.toolsdir=" + resolve(dir, ".."),
        "-classpath", resolve(dir, "../lib/apkanalyzer-classpath.jar"),
        "com.android.tools.apk.analyzer.ApkAnalyzerCli", ...args], opts);
    case "apksigner.bat":
      return execFileSync(java, ["-jar", resolve(dir, "lib/apksigner.jar"), ...args], opts);
    default:
      throw new Error("Unsupported Android SDK wrapper");
  }
}

export async function main(args = process.argv.slice(2)) {
  const { values } = parseArgs({ args, options: {
    apk: { type: "string" }, url: { type: "string" }, channel: { type: "string" },
    "application-id": { type: "string" }, "release-file": { type: "string" }, "notes-file": { type: "string" },
    previous: { type: "string" }, output: { type: "string" }, apkanalyzer: { type: "string" },
    apksigner: { type: "string" }, "certificate-sha256": { type: "string" },
    "installed-apk": { type: "string" },
    "check-only": { type: "boolean", default: false },
    revoke: { type: "boolean", default: false },
  } });
  const applicationId = appUpdateApplicationIdSchema.parse(values["application-id"]);
  const channel = appUpdateChannelSchema.parse(values.channel);
  const checkOnly = values["check-only"];
  if (checkOnly && (values.revoke || values.output !== undefined)) {
    throw new Error("--check-only cannot revoke or write an output file");
  }
  if (!checkOnly && !values.output) throw new Error("--output must be a new manifest path");
  const previous = values.previous
    ? appUpdateManifestSchema.parse(JSON.parse(await readFile(values.previous, "utf8")))
    : { schemaVersion: 1 as const, releases: [] };
  const installed = values["installed-apk"];
  if (installed !== undefined && (!installed.trim() || values.revoke)) {
    throw new Error("--installed-apk requires an APK path and cannot be used to revoke");
  }
  let installedBuildNumber: number | null = null;
  let manifest: AppUpdateManifest;
  if (values.revoke) {
    if (!values.previous || values.apk || values.url) throw new Error("--revoke requires --previous and no APK or URL");
    manifest = { schemaVersion: 1, releases: previous.releases.filter((item) => item.applicationId !== applicationId || item.channel !== channel) };
  } else {
    if (!values.apk || !values.url || !values["release-file"] || !values["notes-file"] || !values["certificate-sha256"]) {
      throw new Error("Required: --apk --url --application-id --channel --release-file --notes-file --certificate-sha256 and either --output or --check-only; use --previous to preserve other channels");
    }
    const metadata = JSON.parse(await readFile(values["release-file"], "utf8"));
    const apk = resolve(values.apk);
    const analyzer = values.apkanalyzer || process.env.APKANALYZER || "apkanalyzer";
    const signer = values.apksigner || process.env.APKSIGNER || "apksigner";
    const nativeValue = (path: string, name: string) => runSdk(analyzer, ["manifest", name, path]).trim();
    const signature = (path: string) => runSdk(signer, ["verify", "--print-certs", path]);
    const trust = { channel, url: values.url, certificate: values["certificate-sha256"] };
    if (nativeValue(apk, "application-id") !== applicationId || nativeValue(apk, "version-code") !== String(metadata.buildNumber)
      || nativeValue(apk, "version-name") !== metadata.productVersion) throw new Error("Signed APK identity does not match the requested release");
    validateApkPublication(nativeValue(apk, "print"), signature(apk), { ...trust, snapshot: metadata.snapshot });
    const release = appUpdateReleaseSchema.parse({
      schemaVersion: 1, platform: "android", applicationId, channel,
      version: metadata.productVersion, snapshot: metadata.snapshot, buildNumber: metadata.buildNumber,
      url: values.url, ...await hashApk(apk), releaseNotes: await readFile(values["notes-file"], "utf8"), publishedAt: new Date().toISOString(),
    });
    if (installed) {
      const source = resolve(installed);
      installedBuildNumber = Number(nativeValue(source, "version-code"));
      validateUpgradeSource({
        applicationId: nativeValue(source, "application-id"), buildNumber: installedBuildNumber,
        xml: nativeValue(source, "print"), signature: signature(source),
      }, { ...trust, applicationId, buildNumber: release.buildNumber });
    }
    manifest = replaceRelease(previous, release);
    if (!checkOnly) await verifyHostedApk(release);
  }
  // Write a new file only after all checks; the operator atomically activates it.
  const serialized = `${JSON.stringify(manifest, null, 2)}\n`;
  if (Buffer.byteLength(serialized) > APP_UPDATE_MANIFEST_MAX_BYTES) throw new Error("Update manifest exceeds the API size limit");
  if (checkOnly) {
    const release = manifest.releases.at(-1)!;
    return { mode: "offline", hostedApkVerified: false, applicationId, channel, installedBuildNumber,
      buildNumber: release.buildNumber, sizeBytes: release.sizeBytes, sha256: release.sha256 };
  }
  if (!values.output) throw new Error("Missing manifest output");
  await writeFile(values.output, serialized, { flag: "wx", mode: 0o600 });
  return { output: values.output, releases: manifest.releases.length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((result) => console.log(JSON.stringify(result))).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : "Update manifest generation failed");
    process.exitCode = 1;
  });
}
