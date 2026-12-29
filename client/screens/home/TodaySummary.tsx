import { KitchenCardStamp } from "./KitchenCardStamp";
import { Text, TouchableOpacity, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@/components/KitchenIcons";
import Svg, { Circle } from "react-native-svg";
import { useAppThemeColors } from "@/hooks/useAppThemeColors";
import type { useHealthSummary } from "@/hooks/useHealthSummary";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { formatNutritionSummary, summarizeNutrition } from "@/utils/nutritionSummary";
import { songti } from "@/utils/typography";
import type { DietRecord } from "./types";

export function SummaryHeading({ title, detail }: { title: string; detail?: string }) {
  const colors = useAppThemeColors();
  return (
    <View className="flex-row items-center gap-1">
      <Text style={songti} className="flex-1 text-lg font-black text-ink">{title}</Text>
      {detail && <Text className="text-sm font-medium text-brand">{detail}</Text>}
      <Ionicons name="chevron-forward" size={15} color={colors.brand} />
    </View>
  );
}

function CalorieProgress({ percent }: { percent: number }) {
  const colors = useAppThemeColors();
  const circumference = 2 * Math.PI * 28;
  const fill = Math.min(100, Math.max(0, percent));
  return (
    <View className="h-16 w-16 items-center justify-center">
      <View pointerEvents="none" className="absolute inset-0">
        <Svg width={64} height={64}>
          <Circle cx={32} cy={32} r={28} fill="none" stroke={colors.line} strokeWidth={6} />
          {fill > 0 && (
            <Circle cx={32} cy={32} r={28} fill="none" stroke={colors.brand} strokeWidth={6}
              rotation={-90} origin="32, 32" strokeDasharray={[circumference, circumference]}
              strokeDashoffset={circumference * (1 - fill / 100)} />
          )}
        </Svg>
      </View>
      <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.15}
        className="max-w-[46px] text-sm font-bold text-brand-strong">{`${percent}%`}</Text>
    </View>
  );
}

function MetricRow({ items }: { items: [string, string][] }) {
  const { fontScale } = useWindowDimensions();
  const stacked = fontScale > 1.3;
  return (
    <View className={stacked ? "gap-2" : "flex-row"}>
      {items.map(([label, value], index) => (
        <View key={label} accessible accessibilityLabel={label + value}
          className={stacked ? "flex-row flex-wrap items-center justify-between gap-1"
            : `min-w-0 flex-1 items-center gap-1 px-1 ${index ? "border-l border-line" : ""}`}>
          <Text className="text-xs text-ink/70">{label}</Text>
          <Text className="text-center text-base font-bold text-ink">{value}</Text>
        </View>
      ))}
    </View>
  );
}

export function TodaySummary({ records, water, health }: { records: DietRecord[]; water?: number | null; health: ReturnType<typeof useHealthSummary> }) {
  const router = useSafeRouter();
  const { profile, targetCalories, targetLabel } = health;
  const calories = summarizeNutrition(records.map(record => record.calories));
  const progress = calories.incomplete || calories.total == null || !(targetCalories > 0)
    ? null : Math.round(calories.total / targetCalories * 100);
  const measurements = profile?.currentMeasurements;
  const metrics: [string, string][] = [
    ["蛋白质", formatNutritionSummary(summarizeNutrition(records.map(row => row.protein)), "g")],
    ["碳水", formatNutritionSummary(summarizeNutrition(records.map(row => row.carbs)), "g")],
    ["脂肪", formatNutritionSummary(summarizeNutrition(records.map(row => row.fat)), "g")],
  ];
  const healthMetrics: [string, string][] = [
    ["体重", measurements?.weight ? `${measurements.weight.value} kg` : "—"],
    ["体脂率", measurements?.body_fat ? `${measurements.body_fat.value}%` : "—"],
    ["今日饮水", water != null ? `${water} ml` : "—"],
  ];
  return (
    <View className="overflow-hidden rounded-[20px] border border-line bg-kitchen-paper">
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="查看饮食记录" onPress={() => router.navigate("/recipes", { section: "records" })} className="gap-4 overflow-hidden p-4 active:opacity-70">
        <KitchenCardStamp glyph="记" />
        <SummaryHeading title="今日饮食" detail={records.length ? `${records.length} 笔 · 查看记录` : "查看记录"} />
        {records.length === 0 ? <Text className="text-sm text-copy-muted">今天还没记录饮食</Text> : (
          <>
            <View className="flex-row items-center gap-3">
              <View className="min-w-0 flex-1 gap-1">
                <View className="flex-row flex-wrap items-baseline gap-x-1.5">
                  {calories.incomplete && calories.total != null && <Text className="text-xs text-ink/70">已知</Text>}
                  <Text className="text-[32px] font-bold leading-10 text-brand-strong">{calories.total ?? "未知"}</Text>
                  <Text className="text-sm text-ink/70">/ {targetCalories} kcal</Text>
                </View>
                <Text className="text-xs text-ink/70">{targetLabel}</Text>
              </View>
              {progress == null ? <Text className="text-xs text-ink/70">热量待补全</Text> : <CalorieProgress percent={progress} />}
            </View>
            <MetricRow items={metrics} />
            {calories.incomplete && <Text className="text-xs text-copy-muted">营养待补全</Text>}
          </>
        )}
      </TouchableOpacity>
      <TouchableOpacity onPress={() => router.push("/health-data")} accessibilityRole="button"
        className="gap-3 border-t border-line bg-kitchen-sage/30 p-4 active:opacity-70">
        <SummaryHeading title="健康档案" />
        {healthMetrics.some(([, value]) => value !== "—") && <MetricRow items={healthMetrics} />}
      </TouchableOpacity>
    </View>
  );
}
