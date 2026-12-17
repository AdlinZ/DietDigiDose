import AsyncStorage from "@react-native-async-storage/async-storage";
import { getUserStorageKey, isPrivateStorageCurrent, removeUserPrivateStorage, writeUserPrivateStorage } from "@/utils/userStorage";

export type CookingProgress = { step: number; completed: number[] };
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
    return { step: record.step as number, completed: Array.isArray(record.completed) ? [...new Set<number>(record.completed.filter(validIndex))] : [] };
  } catch {
    return emptyCookingProgress();
  }
}

// Serialize saves and completion cleanup even if the route unmounts and immediately reopens.
export function persistCookingProgress(task: string, userId: number, generation: number, steps: string[], progress: CookingProgress | null) {
  const root = base(task);
  const key = getUserStorageKey(root, userId);
  if (!key) return Promise.resolve(false);
  const work = (pending.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => progress
    ? writeUserPrivateStorage(root, userId, generation, JSON.stringify({ version: 1, signature: JSON.stringify(steps), ...progress }))
    : removeUserPrivateStorage(root, userId, generation));
  pending.set(key, work);
  const release = () => { if (pending.get(key) === work) pending.delete(key); };
  void work.then(release, release);
  return work;
}
