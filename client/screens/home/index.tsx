import { useCallback, useState } from "react";
import { RefreshControl, ScrollView, Text, TouchableOpacity, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { KitchenHeader } from "@/components/KitchenHeader";
import { OnboardingProgressCard } from "@/components/OnboardingProgressCard";
import { Screen } from "@/components/Screen";
import { useAuth, useAuthFetch } from "@/contexts/AuthContext";
import { useHealthSummary } from "@/hooks/useHealthSummary";
import { useAppThemeColors } from "@/hooks/useAppThemeColors";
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
  const [today, setToday] = useState(() => toLocalDateKey());
  const { recipes, recommendations, inventoryItems, expiringItems, preparedMeals, queue, todayRecords,
    healthLogs, loading, error, failures, refresh } = useHomeData(authFetch, isAuthenticated, today);
  useFocusEffect(useCallback(() => {
    const date = toLocalDateKey();
    if (date !== today) setToday(date);
    else void refresh();
  }, [today, refresh]));

  const resumes = isAuthenticated ? getCookingResumeEntries(queue, directResume) : [];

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
          <View className="gap-5">
            {resumes.length > 0 ? (
              <KitchenResumeSection entries={resumes} />
            ) : (
              <KitchenCarousel recipes={recipes} recommendations={recommendations} queue={queue}
                servings={health.profile?.kitchen_constraints?.servings} loading={loading}
                failed={failures.includes("菜谱")} retry={refresh} />
            )}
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
