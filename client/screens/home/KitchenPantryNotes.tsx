import { Text, TouchableOpacity, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { useAppThemeColors } from "@/hooks/useAppThemeColors";
import type { useHomeData } from "./useHomeData";

type Props = Pick<ReturnType<typeof useHomeData>, "inventoryItems" | "expiringItems" | "preparedMeals" | "loading" | "failures"> & {
  isAuthenticated: boolean;
};

export function KitchenPantryNotes({ inventoryItems, expiringItems, preparedMeals, loading, failures, isAuthenticated }: Props) {
  const router = useSafeRouter();
  const { fontScale } = useWindowDimensions();
  const mealFailed = failures.includes("待吃餐");
  const meal = mealFailed ? undefined : preparedMeals[0];
  const priority = expiringItems.length > 0;
  const stock = inventoryItems[0];
  const inventoryDetail = priority ? expiringItems.slice(0, 3).map(item => item.food_name).join("、")
    : stock ? "暂无临期食材" : "录入后可查看提醒";
  const inventoryTitle = priority ? `${expiringItems.length} 样食材` : stock ? `${inventoryItems.length} 样食材` : "保鲜库空空的";

  return (
    <View className={fontScale > 1.3 ? "mt-4 gap-3" : "mt-4 flex-row gap-3"}>
      <KitchenNote
        stamp={priority ? "优先用" : "保鲜库"} icon="basket-outline"
        title={!isAuthenticated ? "我的食材" : failures.includes("库存") ? "库存未更新" : loading && !stock ? "正在读取…" : inventoryTitle}
        detail={!isAuthenticated ? "登录后管理库存" : failures.includes("库存") ? "请重新加载" : inventoryDetail}
        action="查看库存" onPress={() => router.navigate("/inventory", { segment: "inventory" })}
      />
      <KitchenNote
        stamp="待吃餐" icon="restaurant-outline"
        title={!isAuthenticated ? "做好的饭" : mealFailed ? "待吃餐未更新" : meal?.food_name ?? (loading ? "正在读取…" : "暂无待吃餐")}
        detail={!isAuthenticated ? "登录后查看份量" : mealFailed ? "请重新加载" : meal
          ? `还剩 ${meal.remaining_servings} 份${preparedMeals.length > 1 ? ` · 另有 ${preparedMeals.length - 1} 餐` : ""}` : "做好后留在这里"}
        action={meal ? "记录食用" : "查看待吃餐"}
        onPress={() => isAuthenticated ? router.push("/prepared-meals", meal && !mealFailed ? { eatMealId: meal.id } : {}) : router.push("/login", { returnTo: { pathname: "/prepared-meals" } })}
      />
    </View>
  );
}

function KitchenNote({ stamp, icon, title, detail, action, onPress }: {
  stamp: string; icon: "basket-outline" | "restaurant-outline"; title: string; detail: string; action: string; onPress: () => void;
}) {
  const colors = useAppThemeColors();
  const { fontScale } = useWindowDimensions();
  return (
    <TouchableOpacity accessibilityRole="button" onPress={onPress}
      className={["min-h-[118px] rounded-2xl border border-line bg-surface px-3.5 py-3 active:opacity-70", fontScale > 1.3 ? "" : "flex-1"].join(" ")}>
      <View className="flex-row items-center gap-1.5">
        <Ionicons name={icon} size={15} color={colors["brand-strong"]} />
        <Text className="text-xs font-bold text-copy-muted">{stamp}</Text>
      </View>
      <Text numberOfLines={2} className="mt-1.5 text-lg font-bold text-ink">{title}</Text>
      <Text numberOfLines={2} className="mt-0.5 text-sm text-ink/75">{detail}</Text>
      <View className="mt-auto flex-row items-center gap-1 pt-3">
        <Text className="text-sm font-bold text-brand-strong">{action}</Text>
        <Ionicons name="arrow-forward" size={16} color={colors["brand-strong"]} />
      </View>
    </TouchableOpacity>
  );
}
