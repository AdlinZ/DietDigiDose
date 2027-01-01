// Allow 3 Mbit/s plus a minute for setup. The publisher separately limits idle time.
export function apkVerificationTimeoutMs(sizeBytes: number): number {
  const transferMs = Math.ceil(sizeBytes / 375_000) * 1_000;
  return Math.min(25 * 60_000, Math.max(120_000, transferMs + 60_000));
}

export function computeBuildNumberFromSnapshot(snapshot: string): number | null {
  if (!/^\d{2}w(?:0[1-9]|[1-4]\d|5[0-3])[a-z]$/.test(snapshot)) return null;
  const revision = snapshot.at(-1)!.charCodeAt(0) - 96;
  return Number(`${snapshot.slice(0, 2)}${snapshot.slice(3, 5)}${String(revision).padStart(2, "0")}`);
}
