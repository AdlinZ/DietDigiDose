import { useCallback, useEffect, useRef, useState } from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { ApiError, dietApi } from "@/services/api";
import type { ApiFetch } from "@/services/api/client";
import { getPrivateStorageGeneration, getUserStorageKey, removeUserPrivateStorage, writeUserPrivateStorage } from "@/utils/userStorage";

type Completion = Parameters<typeof dietApi.completeCooking>[1];
const BASE_KEY = "cooking-completion-pending";
// Several cooking routes can stay mounted in a navigation stack.
const submitting = new Set<string>();

function readPending(stored: string | null): Completion | null {
  if (stored === null) return null;
  try {
    const value = JSON.parse(stored) as Completion;
    if (value?.idempotency_key && value.production) return value;
  } catch { /* Keep the original data for recovery. */ }
  throw new Error("制作待办无法读取，请保留本地数据并重试。");
}

/** One unresolved production per account. A restart replays the exact durable payload. */
export function useCookingCompletion(userId: number | undefined, authFetch: ApiFetch) {
  const [pending, setPending] = useState<Completion | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const account = useRef(userId);
  account.current = userId;
  const generation = userId ? getPrivateStorageGeneration(userId) : 0;
  const current = useCallback(() => account.current === userId && Boolean(userId) && getPrivateStorageGeneration(userId!) === generation, [userId, generation]);
  useEffect(() => {
    let active = true;
    setPending(null); setReady(false); setError("");
    const key = getUserStorageKey(BASE_KEY, userId);
    if (!key) return;
    void AsyncStorage.getItem(key).then(stored => {
      if (!active || !current()) return;
      setPending(readPending(stored)); setReady(true);
    }).catch(reason => { if (active && current()) setError(reason instanceof Error ? reason.message : "制作待办读取失败"); });
    return () => { active = false; };
  }, [userId, current]);

  const submit = async (build: () => Promise<Completion | null>) => {
    if (!ready || !userId || !current()) throw new Error(error || "正在恢复制作记录，请稍后重试");
    const key = getUserStorageKey(BASE_KEY, userId)!;
    const scope = `${key}:${generation}`;
    if (submitting.has(scope)) throw new Error("正在确认制作记录，请稍后重试。");
    submitting.add(scope);
    // Recheck after inventory preview and before cleanup. Never submit or erase
    // a different route's operation on behalf of this screen.
    const matchesStored = async (expected: Completion | null) => {
      const saved = readPending(await AsyncStorage.getItem(key));
      if (!current()) return false;
      if (JSON.stringify(saved) === JSON.stringify(expected)) return true;
      setPending(saved);
      return false;
    };
    try {
      if (!await matchesStored(pending)) throw new Error("制作记录已变化，请核对后再确认。");
      const input = pending ?? await build();
      if (!input || !current()) return null;
      if (!pending) {
        if (!await matchesStored(null)) throw new Error("制作记录已变化，请核对后再确认。");
        if (!await writeUserPrivateStorage(BASE_KEY, userId, generation, JSON.stringify(input))) return null;
        if (!current()) return null;
        setPending(input);
      }
      const clearSubmitted = async () => {
        if (!current() || !await matchesStored(input)) return;
        if (await removeUserPrivateStorage(BASE_KEY, userId, generation) && current()) setPending(null);
      };
      let result;
      try {
        result = await dietApi.completeCooking(authFetch, input);
      } catch (reason) {
        // Only a definitive rejection of this POST permits a new operation.
        if (reason instanceof ApiError && [400, 404, 409, 422].includes(reason.status)) await clearSubmitted();
        throw reason;
      }
      await clearSubmitted();
      return current() ? result : null;
    } finally { submitting.delete(scope); }
  };
  return { pending, ready, error, submit };
}
