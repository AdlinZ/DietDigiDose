import { Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@/components/KitchenIcons";
import { useAppThemeColors } from "@/hooks/useAppThemeColors";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { formatInventoryQuantity, getInventoryStorageDisplay, groupInventoryByStorage } from "@/utils/inventory";
import type { InventoryItem } from "./types";
import { SummaryHeading } from "./TodaySummary";

export function InventorySummary({ items }: { items: InventoryItem[] }) {
  const colors = useAppThemeColors();
  const router = useSafeRouter();
  const first = items[0];
  if (!first) return null;
  const groups = groupInventoryByStorage(items);
  const locations = [
    { label: "冷藏", count: groups.冷藏.length, color: colors.brand },
    { label: "冷冻", count: groups.冷冻.length, color: colors.info },
    { label: "常温", count: groups.常温.length, color: colors.highlight },
    { label: "位置待确认", count: groups.位置待确认.length, color: colors["copy-muted"] },
  ].filter(item => item.count > 0);

  return (
    <TouchableOpacity accessibilityRole="button" onPress={() => router.navigate("/inventory", { segment: "inventory" })}
      className="mt-4 gap-4 rounded-[20px] border border-line bg-kitchen-paper p-4 active:opacity-70">
      <SummaryHeading title="库存分布" detail={`共 ${items.length} 样`} />
      <View className="gap-3">
        <View className="h-2.5 flex-row gap-1">
          {locations.map(({ label, count, color }) => (
            <View key={label} className="rounded-full" style={{ flex: count, backgroundColor: color }} />
          ))}
        </View>
        <View className="flex-row flex-wrap justify-between gap-x-4 gap-y-2">
          {locations.map(({ label, count, color }) => (
            <View key={label} className="flex-row items-center gap-1.5">
              <View className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} />
              <Text className="text-sm text-ink/80">{label}</Text>
              <Text className="text-base font-bold text-ink">{count}</Text>
            </View>
          ))}
        </View>
      </View>
      <View className="flex-row items-center gap-2 border-t border-line pt-3">
        <Ionicons name="cube-outline" size={15} color={colors["copy-muted"]} />
        <Text numberOfLines={1} className="min-w-0 flex-1 text-sm text-ink">{first.food_name}</Text>
        <Text className="shrink text-xs text-ink/70">{getInventoryStorageDisplay(first.storage_location)} · {formatInventoryQuantity(first.quantity)}</Text>
      </View>
    </TouchableOpacity>
  );
}
