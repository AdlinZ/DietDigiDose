import { useFocusEffect } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { useRefreshOnResume } from "@/hooks/useRefreshOnResume";
import { addLocalDays, toLocalDateKey } from "@/utils/date";

// Keep the focused screen on the device's calendar, including while it stays
// open overnight. Recompute the next local midnight after sleep or a DST change.
export function useLocalToday() {
  const [today, setToday] = useState(() => toLocalDateKey());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const sync = useCallback(function sync() {
    clearTimeout(timer.current);
    const now = new Date();
    setToday(toLocalDateKey(now));
    timer.current = setTimeout(sync, addLocalDays(1, now).getTime() - now.getTime());
  }, []);

  useFocusEffect(useCallback(() => {
    sync();
    return () => clearTimeout(timer.current);
  }, [sync]));
  useRefreshOnResume(sync);
  return today;
}
