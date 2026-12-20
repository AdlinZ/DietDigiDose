import { KitchenCardStamp } from "./KitchenCardStamp";
import { Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { useAppThemeColors } from "@/hooks/useAppThemeColors";
import { createAuthReturnTo } from "@/utils/authReturnTo";
import { groupInventoryByStorage } from "@/utils/inventory";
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
  const groups = groupInventoryByStorage(readyStock ? inventoryItems : []);
  const locations = (["冷藏", "冷冻", "常温", "位置待确认"] as const).filter(key => groups[key].length);
  const inventoryDetail = !isAuthenticated ? "登录后管理食材" : stockFailed ? "库存未更新 · 打开保鲜库重试"
    : loading && !inventoryItems.length ? "正在读取库存…" : inventoryItems.length ? `${inventoryItems.length} 样食材` : "还没有食材";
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
      <View className="gap-2 overflow-hidden px-4 pb-3 pt-1">
        <KitchenCardStamp glyph="藏" />
        <View className="flex-row flex-wrap items-center gap-x-2">
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="查看库存"
            onPress={() => router.navigate("/inventory", { segment: "inventory" })}
            className="min-h-12 min-w-[112px] flex-1 flex-row items-center gap-1.5 py-2 active:opacity-70">
            <Ionicons name="basket-outline" size={18} color={colors["brand-strong"]} />
            <Text className="shrink text-base font-bold text-ink">保鲜库</Text>
            <Ionicons name="chevron-forward" size={14} color={colors.brand} />
          </TouchableOpacity>
          <View className="flex-row items-center gap-1">
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="录入食材" onPress={() => openIntake("add")}
              className="min-h-11 flex-row items-center gap-1 rounded-full border border-line px-2.5 active:opacity-70">
              <Ionicons name="add-outline" size={17} color={colors["brand-strong"]} />
              <Text className="text-sm font-bold text-brand-strong">录入</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="拍照入库" onPress={() => openIntake("photo")}
              className="min-h-11 min-w-11 flex-row items-center justify-center gap-1 rounded-full bg-kitchen-sage px-2.5 active:opacity-70">
              <Ionicons name="camera-outline" size={17} color={colors["brand-strong"]} />
              <Text className="text-sm font-bold text-brand-strong">拍照</Text>
            </TouchableOpacity>
          </View>
        </View>
        <View className="flex-row flex-wrap items-baseline gap-x-2 gap-y-1">
          <Text className="text-sm font-semibold text-ink">{inventoryDetail}</Text>
          {locations.map(key => (
            <Text key={key} className="text-xs text-copy-muted">{key} {groups[key].length}</Text>
          ))}
        </View>
        {expiring.length > 0 && (
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="查看临期食材"
            onPress={() => router.navigate("/inventory", { segment: "inventory" })}
            className="min-h-11 flex-row items-center gap-2 rounded-xl bg-warm-soft px-2.5 py-2 active:opacity-70">
            <Ionicons name="time-outline" size={16} color={colors.warm} />
            <Text className="flex-1 text-sm font-semibold text-ink" numberOfLines={2}>
              优先用 · {expiring.slice(0, 3).map(item => item.food_name).join("、")}{expiring.length > 3 ? ` 等 ${expiring.length} 样` : ""}
            </Text>
            <Ionicons name="chevron-forward" size={15} color={colors.warm} />
          </TouchableOpacity>
        )}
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
