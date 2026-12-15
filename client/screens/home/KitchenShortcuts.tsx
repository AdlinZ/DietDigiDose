import { Text, TouchableOpacity, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { createAuthReturnTo } from "@/utils/authReturnTo";
import { useAppThemeColors } from "@/hooks/useAppThemeColors";

const shortcuts = [
  { label: "录入食材", icon: "scan-outline", pathname: "/inventory", params: { action: "add" } },
  { label: "采购清单", icon: "basket-outline", pathname: "/shopping-list" },
  { label: "烹饪队列", icon: "timer-outline", pathname: "/cooking-queue" },
  { label: "记一餐", icon: "create-outline", pathname: "/diet-record", params: { action: "add" } },
] as const;

export function KitchenShortcuts({ isAuthenticated, queueCount }: { isAuthenticated: boolean; queueCount: number }) {
  const router = useSafeRouter();
  const colors = useAppThemeColors();
  const { width, fontScale } = useWindowDimensions();
  const twoColumns = (width - 40) / 4 < 60 * fontScale;

  return (
    <View className="flex-row flex-wrap gap-1">
      {shortcuts.map((item, index) => (
        <TouchableOpacity key={item.pathname} accessibilityRole="button" accessibilityLabel={item.label}
          accessibilityHint={isAuthenticated ? undefined : "登录后继续"}
          onPress={() => {
            const params = "params" in item ? item.params : undefined;
            if (isAuthenticated) router.push({ pathname: item.pathname, params });
            else router.push("/login", { returnTo: createAuthReturnTo(item.pathname, params) });
          }}
          className={`grow items-center justify-center gap-1.5 py-1 active:opacity-70 ${twoColumns ? "basis-2/5" : "basis-1/5"}`}
        >
          <View className={`h-12 w-12 items-center justify-center rounded-full ${index < 2 ? "bg-kitchen-sage" : "bg-kitchen-sand"}`}>
            <Ionicons name={item.icon} size={24} color={index < 2 ? colors["brand-strong"] : colors.warm} />
            {item.pathname === "/cooking-queue" && queueCount > 0 && (
              <Text className="absolute -right-1 -top-1 rounded-full bg-brand-fill px-1.5 text-xs text-on-brand">{queueCount}</Text>
            )}
          </View>
          <Text className="text-center text-sm font-bold text-ink">{item.label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}
