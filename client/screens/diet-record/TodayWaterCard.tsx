import { useCallback, useRef, useState } from "react";
import { Text, TouchableOpacity, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useAuthFetch } from "@/contexts/AuthContext";
import { healthApi } from "@/services/api";
import { toLocalDateKey } from "@/utils/date";

export default function TodayWaterCard({ date }: { date: string }) {
  const authFetch = useAuthFetch();
  const [water, setWater] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const savingWater = useRef(false);
  const visible = useRef(false);

  useFocusEffect(useCallback(() => {
    let current = true;
    visible.current = true;
    setLoading(true);
    setSaving(savingWater.current);
    setLoadFailed(false);
    void healthApi.list(authFetch).then(logs => {
      if (current) setWater(logs.find(log => log.recorded_date === date)?.water_ml ?? null);
    }).catch(() => { if (current) setLoadFailed(true); }).finally(() => {
      if (current) setLoading(false);
    });
    return () => { current = false; visible.current = false; };
  }, [authFetch, date, retry]));

  async function addWater(amount: number) {
    if (savingWater.current || loading || loadFailed || date !== toLocalDateKey()) return;
    savingWater.current = true;
    setSaving(true);
    setSaveFailed(false);
    const next = (water ?? 0) + amount;
    try {
      await healthApi.saveLog(authFetch, { recorded_date: date, water_ml: next });
      if (visible.current) setWater(next);
    } catch { if (visible.current) setSaveFailed(true); }
    finally { savingWater.current = false; if (visible.current) setSaving(false); }
  }

  return <View className="mx-5 mt-3 rounded-xl border border-line bg-surface px-3.5 py-2">
    <View className="flex-row flex-wrap items-center gap-2">
      <View className="mr-auto">
        <Text className="text-sm font-bold text-ink">今日饮水</Text>
        <Text className="mt-1 text-xs text-copy-muted">{loading ? "读取中…" : loadFailed ? "加载失败" : water == null ? "尚未记录" : `${water} ml`}</Text>
      </View>
      {loadFailed ? <TouchableOpacity accessibilityRole="button" onPress={() => setRetry(value => value + 1)} className="min-h-11 justify-center px-2"><Text className="text-sm text-brand">重试</Text></TouchableOpacity> : [250, 500].map(amount => (
        <TouchableOpacity key={amount} accessibilityRole="button" accessibilityLabel={`记录饮水 ${amount} 毫升`}
          onPress={() => addWater(amount)} disabled={saving || loading} className="min-h-11 justify-center px-2 active:bg-kitchen-sage disabled:opacity-50">
          <Text className="text-sm font-bold text-brand-strong">+{amount} ml</Text>
        </TouchableOpacity>
      ))}
    </View>
    {saveFailed && <Text accessibilityRole="alert" className="mt-2 text-xs text-critical">饮水记录没有保存，请重试。</Text>}
  </View>;
}
