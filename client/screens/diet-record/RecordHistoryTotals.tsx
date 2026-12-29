import { useCallback, useState } from "react";
import { Text, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useAuthFetch } from "@/contexts/AuthContext";
import { dietApi, type DietRecord } from "@/services/api";
import { addLocalDays, parseDateKey, toLocalDateKey } from "@/utils/date";

export function summarizeHistory(records: DietRecord[], today: string) {
  const base = parseDateKey(today);
  const valid = records.filter(record => record.recorded_at <= today);
  const days = new Set(valid.map(record => record.recorded_at));
  let streak = 0;
  if (base) while (days.has(toLocalDateKey(addLocalDays(-streak, base)))) streak += 1;
  return { count: valid.length, streak };
}

export default function RecordHistoryTotals({ today, recordCount }: { today: string; recordCount: number }) {
  const fetcher = useAuthFetch();
  const [state, setState] = useState<ReturnType<typeof summarizeHistory> | null>(null);
  useFocusEffect(useCallback(() => {
    let active = true;
    void dietApi.list(fetcher).then(records => {
      if (active) setState(summarizeHistory(Array.isArray(records) ? records : [], today));
    }).catch(() => { if (active) setState(null); });
    return () => { active = false; };
  }, [fetcher, today, recordCount]));
  return <View className="mx-5 mt-3 flex-row items-center justify-between rounded-xl border border-line bg-surface px-3.5 py-3">
    <Text className="text-xs font-bold text-ink">我的记录</Text>
    <Text className="text-xs text-copy-muted">连续打卡 {state?.streak ?? "—"} 天  ·  累计 {state?.count ?? "—"} 餐</Text>
  </View>;
}
