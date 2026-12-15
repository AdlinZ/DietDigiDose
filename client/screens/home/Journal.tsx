import { useCallback, useState } from "react";
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KitchenHeader } from "@/components/KitchenHeader";
import { Screen } from "@/components/Screen";
import FontAwesome6 from "@/components/ThemedFontAwesome6";
import { useAuth, useAuthFetch } from "@/contexts/AuthContext";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { dietApi, healthApi, type DietRecord } from "@/services/api";
import { dateKeyAfterDays, toLocalDateKey } from "@/utils/date";
import { formatNutritionSummary, summarizeNutrition } from "@/utils/nutritionSummary";
import { songti } from "@/utils/typography";

export default function Journal() {
  const { user, sessionGeneration, isAuthenticated, isLoading } = useAuth();
  const { bottom } = useSafeAreaInsets();
  const router = useSafeRouter();
  return (
    <Screen safeAreaEdges={["top", "left", "right"]}>
      <KitchenHeader active="journal" />
      <ScrollView className="bg-canvas" showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: bottom + 104 }}>
        <View className="mx-auto w-full max-w-[600px] px-4 pt-3">
          {isLoading ? <Loading /> : isAuthenticated ? (
            <Entries key={`${user?.id}:${sessionGeneration}`} />
          ) : (
            <View className="items-center gap-4 py-16">
              <Text style={songti} className="text-2xl font-black text-ink">饮食手记</Text>
              <Text className="text-sm text-copy-muted">登录后记录三餐和饮水，查看近七天的热量变化。</Text>
              <TouchableOpacity accessibilityRole="button" className="min-h-11 justify-center rounded-full bg-brand-fill px-6"
                onPress={() => router.push("/login", { returnTo: { pathname: "/journal" } })}>
                <Text className="font-bold text-on-brand">登录查看手记</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

function Loading() {
  return <ActivityIndicator className="my-12" colorClassName="accent-brand" />;
}

function Entries() {
  const router = useSafeRouter();
  const authFetch = useAuthFetch();
  const [records, setRecords] = useState<DietRecord[]>([]);
  const [water, setWater] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [dietFailed, setDietFailed] = useState(false);
  const [waterFailed, setWaterFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [date, setDate] = useState(() => new Date());
  const today = toLocalDateKey(date);

  useFocusEffect(useCallback(() => {
    let current = true;
    const now = new Date();
    setDate(now);
    setLoading(true);
    void Promise.allSettled([dietApi.list(authFetch), healthApi.list(authFetch)]).then(([diet, logs]) => {
      if (!current) return;
      setDietFailed(diet.status === "rejected");
      setWaterFailed(logs.status === "rejected");
      setRecords(diet.status === "fulfilled" ? diet.value : []);
      setWater(logs.status === "fulfilled"
        ? logs.value.find(log => log.recorded_date === toLocalDateKey(now))?.water_ml ?? null : null);
      setSaveFailed(false);
      setLoading(false);
    });
    return () => { current = false; };
  }, [authFetch, retry]));

  async function addWater(amount: number) {
    if (saving || waterFailed) return;
    if (today !== toLocalDateKey()) {
      setRetry(value => value + 1);
      return;
    }
    setSaving(true);
    setSaveFailed(false);
    const next = (water ?? 0) + amount;
    try {
      await healthApi.saveLog(authFetch, { recorded_date: today, water_ml: next });
      setWater(next);
    } catch {
      setSaveFailed(true);
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <Loading />;
  const meals = records.filter(row => row.recorded_at === today);
  const calories = summarizeNutrition(meals.map(row => row.calories));

  return (
    <>
      <View className="min-h-11 flex-row items-center justify-between">
        <Text style={songti} className="text-2xl font-black text-ink">饮食手记</Text>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="全部记录" onPress={() => router.push("/diet-record")}
          className="min-h-11 flex-row items-center gap-1">
          <Text className="text-sm font-bold text-brand">全部记录</Text>
          <FontAwesome6 name="arrow-right" size={13} colorClassName="accent-brand" />
        </TouchableOpacity>
      </View>
      {(dietFailed || waterFailed) && (
        <TouchableOpacity accessibilityRole="button" onPress={() => setRetry(value => value + 1)}
          className="my-2 min-h-11 justify-center rounded-xl bg-warm-soft px-3">
          <Text className="text-sm text-ink">{dietFailed && waterFailed ? "手记" : dietFailed ? "饮食记录" : "饮水记录"}加载失败，点击重试</Text>
        </TouchableOpacity>
      )}
      <View className="gap-3 py-4">
        {!dietFailed && (meals.length ? (
          <>
            <View className="flex-row flex-wrap justify-between gap-1">
              <Text className="text-sm text-copy-muted">{calories.incomplete ? "今日已知热量合计" : "今日已累计摄入"}</Text>
              <Text className="text-sm font-bold text-brand-strong">{calories.total == null ? "热量未知" : `${calories.total} kcal`}</Text>
            </View>
            {meals.map(meal => (
              <TouchableOpacity key={meal.id} accessibilityRole="button" onPress={() => router.push("/diet-record")}
                className="min-h-11 flex-row items-center gap-3">
                <View className="min-w-0 flex-1 gap-1">
                  <Text className="text-base font-bold text-ink">{meal.meal_type ? `${meal.meal_type} · ` : ""}{meal.food_name}</Text>
                  <Text className="text-xs leading-5 text-ink/70">
                    {[meal.amount, `蛋白质 ${meal.protein == null ? "—" : meal.protein + "g"}`,
                      `碳水 ${meal.carbs == null ? "—" : meal.carbs + "g"}`,
                      `脂肪 ${meal.fat == null ? "—" : meal.fat + "g"}`].filter(Boolean).join(" · ")}
                  </Text>
                </View>
                <Text className="text-sm text-ink">{meal.calories == null ? "热量未知" : `${meal.calories} kcal`}</Text>
              </TouchableOpacity>
            ))}
          </>
        ) : <Text className="text-sm text-copy-muted">今天还没记下第一餐。</Text>)}
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="记一餐" onPress={() => router.push("/diet-record", { action: "add" })}
          className="min-h-11 flex-row items-center gap-2 self-start rounded-full bg-kitchen-sage px-4">
          <FontAwesome6 name="plus" size={14} colorClassName="accent-brand-strong" />
          <Text className="text-sm font-bold text-brand-strong">记一餐</Text>
        </TouchableOpacity>
      </View>
      {!waterFailed && (
        <View className="border-t border-line py-4">
          <View className="flex-row flex-wrap items-center gap-2">
            <View className="mr-auto">
              <Text style={songti} className="text-lg font-black text-ink">今日饮水</Text>
              <Text className="mt-1 text-sm text-copy-muted">{water == null ? "尚未记录" : `${water} ml`}</Text>
            </View>
            {[250, 500].map(amount => (
              <TouchableOpacity key={amount} accessibilityRole="button" accessibilityLabel={`记录饮水 ${amount} 毫升`}
                onPress={() => addWater(amount)} disabled={saving}
                className="min-h-11 justify-center px-2 active:bg-kitchen-sage disabled:opacity-50">
                <Text className="text-sm font-bold text-brand-strong">+{amount} ml</Text>
              </TouchableOpacity>
            ))}
          </View>
          {saveFailed && <Text accessibilityRole="alert" className="mt-2 text-xs text-critical">饮水记录没有保存，请重试。</Text>}
        </View>
      )}
      {!dietFailed && <WeeklyTrend records={records} date={date} />}
    </>
  );
}

function WeeklyTrend({ records, date }: { records: DietRecord[]; date: Date }) {
  const days = Array.from({ length: 7 }, (_, index) => {
    const key = dateKeyAfterDays(index - 6, date);
    const meals = records.filter(row => row.recorded_at === key);
    return { key, count: meals.length, calories: summarizeNutrition(meals.map(row => row.calories)) };
  });
  const known = days.filter(day => day.calories.total != null && !day.calories.incomplete);
  const average = known.length ? Math.round(known.reduce((sum, day) => sum + day.calories.total!, 0) / known.length) : null;
  const max = Math.max(1, ...days.map(day => day.calories.total ?? 0));
  return (
    <View className="gap-3 border-t border-line pt-5">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text className="text-lg font-black text-ink" style={songti}>近 7 日热量趋势</Text>
        {average != null && <Text className="text-xs font-bold text-brand">热量齐全的 {known.length} 天均值 {average} kcal</Text>}
      </View>
      {days.map(day => (
        <View key={day.key} className="flex-row items-center gap-3">
          <Text className="text-xs text-copy-muted">{day.key.slice(5)}</Text>
          <View className="h-1.5 flex-1 overflow-hidden rounded-full bg-line">
            {day.calories.total != null && <View className="h-full rounded-full bg-brand-fill"
              style={{ width: `${day.calories.total / max * 100}%` }} />}
          </View>
          <Text className="text-xs text-ink">
            {day.count === 0 ? "未记录" : day.calories.total == null ? "热量未知" : formatNutritionSummary(day.calories, " kcal")}
          </Text>
        </View>
      ))}
      {days.some(day => day.calories.incomplete) && (
        <Text className="text-xs text-copy-muted">部分餐次热量未知，“已知”仅为小计</Text>
      )}
    </View>
  );
}
