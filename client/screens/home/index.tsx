import { useCallback, useState } from "react";
import { RefreshControl, ScrollView, Text, TouchableOpacity, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KitchenHeader } from "@/components/KitchenHeader";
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
import { KitchenPantryNotes } from "./KitchenPantryNotes";
import { getCookingResumeEntries, KitchenResumeSection } from "./KitchenResumeSection";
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
  const [today, setToday] = useState(() => toLocalDateKey());
  const { recipes, recommendations, inventoryItems, expiringItems, preparedMeals, queue, todayRecords,
    healthLogs, loading, error, failures, refresh } = useHomeData(authFetch, isAuthenticated, today);
  useFocusEffect(useCallback(() => {
    const date = toLocalDateKey();
    if (date !== today) setToday(date);
    else void refresh();
  }, [today, refresh]));

  const resumes = isAuthenticated ? getCookingResumeEntries(queue, directResume) : [];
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
          {resumes.length > 0 ? (
            <KitchenResumeSection entries={resumes} />
          ) : (
            <KitchenCarousel recipes={recipes} recommendations={recommendations} queue={queue}
              servings={health.profile?.kitchen_constraints?.servings} loading={loading}
              failed={failures.includes("菜谱")} retry={refresh} />
          )}
          <KitchenPantryNotes inventoryItems={inventoryItems} expiringItems={expiringItems} preparedMeals={preparedMeals}
            loading={loading} failures={failures} isAuthenticated={isAuthenticated} />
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
