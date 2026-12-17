import { useCallback, useState } from "react";
import { RefreshControl, ScrollView, Text, TouchableOpacity, View, useWindowDimensions } from "react-native";
import { useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KitchenHeader } from "@/components/KitchenHeader";
import { songti } from "@/utils/typography";
import { OnboardingProgressCard } from "@/components/OnboardingProgressCard";
import { Screen } from "@/components/Screen";
import { useAuth, useAuthFetch } from "@/contexts/AuthContext";
import { useHealthSummary } from "@/hooks/useHealthSummary";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { useAppThemeColors } from "@/hooks/useAppThemeColors";
import { toLocalDateKey } from "@/utils/date";
import { readLatestDirectCooking, type DirectCookingResume } from "@/utils/cookingProgress";
import { getPrivateStorageGeneration } from "@/utils/userStorage";
import { InventorySummary } from "./InventorySummary";
import { useHomeData } from "./useHomeData";
import { KitchenShortcuts } from "./KitchenShortcuts";
import { KitchenCarousel } from "./KitchenCarousel";
import { TodaySummary } from "./TodaySummary";

export default function HomeScreen() {
  const { user, sessionGeneration } = useAuth();
  return <KitchenToday key={`${user?.id ?? "guest"}:${sessionGeneration}`} />;
}

