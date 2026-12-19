import { Text, View } from "react-native";
import type { DietRecord } from "@/services/api";
import { formatNutritionSummary, summarizeNutrition } from "@/utils/nutritionSummary";
import { songti } from "@/utils/typography";

export type WeekDayMeals = { key: string; records: DietRecord[] | null };

export function WeeklyTrend({ days: input }: { days: WeekDayMeals[] }) {
  const days = input.map(({ key, records }) => ({ key, count: records?.length ?? null, calories: summarizeNutrition((records ?? []).map(row => row.calories)) }));
  const known = days.filter(day => day.calories.total != null && !day.calories.incomplete);
  const average = known.length ? Math.round(known.reduce((sum, day) => sum + day.calories.total!, 0) / known.length) : null;
  const max = Math.max(1, ...days.map(day => day.calories.total ?? 0));
  return (
    <View className="gap-3 border-t border-line px-4 py-4">
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text className="text-lg font-black text-ink" style={songti}>所选 7 日热量趋势</Text>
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
            {day.count === null ? "未读取" : day.count === 0 ? "未记录" : day.calories.total == null ? "热量未知" : formatNutritionSummary(day.calories, " kcal")}
          </Text>
        </View>
      ))}
      {days.some(day => day.calories.incomplete) && (
        <Text className="text-xs text-copy-muted">部分餐次热量未知，“已知”仅为小计</Text>
      )}
    </View>
  );
}
