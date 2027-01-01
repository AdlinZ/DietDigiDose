/* global module */
// ISO week-year, using the Shanghai calendar even on UTC CI runners.
function buildWeek(now = new Date()) {
  const local = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()));
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const year = day.getUTCFullYear();
  const week = Math.ceil(((day - new Date(Date.UTC(year, 0, 1))) / 86400000 + 1) / 7);
  return `${String(year).slice(-2)}w${String(week).padStart(2, "0")}`;
}

function parseSnapshot(value) {
  const match = typeof value === "string" && /^(\d{2})w(0[1-9]|[1-4]\d|5[0-3])([a-z])$/.exec(value);
  if (!match) return null;
  const [, year, week, letter] = match;
  const prefix = value.slice(0, 5);
  // December 28 always belongs to the year's final ISO week.
  if (week === "53" && buildWeek(new Date(Date.UTC(2000 + Number(year), 11, 28))) !== prefix) return null;
  const revision = letter.charCodeAt(0) - 96;
  return { week: prefix, buildNumber: Number(year + week) * 100 + revision };
}

function validateReleaseNumber(release) {
  const parsed = parseSnapshot(release.snapshot);
  if (!parsed) throw new Error("release.json snapshot must use a valid ISO week and revision, e.g. 26w53b");
  if (parsed.buildNumber !== release.buildNumber) throw new Error("release.json buildNumber does not match the snapshot");
}

module.exports = { buildWeek, parseSnapshot, validateReleaseNumber };