function KitchenToday() {
  const router = useSafeRouter();
  const { isAuthenticated, user } = useAuth();
  const userId = user?.id;
  const [directResume, setDirectResume] = useState<DirectCookingResume | null>(null);
  useFocusEffect(useCallback(() => {
    let active = true;
    if (isAuthenticated && userId) {
      void readLatestDirectCooking(userId, getPrivateStorageGeneration(userId))
        .then(value => { if (active) setDirectResume(value); })
        .catch(() => { if (active) setDirectResume(null); });
    }
    return () => { active = false; };
  }, [isAuthenticated, userId]));
  const authFetch = useAuthFetch();
  const health = useHealthSummary();
  const { bottom } = useSafeAreaInsets();
  const colors = useAppThemeColors();
  const { fontScale } = useWindowDimensions();
  const [today, setToday] = useState(() => toLocalDateKey());
  const { recipes, recommendations, inventoryItems, expiringItems, preparedMeals, queue, todayRecords,
    healthLogs, loading, error, failures, refresh } = useHomeData(authFetch, isAuthenticated, today);
  useFocusEffect(useCallback(() => {
    const date = toLocalDateKey();
    if (date !== today) setToday(date);
    else void refresh();
  }, [today, refresh]));

  const meal = preparedMeals[0];
  const priority = expiringItems.length > 0;
  const stock = inventoryItems[0];
  const inventoryDetail = priority ? expiringItems.slice(0, 3).map(item => item.food_name).join("、")
    : stock ? "暂无临期食材" : "录入后可查看提醒";
  const inventoryTitle = priority ? `${expiringItems.length} 样食材` : stock ? `${inventoryItems.length} 样食材` : "保鲜库空空的";
  const question = new Date().getHours() >= 17 ? "今晚还能做什么？" : "这顿吃点什么？";

  return (
    <Screen safeAreaEdges={["top", "left", "right"]}>
      <KitchenHeader active="today" />
      <ScrollView showsVerticalScrollIndicator={false} className="bg-canvas"
        contentContainerStyle={{ paddingBottom: bottom + 104 }}
        refreshControl={<RefreshControl refreshing={loading && recipes.length > 0} onRefresh={refresh} tintColor={colors.brand} />}>
        <View className="mx-auto w-full max-w-[600px] px-4 pt-4">
          <OnboardingProgressCard />
          {error && (
            <TouchableOpacity accessibilityRole="button" onPress={refresh} className="mb-3 min-h-11 justify-center rounded-2xl bg-warm-soft p-3">
              <Text className="text-sm text-ink">{error} · 点击重试</Text>
            </TouchableOpacity>
          )}
          <KitchenCarousel recipes={recipes} recommendations={recommendations} queue={queue} directResume={isAuthenticated ? directResume : null} servings={health.profile?.kitchen_constraints?.servings}
            loading={loading} failed={failures.includes("菜谱")} retry={refresh} />
          <View className={fontScale > 1.3 ? "mt-4 gap-3" : "mt-4 flex-row gap-3"}>
            <KitchenNote
              stamp={priority ? "优先用" : "保鲜库"} mark="鲜"
              title={!isAuthenticated ? "我的食材" : failures.includes("库存") ? "库存未更新" : loading && !stock ? "正在读取…" : inventoryTitle}
              detail={!isAuthenticated ? "登录后管理库存" : failures.includes("库存") ? "请重新加载" : inventoryDetail}
              action="查看库存" onPress={() => router.navigate("/inventory", { segment: "inventory" })}
            />
            <KitchenNote
              stamp="待吃餐" mark="记"
              title={!isAuthenticated ? "做好的饭" : failures.includes("待吃餐") ? "待吃餐未更新" : meal?.food_name ?? (loading ? "正在读取…" : "暂无待吃餐")}
              detail={!isAuthenticated ? "登录后查看份量" : failures.includes("待吃餐") ? "请重新加载" : meal
                ? `还剩 ${meal.remaining_servings} 份${preparedMeals.length > 1 ? ` · 另有 ${preparedMeals.length - 1} 餐` : ""}` : "做好后留在这里"}
              action={meal ? "记录食用" : "查看待吃餐"}
              onPress={() => isAuthenticated ? router.push("/prepared-meals", meal ? { eatMealId: meal.id } : {}) : router.push("/login", { returnTo: { pathname: "/prepared-meals" } })}
            />
          </View>
          <View className="mt-5">
            <KitchenShortcuts isAuthenticated={isAuthenticated} queueCount={queue.length} />
          </View>
          <TouchableOpacity accessibilityRole="button" onPress={() => router.push("/shiyu", { kitchenQuestion: question })}
            className="my-4 min-h-11 flex-row items-center gap-2 rounded-full bg-kitchen-sage px-4 py-2.5">
            <Ionicons name="sparkles" size={18} color={colors["brand-strong"]} />
            <Text className="flex-1 text-sm font-bold text-brand-strong">问食语，{question}</Text>
            <Ionicons name="arrow-forward" size={19} color={colors["brand-strong"]} />
          </TouchableOpacity>
          {isAuthenticated && (
            <>
              <TodaySummary health={health} records={todayRecords} water={healthLogs.find(log => log.recorded_date === today)?.water_ml} />
              <InventorySummary items={inventoryItems} />
            </>
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

function KitchenNote({ stamp, mark, title, detail, action, onPress }: {
  stamp: string; mark: "鲜" | "记"; title: string; detail: string; action: string; onPress: () => void;
}) {
  const colors = useAppThemeColors();
  const { fontScale } = useWindowDimensions();
  return (
    <TouchableOpacity accessibilityRole="button" onPress={onPress}
      className={`min-h-[132px] overflow-hidden rounded-[20px] border border-line bg-kitchen-paper px-3.5 py-3 active:opacity-70 ${fontScale > 1.3 ? "" : "flex-1"}`}>
      <Text accessible={false} style={songti} className="absolute -bottom-5 -right-1 text-[88px] font-black text-ink/5">{mark}</Text>
      <View className={`self-start -rotate-2 rounded-md border px-2 py-0.5 ${mark === "鲜" ? "border-brand/25 bg-kitchen-sage" : "border-warm/25 bg-kitchen-sand"}`}>
        <Text className={mark === "鲜" ? "text-xs font-bold text-brand-strong" : "text-xs font-bold text-ink"}>{stamp}</Text>
      </View>
      <Text style={songti} numberOfLines={2} className="mt-2 text-lg font-black text-ink">{title}</Text>
      <Text numberOfLines={2} className="mt-0.5 text-sm text-ink/75">{detail}</Text>
      <View className="mt-auto flex-row items-center gap-1 pt-3">
        <Text className="text-sm font-bold text-brand-strong">{action}</Text>
        <Ionicons name="arrow-forward" size={16} color={colors["brand-strong"]} />
      </View>
    </TouchableOpacity>
  );
}
