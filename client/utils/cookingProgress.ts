import AsyncStorage from "@react-native-async-storage/async-storage";
import { getUserStorageKey, isPrivateStorageCurrent, removeUserPrivateStorage, writeUserPrivateStorage } from "@/utils/userStorage";

export type CookingRecommendationStart = { requestId: string; scoringVersion: string; key: string };
export type CookingProgress = { step: number; completed: number[]; recommendationStart?: CookingRecommendationStart; checkedIngredientKeys?: string[]; producedServings?: number };

export function readCookingRecommendationStart(value: unknown): CookingRecommendationStart | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { requestId, scoringVersion, key } = value as Partial<CookingRecommendationStart>;
  return typeof requestId === "string" && requestId.length > 0 && requestId.length <= 100 &&
    typeof scoringVersion === "string" && scoringVersion.length > 0 && scoringVersion.length <= 100 &&
    typeof key === "string" && key.length >= 16 && key.length <= 100 ? { requestId, scoringVersion, key } : undefined;
}
export type DirectCookingResume = { recipeId: number; title: string; step: number; total: number };
export const emptyCookingProgress = (): CookingProgress => ({ step: 0, completed: [] });

const pending = new Map<string, Promise<unknown>>();
const base = (task: string) => `cooking-progress:${task}`;

export async function readCookingProgress(task: string, userId: number, generation: number, steps: string[]) {
  const key = getUserStorageKey(base(task), userId);
  if (!key) return emptyCookingProgress();
  await pending.get(key)?.catch(() => undefined);
  if (!isPrivateStorageCurrent(userId, generation)) return emptyCookingProgress();
  const raw = await AsyncStorage.getItem(key);
  if (!raw || !isPrivateStorageCurrent(userId, generation)) return emptyCookingProgress();
  try {
    const record = JSON.parse(raw);
    const validIndex = (index: unknown): index is number =>
      typeof index === "number" && Number.isInteger(index) && index >= 0 && index < steps.length;
    if (record?.version !== 1 || record.signature !== JSON.stringify(steps) || !validIndex(record.step)) return emptyCookingProgress();
    return { step: record.step as number, completed: Array.isArray(record.completed) ? [...new Set<number>(record.completed.filter(validIndex))] : [],
      recommendationStart: readCookingRecommendationStart(record.recommendationStart),
      ...(Array.isArray(record.checkedIngredientKeys) ? { checkedIngredientKeys: record.checkedIngredientKeys.filter((key: unknown) => typeof key === "string").slice(0,200) } : {}),
      ...(typeof record.producedServings === "number" && Number.isFinite(record.producedServings) && record.producedServings > 0 ? { producedServings: record.producedServings } : {}) };
  } catch {
    return emptyCookingProgress();
  }
}

export async function readDirectCookingForRecipe(recipeId: number, userId: number, generation: number, steps: string[]): Promise<DirectCookingResume | null> {
  const key = getUserStorageKey(base(`recipe:${recipeId}`), userId);
  if (!key || !isPrivateStorageCurrent(userId, generation)) return null;
  await pending.get(key)?.catch(() => undefined);
  const raw = await AsyncStorage.getItem(key);
  if (!raw || !isPrivateStorageCurrent(userId, generation)) return null;
  try { const row = JSON.parse(raw);
    if (row.version !== 1 || row.signature !== JSON.stringify(steps) || !Number.isInteger(row.step) || row.step < 0 || row.step >= steps.length || typeof row.title !== "string") return null;
    return { recipeId, title: row.title, step: row.step, total: steps.length };
  } catch { return null; }
}

// The home card is independent of recommendation results. Only inspect keys owned by
// this account, and only direct recipe tasks (the queue supplies its own resume card).
export async function readLatestDirectCooking(userId: number, generation: number): Promise<DirectCookingResume | null> {
  if (!isPrivateStorageCurrent(userId, generation)) return null;
  const suffix = `:user:${userId}`;
  const prefix = base("recipe:");
  const matches = (key: string) => key.startsWith(prefix) && key.endsWith(suffix);
  await Promise.allSettled([...pending].filter(([key]) => matches(key)).map(([, work]) => work));
  const keys = (await AsyncStorage.getAllKeys()).filter(matches);
  if (!keys.length || !isPrivateStorageCurrent(userId, generation)) return null;
  const rows = await AsyncStorage.multiGet(keys);
  if (!isPrivateStorageCurrent(userId, generation)) return null;
  let latest: (DirectCookingResume & { touchedAt: number }) | null = null;
  for (const [key, raw] of rows) {
    try {
      if (!raw) continue;
      const recipeId = Number(key.slice(prefix.length, -suffix.length));
      const row = JSON.parse(raw);
      const steps = JSON.parse(row.signature);
      if (!Array.isArray(steps) || !steps.every(step => typeof step === "string")) continue;
      const total = steps.length;
      if (!Number.isSafeInteger(recipeId) || recipeId <= 0 || row.version !== 1 ||
        typeof row.title !== "string" || !row.title.trim() || !Number.isFinite(row.touchedAt) ||
        !Number.isInteger(total) || !Number.isInteger(row.step) || row.step < 0 || row.step >= total) continue;
      if (!latest || row.touchedAt > latest.touchedAt) latest = { recipeId, title: row.title, step: row.step, total, touchedAt: row.touchedAt };
    } catch { /* A corrupt local entry is not resumable. */ }
  }
  if (!latest) return null;
  const { recipeId, title, step, total } = latest;
  return { recipeId, title, step, total };
}

// Serialize saves and completion cleanup even if the route unmounts and immediately reopens.
export function persistCookingProgress(task: string, userId: number, generation: number, steps: string[], progress: CookingProgress | null, title?: string, opening = false) {
  const root = base(task);
  const key = getUserStorageKey(root, userId);
  if (!key) return Promise.resolve(false);
  const work = (pending.get(key) ?? Promise.resolve()).catch(() => undefined).then(async () => {
    if (!isPrivateStorageCurrent(userId, generation)) return false;
    if (!progress) return removeUserPrivateStorage(root, userId, generation);
    const signature = JSON.stringify(steps);
    let next = progress;
    if (opening) {
      const raw = await AsyncStorage.getItem(key);
      if (raw) {
        // A read of a changed recipe must not overwrite the old task. If there
        // was a concurrent save of this version, keep the newer saved indices.
        try {
          const saved = JSON.parse(raw);
          if (saved?.version !== 1 || saved.signature !== signature) return false;
          if (Number.isInteger(saved.step) && saved.step >= 0 && saved.step < steps.length && Array.isArray(saved.completed)) {
            next = { step: saved.step, completed: saved.completed,
              recommendationStart: readCookingRecommendationStart(saved.recommendationStart) ?? progress.recommendationStart,
              ...(Array.isArray(saved.checkedIngredientKeys) ? { checkedIngredientKeys: saved.checkedIngredientKeys } : progress.checkedIngredientKeys ? { checkedIngredientKeys: progress.checkedIngredientKeys } : {}),
              ...(typeof saved.producedServings === "number" ? { producedServings: saved.producedServings } : progress.producedServings ? { producedServings: progress.producedServings } : {}) };
          }
        } catch { return false; }
      }
    }
    return writeUserPrivateStorage(root, userId, generation, JSON.stringify({ version: 1, signature, ...next, title, touchedAt: Date.now() }));
  });
  pending.set(key, work);
  const release = () => { if (pending.get(key) === work) pending.delete(key); };
  void work.then(release, release);
  return work;
}
