import { useCallback, useState } from "react";
import { RefreshControl, ScrollView, Text, TouchableOpacity, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@/components/KitchenIcons";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { KitchenHeader } from "@/components/KitchenHeader";
import { OnboardingProgressCard } from "@/components/OnboardingProgressCard";
import { Screen } from "@/components/Screen";
import { useAuth, useAuthFetch } from "@/contexts/AuthContext";
import { useHealthSummary } from "@/hooks/useHealthSummary";
import { useAppThemeColors } from "@/hooks/useAppThemeColors";
import { useLocalToday } from "@/hooks/useLocalToday";
import { toLocalDateKey } from "@/utils/date";
import { readLatestDirectCooking, type DirectCookingResume } from "@/utils/cookingProgress";
import { getPrivateStorageGeneration } from "@/utils/userStorage";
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
  const router = useSafeRouter();
  const today = useLocalToday();
  const { recipes, recommendations, inventoryItems, expiringItems, preparedMeals, queue, todayRecords,
    healthLogs, loading, error, failures, refresh } = useHomeData(authFetch, isAuthenticated, today);
  useFocusEffect(useCallback(() => {
    if (today === toLocalDateKey()) void refresh();
  }, [today, refresh]));

  // A focus refresh must not pull the iOS scroll view down over cached content.
  const [pulling, setPulling] = useState(false);
  const onPull = async () => {
    setPulling(true);
    try {
      await refresh();
    } finally {
      setPulling(false);
    }
  };

  const resumes = isAuthenticated ? getCookingResumeEntries(queue, directResume) : [];

  return (
    <Screen safeAreaEdges={["top", "left", "right"]}>
      <KitchenHeader active="today" />
      <ScrollView showsVerticalScrollIndicator={false} className="bg-canvas"
        contentContainerStyle={{ paddingBottom: bottom + 104 }}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} tintColor={colors.brand} />}>
        <View className="mx-auto w-full max-w-[600px] px-4 pt-4">
          <OnboardingProgressCard />
          {error && (
            <TouchableOpacity accessibilityRole="button" onPress={refresh} className="mb-3 min-h-11 justify-center rounded-2xl bg-warm-soft p-3">
              <Text className="text-sm text-ink">{error} · 点击重试</Text>
            </TouchableOpacity>
          )}
          <View className="gap-3">
            {resumes.length > 0 ? (
              <KitchenResumeSection entries={resumes} />
            ) : (
              <KitchenCarousel recipes={recipes} recommendations={recommendations} queue={queue}
                servings={health.profile?.kitchen_constraints?.servings} loading={loading}
                failed={failures.includes("菜谱")} retry={refresh} />
            )}
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="打开食语"
              onPress={() => router.push("/shiyu")}
              className="min-h-14 flex-row items-center gap-3 rounded-2xl border border-line bg-kitchen-paper px-3 py-2 active:opacity-70">
              <View className="flex-row items-center gap-1 rounded-lg bg-kitchen-sage px-2.5 py-2">
                <Ionicons name="sparkles-outline" size={18} color={colors["brand-strong"]} />
                <Text className="text-sm font-bold text-brand-strong">食语</Text>
              </View>
              <Text className="min-w-0 flex-1 text-sm text-ink">问火候、换食材、安排下一餐</Text>
              <Ionicons name="chevron-forward" size={16} color={colors["brand-strong"]} />
            </TouchableOpacity>
            <KitchenPantryNotes inventoryItems={inventoryItems} expiringItems={expiringItems} preparedMeals={preparedMeals}
              loading={loading} failures={failures} isAuthenticated={isAuthenticated} />
            <KitchenShortcuts isAuthenticated={isAuthenticated} queueCount={queue.length} />
            {isAuthenticated && (
              <TodaySummary health={health} records={todayRecords} water={healthLogs.find(log => log.recorded_date === today)?.water_ml} />
            )}
          </View>
        </View>
      </ScrollView>
    </Screen>
  );
}
