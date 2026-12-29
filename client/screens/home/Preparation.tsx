import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, RefreshControl, ScrollView, Text, TouchableOpacity, View, useWindowDimensions } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@/components/KitchenIcons";
import type { PreparedMeal } from "@dietdigidose/contracts";
import { KitchenHeader } from "@/components/KitchenHeader";
import { Screen } from "@/components/Screen";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { useAuth, useAuthFetch } from "@/contexts/AuthContext";
import { useAppThemeColors } from "@/hooks/useAppThemeColors";
import { useRefreshOnResume } from "@/hooks/useRefreshOnResume";
import { cookingQueueApi, dietApi, mealPlansApi, shoppingListApi, type CookingQueueItem, type MealPlan } from "@/services/api";
import { createAuthReturnTo } from "@/utils/authReturnTo";
import { readLatestDirectCooking, type DirectCookingResume } from "@/utils/cookingProgress";
import { getPrivateStorageGeneration } from "@/utils/userStorage";
import { toLocalDateKey } from "@/utils/date";
import { normalizeShoppingItems, type ShoppingItem } from "@/utils/shoppingList";
import { summarizePreparation } from "./preparationSummary";

const fresh = { cache: "no-store" } as const;
const sections = {
  queue: { title: "烹饪队列", icon: "flame-outline", path: "/cooking-queue", empty: "暂无待做菜品" },
  prepared: { title: "待吃餐", icon: "restaurant-outline", path: "/prepared-meals", empty: "暂无待吃餐" },
  shopping: { title: "采购清单", icon: "basket-outline", path: "/shopping-list", empty: "已同步个人清单暂无待买" },
  plans: { title: "我的餐单", icon: "book-outline", path: "/meal-plans", empty: "暂无进行中的餐单" },
} as const;
type Section = keyof typeof sections;
type Snapshot = {
  queue?: CookingQueueItem[];
  prepared?: PreparedMeal[];
  shopping?: ShoppingItem[];
  plans?: MealPlan[];
  direct?: DirectCookingResume | null;
};
type Result = { data: Snapshot; failures: (Section | "direct")[] };

export default function Preparation() {
  const { user, isAuthenticated, sessionGeneration } = useAuth();
  return <PreparationSession key={`${isAuthenticated}:${user?.id ?? "guest"}:${sessionGeneration}`} />;
}

