
import { Text, TouchableOpacity, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@/components/KitchenIcons";
import { useAppThemeColors } from "@/hooks/useAppThemeColors";
import { songti } from "@/utils/typography";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import type { CookingQueueItem } from "@/services/api";
import type { DirectCookingResume } from "@/utils/cookingProgress";

type ResumeEntry =
  | { kind: "queue"; recipeId: number; item: CookingQueueItem }
  | { kind: "local"; recipeId: number; progress: DirectCookingResume };

export function getCookingResumeEntries(queue: CookingQueueItem[], direct: DirectCookingResume | null): ResumeEntry[] {
  const entries: ResumeEntry[] = queue
    .filter(item => item.status === "cooking" && item.recipeAvailable)
    .map(item => ({ kind: "queue", recipeId: item.recipeId, item }));
  if (direct && !entries.some(entry => entry.recipeId === direct.recipeId)) {
    entries.push({ kind: "local", recipeId: direct.recipeId, progress: direct });
  }
  return entries;
}

export function KitchenResumeSection({ entries }: { entries: ResumeEntry[] }) {
  const router = useSafeRouter();
  const colors = useAppThemeColors();
  const { width, fontScale } = useWindowDimensions();
  const stacked = width < 350 || fontScale > 1.25;
  if (!entries.length) return null;
  return (
    <View className="overflow-hidden rounded-[22px] border border-line bg-kitchen-paper">
      <View className="flex-row items-center gap-2 px-4 pt-3 pb-1">
        <Ionicons name="flame-outline" size={17} color={colors["brand-strong"]} />
        <Text accessibilityRole="header" className="flex-1 text-sm font-bold text-brand-strong">正在做饭</Text>
        {entries.length > 1 && <Text className="text-sm text-brand-strong">{entries.length} 道在做</Text>}
      </View>
      {entries.map((entry, index) => {
        const title = entry.kind === "queue" ? entry.item.title : entry.progress.title;
        const detail = entry.kind === "local" ? `第 ${entry.progress.step + 1} / ${entry.progress.total} 步` : "从上次的进度继续";
        return (
          <TouchableOpacity key={entry.kind === "queue" ? entry.item.id : `recipe-${entry.recipeId}`}
            accessibilityRole="button" accessibilityLabel="继续做饭" accessibilityHint={title}
            onPress={() => router.push("/cooking-mode", entry.kind === "queue" ? {
              recipeId: entry.recipeId, queueItemId: entry.item.id, queueVersion: entry.item.version, fromQueue: true,
            } : { recipeId: entry.recipeId })}
            className={["min-h-12 gap-3 overflow-hidden px-4 py-3.5", stacked ? "items-start" : "flex-row items-center", index > 0 ? "border-t border-line" : ""].join(" ")}>

            <View className={stacked ? "w-full" : "min-w-0 flex-1"}>
              <Text style={index === 0 ? songti : undefined} className={index === 0 ? "text-2xl font-black text-ink" : "text-lg font-bold text-ink"}>{title}</Text>
              <Text className="mt-1 text-sm text-copy-muted">{detail}</Text>
              {entry.kind === "local" && entry.progress.total > 0 && (
                <View className="mt-2 h-1.5 overflow-hidden rounded-full bg-line">
                  <View className="h-full rounded-full bg-brand" style={{ width: `${Math.min(100, Math.max(0, entry.progress.step / entry.progress.total * 100))}%` }} />
                </View>
              )}
            </View>
            <View className="flex-row items-center gap-1.5 min-h-11 rounded-xl bg-brand-fill px-3 py-2">
              <Text className="text-sm font-bold text-on-brand">继续做饭</Text>
              <Ionicons name="arrow-forward" size={15} color={colors["on-brand"]} />
            </View>
          </TouchableOpacity>
        );
      })}
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="浏览其他菜谱"
        onPress={() => router.navigate("/recipes")}
        className="min-h-11 flex-row items-center justify-between border-t border-line px-4 py-2.5">
        <Text className="text-sm font-medium text-copy-muted">浏览其他菜谱</Text>
        <Ionicons name="chevron-forward" size={16} color={colors.brand} />
      </TouchableOpacity>
    </View>
  );
}
