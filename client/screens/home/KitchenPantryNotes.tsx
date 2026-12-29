
import { Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@/components/KitchenIcons";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { useAppThemeColors } from "@/hooks/useAppThemeColors";
import { createAuthReturnTo } from "@/utils/authReturnTo";
import { daysUntilDateKey, formatInventoryQuantity, getInventoryStorageDisplay, groupInventoryByStorage } from "@/utils/inventory";
import type { useHomeData } from "./useHomeData";

type Props = Pick<ReturnType<typeof useHomeData>, "inventoryItems" | "expiringItems" | "preparedMeals" | "loading" | "failures"> & {
  isAuthenticated: boolean;
};

export function KitchenPantryNotes({ inventoryItems, expiringItems, preparedMeals, loading, failures, isAuthenticated }: Props) {
  const router = useSafeRouter();
  const colors = useAppThemeColors();
  const stockFailed = failures.includes("库存");
  const mealFailed = failures.includes("待吃餐");
  const meal = isAuthenticated && !mealFailed ? preparedMeals[0] : undefined;
  const readyStock = isAuthenticated && !stockFailed;
  const expiring = readyStock ? expiringItems : [];
  const inStock = readyStock ? inventoryItems.filter(item => item.is_available !== false) : [];
  const preview = inStock.filter(item => !expiring.some(exp => exp.id === item.id)).slice(0, 6);
  const groups = groupInventoryByStorage(inStock);
  const locations = (["冷藏", "冷冻", "常温", "位置待确认"] as const).filter(key => groups[key].length);
  const inventoryDetail = !isAuthenticated ? "登录后管理食材" : stockFailed ? "库存未更新 · 打开保鲜库重试"
    : loading && !inStock.length ? "正在读取库存…" : inStock.length ? `${inStock.length} 样食材` : "还没有食材";
  const mealDetail = !isAuthenticated ? "登录后查看" : mealFailed ? "待吃餐未更新"
    : meal ? `${meal.food_name} · 剩 ${meal.remaining_servings} 份${preparedMeals.length > 1 ? ` · 另有 ${preparedMeals.length - 1} 餐` : ""}`
    : loading ? "正在读取…" : "暂无待吃餐";
  const openIntake = (action: "add" | "photo") => {
    const params = { action };
    if (isAuthenticated) router.push({ pathname: "/inventory", params });
    else router.push("/login", { returnTo: createAuthReturnTo("/inventory", params) });
  };

  return (
    <View className="overflow-hidden rounded-[20px] border border-line bg-kitchen-paper">
      {expiring.length > 0 && (
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="查看临期食材"
          onPress={() => router.navigate("/inventory", { segment: "inventory" })}
          className="gap-1.5 bg-warm-soft px-4 py-3 active:opacity-70">
          {expiring.slice(0, 3).map(item => {
            const days = daysUntilDateKey(item.expiration_date);
            const due = days == null ? "日期待核对" : days === 0 ? "今天到期" : days === 1 ? "明天到期" : `剩 ${days} 天`;
            return (
              <View key={item.id} className="min-h-8 flex-row flex-wrap items-center gap-2">
                <Ionicons name="time-outline" size={16} color={colors.warm} />
                <Text className="min-w-[80px] flex-1 text-sm font-bold text-ink">{item.food_name}</Text>
                <Text className="text-xs text-copy-muted">{formatInventoryQuantity(item.quantity)}</Text>
                <Text className="rounded-full border border-line px-2 py-1 text-xs font-bold text-warm">{due}</Text>
              </View>
            );
          })}
          {expiring.length > 3 && <Text className="text-xs text-warm">另有 {expiring.length - 3} 项临期食材</Text>}
        </TouchableOpacity>
      )}
      <View className="gap-2 px-3 pb-3 pt-3">
        {readyStock && preview.length > 0 && (
          <View className="flex-row flex-wrap gap-y-2">
            {preview.map(item => (
              <View key={item.id} className="w-1/2 px-1">
                <View className="min-h-14 justify-center gap-1 rounded-xl border border-line px-3 py-2">
                  <Text numberOfLines={1} className="text-base font-bold text-ink">{item.food_name}</Text>
                  <Text numberOfLines={1} className="text-xs text-copy-muted">{formatInventoryQuantity(item.quantity)} · {getInventoryStorageDisplay(item.storage_location)}</Text>
                </View>
              </View>
            ))}
          </View>
        )}
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="查看库存"
          onPress={() => router.navigate("/inventory", { segment: "inventory" })}
          className="min-h-11 flex-row flex-wrap items-center justify-between gap-2 px-1 py-1 active:opacity-70">
          <View className="min-w-0 flex-1 gap-1">
            <Text className="text-sm font-semibold text-ink">{inventoryDetail}</Text>
            <View className="flex-row flex-wrap gap-x-2 gap-y-1">
              {locations.map(key => <Text key={key} className="text-xs text-copy-muted">{key} {groups[key].length}</Text>)}
            </View>
          </View>
          <View className="flex-row items-center gap-1">
            <Text className="text-sm font-bold text-brand-strong">全部明细</Text>
            <Ionicons name="chevron-forward" size={15} color={colors["brand-strong"]} />
          </View>
        </TouchableOpacity>
        <View className="flex-row flex-wrap gap-2">
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="拍照入库" onPress={() => openIntake("photo")}
            className="min-h-12 min-w-[116px] grow flex-row items-center justify-center gap-2 rounded-xl bg-brand-fill px-3 active:opacity-70">
            <Ionicons name="camera-outline" size={20} color={colors["on-brand"]} />
            <Text className="text-sm font-bold text-on-brand">拍照入库</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="录入食材" onPress={() => openIntake("add")}
            className="min-h-12 min-w-[116px] grow flex-row items-center justify-center gap-2 rounded-xl border border-line px-3 active:opacity-70">
            <Ionicons name="create-outline" size={20} color={colors["brand-strong"]} />
            <Text className="text-sm font-bold text-brand-strong">录入食材</Text>
          </TouchableOpacity>
        </View>
      </View>
      <TouchableOpacity accessibilityRole="button"
        onPress={() => isAuthenticated ? router.push("/prepared-meals", meal ? { eatMealId: meal.id } : {})
          : router.push("/login", { returnTo: createAuthReturnTo("/prepared-meals") })}
        className="min-h-12 flex-row flex-wrap items-center gap-x-2 gap-y-1 border-t border-line px-4 py-3 active:opacity-70">
        <Ionicons name="restaurant-outline" size={17} color={colors["brand-strong"]} />
        <View className="min-w-[115px] flex-1">
          <Text className="text-sm font-bold text-ink">待吃餐</Text>
          <Text className="text-xs text-copy-muted" numberOfLines={2}>{mealDetail}</Text>
        </View>
        <Text className="text-sm font-bold text-brand-strong">{meal ? "记录食用" : "查看待吃餐"}</Text>
        <Ionicons name="chevron-forward" size={15} color={colors["brand-strong"]} />
      </TouchableOpacity>
    </View>
  );
}
