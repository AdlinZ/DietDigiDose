import { ScrollView, Text, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { KitchenHeader } from "@/components/KitchenHeader";
import { songti } from "@/utils/typography";
import { Screen } from "@/components/Screen";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { useAuth } from "@/contexts/AuthContext";
import { useAppThemeColors } from "@/hooks/useAppThemeColors";

const tools = [
  ["我的餐单", "查看已保存的方案，替换菜品或调整份数", "calendar-outline", "/meal-plans"],
  ["采购清单", "勾选已买食材，买完直接入库", "basket-outline", "/shopping-list"],
  ["烹饪队列", "查看备料进度，继续做饭", "timer-outline", "/cooking-queue"],
  ["待吃餐", "管理做好的份量，按实际食用记录", "restaurant-outline", "/prepared-meals"],
] as const;

export default function Preparation() {
  const router = useSafeRouter();
  const { isAuthenticated } = useAuth();
  const colors = useAppThemeColors();
  const insets = useSafeAreaInsets();
  return (
    <Screen safeAreaEdges={["top", "left", "right"]}>
      <KitchenHeader active="prep" />
      <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 100 }} className="px-5 pt-4">
        <View className="mb-4 gap-3 rounded-3xl bg-[#15432a] p-5">
          <Text style={songti} className="text-2xl font-black text-[#fffaf0]">一起安排接下来的几餐</Text>
          <Text className="text-sm leading-6 text-[#e4e9d8]">先看看还有哪些待吃餐，再按库存、人数和时间安排要做的菜。</Text>
          <TouchableOpacity accessibilityRole="button" onPress={() => isAuthenticated
            ? router.push("/cooking-plan") : router.push("/login", { returnTo: { pathname: "/cooking-plan" } })}
            className="min-h-12 flex-row items-center gap-2 self-start rounded-full bg-[#f8e7c6] px-5">
            <Text className="font-bold text-[#163d26]">制定备餐方案</Text>
            <Ionicons name="arrow-forward" size={17} color="#163d26" />
          </TouchableOpacity>
        </View>
        {tools.map(([title, description, icon, path]) => (
          <TouchableOpacity accessibilityRole="button" key={path} onPress={() => router.push(path)}
            className="mb-3 flex-row items-center gap-3 rounded-2xl border border-line bg-surface p-4">
            <Ionicons name={icon} size={22} color={colors.brand} />
            <View className="flex-1 gap-1">
              <Text className="text-base font-bold text-ink">{title}</Text>
              <Text className="text-xs leading-5 text-copy-muted">{description}</Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={colors.ink} />
          </TouchableOpacity>
        ))}
      </ScrollView>
    </Screen>
  );
}