function PreparationSession() {
  const router = useSafeRouter();
  const { user, isAuthenticated, isLoading: authLoading, sessionGeneration, isSessionCurrent } = useAuth();
  const authFetch = useAuthFetch();
  const colors = useAppThemeColors();
  const { bottom } = useSafeAreaInsets();
  const { width, fontScale } = useWindowDimensions();
  const stacked = width < 355 || fontScale > 1.2;
  const [result, setResult] = useState<Result>({ data: {}, failures: [] });
  const [loading, setLoading] = useState(true);
  const focused = useRef(false);
  const revision = useRef(0);
  const userId = user?.id;
  const refresh = useCallback(async () => {
    if (!focused.current || authLoading) return;
    const request = ++revision.current;
    if (!isAuthenticated || !userId) {
      setResult({ data: {}, failures: [] });
      setLoading(false);
      return;
    }
    setLoading(true);
    // Never present cached counts as if they were current, or run migrations/writes from this hub.
    setResult({ data: {}, failures: [] });
    const generation = getPrivateStorageGeneration(userId);
    const [queue, prepared, shopping, plans, direct] = await Promise.allSettled([
      cookingQueueApi.list(authFetch, false, fresh),
      dietApi.preparedMeals(authFetch, fresh),
      shoppingListApi.list<unknown[]>(authFetch, fresh),
      mealPlansApi.list(authFetch, false, fresh),
      readLatestDirectCooking(userId, generation),
    ]);
    if (!focused.current || revision.current !== request ||
        !isSessionCurrent(userId, sessionGeneration) || getPrivateStorageGeneration(userId) !== generation) return;
    const data: Snapshot = {};
    const failures: Result["failures"] = [];
    if (queue.status === "fulfilled") data.queue = queue.value; else failures.push("queue");
    if (prepared.status === "fulfilled") data.prepared = prepared.value; else failures.push("prepared");
    if (shopping.status === "fulfilled" && Array.isArray(shopping.value)) data.shopping = normalizeShoppingItems(shopping.value);
    else failures.push("shopping");
    if (plans.status === "fulfilled") data.plans = plans.value; else failures.push("plans");
    if (direct.status === "fulfilled") data.direct = direct.value; else failures.push("direct");
    setResult({ data, failures });
    setLoading(false);
  }, [authFetch, authLoading, isAuthenticated, isSessionCurrent, sessionGeneration, userId]);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    void refresh();
    return () => { focused.current = false; revision.current++; };
  }, [refresh]));
  useRefreshOnResume(useCallback(() => { void refresh(); }, [refresh]));

  const data = result.data;
  const summary = summarizePreparation(data, toLocalDateKey());
  const { queue, direct, ready, pendingShopping, currentPlans, nextMeals } = summary;
  const next = queue[0];
  const noWork = !loading && isAuthenticated && result.failures.length === 0 && !summary.hasWork;
  const guest = !authLoading && !isAuthenticated;
  const showEmpty = noWork || guest;
  const go = (path: string, params: Record<string, string | number | boolean> = {}) => {
    if (authLoading) return;
    if (isAuthenticated) router.push(path, params);
    else router.push("/login", { returnTo: createAuthReturnTo(path) });
  };
  const sectionDetail = (key: Section) => {
    if (guest) return "登录后查看";
    if (loading || authLoading) return "正在读取…";
    if (result.failures.includes(key)) return "暂时无法读取";
    if (key === "queue" && queue.length) return `${queue.length} 道待做或在做`;
    if (key === "prepared" && ready.length) return `${ready.length} 道尚有剩余`;
    if (key === "shopping" && pendingShopping.length) return `${pendingShopping.length} 项待买 · 个人清单`;
    if (key === "plans" && currentPlans.length) {
      const activeCount = currentPlans.filter(plan => plan.status === "active").length;
      const draftCount = currentPlans.length - activeCount;
      return [activeCount ? `${activeCount} 份进行中` : "", draftCount ? `${draftCount} 份草稿` : ""].filter(Boolean).join(" · ");
    }
    return sections[key].empty;
  };
  const badge = (label: string, kind: "green" | "paper" = "paper") =>
    <View className={`self-start rounded-full px-2.5 py-1 ${kind === "green" ? "bg-brand-soft" : "bg-kitchen-paper"}`}>
      <Text className="text-xs font-semibold text-brand-strong">{label}</Text>
    </View>;
  const iconBox = (name: React.ComponentProps<typeof Ionicons>["name"], tone = "bg-kitchen-paper", size = 18) =>
    <View className={`h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line ${tone}`}>
      <Ionicons name={name} size={size} color={colors["brand-strong"]} />
    </View>;
  const chevron = <Ionicons name="chevron-forward" size={16} color={colors["brand-strong"]} />;
  const planButton = (large: boolean) => (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel="制定备餐方案" onPress={() => go("/cooking-plan")}
      className={large ? "min-h-12 flex-row items-center justify-center gap-2 rounded-xl bg-brand-fill px-4 py-3 active:opacity-70" : "min-h-12 flex-row items-center gap-3 rounded-2xl border border-dashed border-line bg-kitchen-paper p-3 active:opacity-70"}>
      {large ? <>
        <Ionicons name="calendar-outline" size={18} color={colors["on-brand"]} />
        <Text className="text-sm font-bold text-on-brand">制定备餐方案</Text>
      </> : <>
        {iconBox("calendar-outline", "bg-canvas")}
        <View className="min-w-0 flex-1">
          <Text className="text-base font-bold text-ink">制定备餐方案</Text>
          <Text className="mt-1 text-xs text-copy-muted">结合库存、待吃餐、人数安排</Text>
        </View>
        {chevron}
      </>}
    </TouchableOpacity>
  );

  return (
    <Screen safeAreaEdges={["top", "left", "right"]}>
      <KitchenHeader active="prep" />
      <ScrollView showsVerticalScrollIndicator={false} className="bg-canvas"
        contentContainerStyle={{ paddingBottom: bottom + 100 }}
        refreshControl={<RefreshControl refreshing={loading && isAuthenticated && !authLoading} onRefresh={refresh} tintColor={colors.brand} />}>
        <View className="mx-auto w-full max-w-[600px] gap-3 px-4 pt-4">
          {authLoading || loading && !guest ? (
            <View className="min-h-16 flex-row items-center justify-center gap-2 rounded-2xl border border-line bg-kitchen-paper py-3" accessibilityRole="progressbar">
              <ActivityIndicator color={colors.brand} /><Text className="text-sm text-copy-muted">正在读取备餐进度…</Text>
            </View>
          ) : null}
          {result.failures.length > 0 && !loading && !guest && (
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="重新加载备餐" onPress={refresh}
              className="min-h-12 flex-row items-center gap-2 rounded-2xl bg-warm-soft p-3">
              <Ionicons name="alert-circle-outline" size={18} color={colors.warm} />
              <Text className="flex-1 text-sm text-ink">{result.failures.map(key => key === "direct" ? "本机做饭进度" : sections[key].title).join("、")}暂时无法读取</Text>
              <Text className="text-sm font-bold text-brand-strong">重试</Text>
            </TouchableOpacity>
          )}
          {showEmpty ? (
            <>
              <View className="gap-3 rounded-[20px] border border-line bg-kitchen-paper p-4">
                <View className="flex-row items-center gap-3">
                  <View className="min-w-0 flex-1 gap-2">
                    {badge(guest ? "开始使用" : "安排下一餐", "green")}
                    <Text className="text-xl font-bold text-ink">先排好接下来几餐</Text>
                    <Text className="text-sm leading-5 text-copy-muted">按库存、人数和时间规划，再补齐要买的食材。</Text>
                  </View>
                  <View className="h-16 w-16 items-center justify-center rounded-2xl bg-kitchen-sand">
                    <Ionicons name="calendar-outline" size={30} color={colors["brand-strong"]} />
                  </View>
                </View>
                <View className="flex-row flex-wrap items-center justify-between gap-1 rounded-xl border border-line bg-canvas p-2.5">
                  {["① 排餐单", "② 买缺料", "③ 下厨"].map(label => <Text key={label} className="text-xs font-semibold text-brand-strong">{label}</Text>)}
                </View>
                {planButton(true)}
              </View>
              <View className="overflow-hidden rounded-[20px] border border-line bg-kitchen-paper">
                {(["plans", "shopping", "queue", "prepared"] as Section[]).map((key, index) =>
                  <TouchableOpacity key={key} accessibilityRole="button" accessibilityLabel={sections[key].title} onPress={() => go(sections[key].path)}
                    className={`min-h-16 flex-row items-center gap-3 p-3.5 active:opacity-70 ${index ? "border-t border-line" : ""}`}>
                    {iconBox(sections[key].icon, key === "prepared" ? "bg-kitchen-sand" : "bg-canvas")}
                    <View className="min-w-0 flex-1 gap-1">
                      <Text className="font-bold text-ink">{sections[key].title}</Text>
                      <Text className="text-xs text-copy-muted">{sectionDetail(key)}</Text>
                    </View>
                    {chevron}
                  </TouchableOpacity>)}
              </View>
            </>
          ) : (
            <>
              {direct && (
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="继续本机做饭"
                  onPress={() => go("/cooking-mode", { recipeId: direct.recipeId })}
                  className="gap-2 rounded-[20px] border border-line bg-kitchen-sage p-4 active:opacity-70">
                  {badge("正在做饭 · 本机")}
                  <Text className="text-xl font-bold text-ink" numberOfLines={2}>{direct.title}</Text>
                  <View className="flex-row flex-wrap items-center justify-between gap-2">
                    <Text className="text-sm text-brand-strong">第 {direct.step + 1}/{direct.total} 步</Text>
                    <View className="min-h-11 flex-row items-center gap-1 rounded-xl bg-brand-fill px-3"><Text className="font-bold text-on-brand">继续做饭</Text><Ionicons name="arrow-forward" color={colors["on-brand"]} size={16} /></View>
                  </View>
                </TouchableOpacity>
              )}
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="烹饪队列"
                onPress={() => go("/cooking-queue", next ? { highlightQueueItemId: next.id } : {})}
                className="gap-2 rounded-[20px] border border-line bg-kitchen-sage p-4 active:opacity-70">
                <View className="flex-row items-center justify-between gap-2">
                  {badge("烹饪队列")}
                  {queue.length > 0 && <Text className="text-xs font-medium text-brand-strong">{queue.length} 道待做或在做</Text>}
                </View>
                <View className="flex-row items-center gap-3">
                  <View className="min-w-0 flex-1">
                    <Text className="text-xl font-bold leading-7 text-ink" numberOfLines={2}>{next?.title || sectionDetail("queue")}</Text>
                    {next && <Text className="mt-1 text-sm text-brand-strong">{summary.queueStatus}{next.recipeAvailable ? "" : " · 菜谱已不可用"}</Text>}
                  </View>
                  <View className="h-14 w-14 items-center justify-center rounded-2xl bg-kitchen-paper">
                    <Ionicons name="flame-outline" color={colors["brand-strong"]} size={28} />
                  </View>
                </View>
                {summary.prep && <>
                  <View className="flex-row flex-wrap items-center justify-between gap-1">
                    <Text className="text-xs text-brand-strong">已备食材 {summary.prep.completed}/{summary.prep.total}</Text>
                    <Text className="text-xs font-semibold text-brand-strong">{summary.prep.percent}%</Text>
                  </View>
                  <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: summary.prep.percent }} className="h-1.5 overflow-hidden rounded-full bg-kitchen-paper">
                    <View className="h-full rounded-full bg-brand-fill" style={{ width: `${summary.prep.percent}%` }} />
                  </View>
                </>}
                <View className="flex-row flex-wrap items-center justify-between gap-2">
                  <Text className="min-w-[90px] flex-1 text-xs text-brand-strong" numberOfLines={2}>{queue.length > 1 ? `另有 ${queue.length - 1} 道：${queue[1].title}` : next ? "查看备料与开灶安排" : guest ? "登录后查看" : "查看待做菜谱"}</Text>
                  <View className="min-h-11 flex-row items-center gap-1 rounded-xl bg-brand-fill px-3">
                    <Text className="font-bold text-on-brand">{next ? "查看进度" : "查看队列"}</Text>
                    <Ionicons name="arrow-forward" size={15} color={colors["on-brand"]} />
                  </View>
                </View>
              </TouchableOpacity>

              <TouchableOpacity accessibilityRole="button" accessibilityLabel="待吃餐" onPress={() => go("/prepared-meals")}
                className="gap-2 rounded-[20px] border border-line bg-kitchen-sand p-3.5 active:opacity-70">
                <View className="flex-row flex-wrap items-center gap-2">
                  <Ionicons name="restaurant-outline" size={18} color={colors["brand-strong"]} />
                  <Text className="text-base font-bold text-ink">待吃餐</Text>
                  <View className="flex-1" />
                  <Text className="text-xs font-semibold text-brand-strong">{ready.length ? `${ready.length} 道尚有剩余` : sectionDetail("prepared")}</Text>
                  {chevron}
                </View>
                {ready.length > 0 && <View className={`gap-2 ${stacked ? "" : "flex-row"}`}>
                  {ready.slice(0, 2).map(meal =>
                    <View key={meal.id} className={`min-w-0 gap-1 rounded-xl border border-line bg-kitchen-paper p-2.5 ${stacked ? "" : "flex-1"}`}>
                      <Text numberOfLines={2} className="font-bold text-ink">{meal.food_name}</Text>
                      <Text className="text-xs text-copy-muted">剩余 {meal.remaining_servings} 份</Text>
                    </View>)}
                </View>}
                <Text className="text-xs text-copy-muted">确认实际食用后，才记入饮食记录。</Text>
              </TouchableOpacity>

              <View className={`gap-3 ${stacked ? "" : "flex-row"}`}>
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="采购清单" onPress={() => go("/shopping-list")}
                  className={`min-w-0 gap-1.5 rounded-[18px] border border-line bg-brand-soft p-3 active:opacity-70 ${stacked ? "" : "flex-1"}`}>
                  <View className="flex-row items-center justify-between">{iconBox("basket-outline")}{chevron}</View>
                  <Text className="font-bold text-ink">采购清单</Text>
                  <Text className="text-sm font-semibold text-brand-strong">{sectionDetail("shopping").replace(" · 个人清单", "")}</Text>
                  {pendingShopping.length > 0 && <View className="flex-row flex-wrap gap-1">
                    {pendingShopping.slice(0, 3).map(item => <Text key={item.id} numberOfLines={1} className="max-w-full rounded-full border border-line bg-kitchen-paper px-2 py-1 text-xs text-ink">{item.name}</Text>)}
                  </View>}
                  <Text className={`${stacked ? "" : "mt-auto"} text-xs text-copy-muted`}>个人清单 · 勾选后可入库</Text>
                </TouchableOpacity>
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="我的餐单" onPress={() => go("/meal-plans")}
                  className={`min-w-0 gap-1.5 rounded-[18px] border border-line bg-kitchen-paper p-3 active:opacity-70 ${stacked ? "" : "flex-1"}`}>
                  <View className="flex-row items-center justify-between">{iconBox("book-outline", "bg-canvas")}{chevron}</View>
                  <Text className="font-bold text-ink">我的餐单</Text>
                  <Text className="text-sm font-semibold text-brand-strong">{sectionDetail("plans")}</Text>
                  {nextMeals.map(item => <Text key={item.id} className="text-xs leading-5 text-copy-muted" numberOfLines={2}>
                    {item.plannedDate.slice(5).replace("-", "/")} {item.mealType} · <Text className="font-semibold text-ink">{item.title}</Text>
                  </Text>)}
                  {currentPlans.length > 0 && !nextMeals.length && <Text className="text-xs text-copy-muted" numberOfLines={2}>{currentPlans[0].title}</Text>}
                  <Text className={`${stacked ? "" : "mt-auto"} text-xs text-copy-muted`}>查看、换菜或调整份量</Text>
                </TouchableOpacity>
              </View>
              {planButton(false)}
            </>
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}
