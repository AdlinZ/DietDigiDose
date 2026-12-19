import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KitchenHeader } from "@/components/KitchenHeader";
import { Screen } from "@/components/Screen";
import FontAwesome6 from "@/components/ThemedFontAwesome6";
import { useAuth, useAuthFetch } from "@/contexts/AuthContext";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { dietApi, healthApi, type DietRecord } from "@/services/api";
import { toLocalDateKey } from "@/utils/date";
import { summarizeNutrition } from "@/utils/nutritionSummary";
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
              <Text className="text-sm text-copy-muted">登录后记下今天吃了什么、喝了多少水。</Text>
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
  const savingWater = useRef(false);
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
    void Promise.allSettled([dietApi.list(authFetch, toLocalDateKey(now)), healthApi.list(authFetch)]).then(([diet, logs]) => {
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
    if (savingWater.current || waterFailed) return;
    if (today !== toLocalDateKey()) {
      setRetry(value => value + 1);
      return;
    }
    savingWater.current = true;
    setSaving(true);
    setSaveFailed(false);
    const next = (water ?? 0) + amount;
    try {
      await healthApi.saveLog(authFetch, { recorded_date: today, water_ml: next });
      setWater(next);
    } catch {
      setSaveFailed(true);
    } finally {
      savingWater.current = false;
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
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="历史记录" onPress={() => router.push("/diet-record")}
          className="min-h-11 flex-row items-center gap-1">
          <Text className="text-sm font-bold text-brand">历史记录</Text>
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
              <TouchableOpacity key={meal.id} accessibilityRole="button" accessibilityLabel={`查看${meal.food_name}的记录`}
                onPress={() => router.push("/diet-record", { view_date: today, view_record_id: meal.id })}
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
    </>
  );
}
