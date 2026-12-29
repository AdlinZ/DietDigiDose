import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { BottomTabBarProps } from "@react-navigation/bottom-tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import Animated, { FadeIn, LinearTransition, ReduceMotion, useAnimatedStyle, withSpring } from "react-native-reanimated";
import { Ionicons, MaterialCommunityIcons } from "@/components/KitchenIcons";
import { useThemePreference } from "@/contexts/ThemeContext";
import { useDockAction } from "@/contexts/DockActionContext";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { useTabKeyboard } from "@/hooks/useTabKeyboard";
import { useAppThemeColors } from "@/hooks/useAppThemeColors";

const tabs = [
  { name: "index", icon: "pot-outline", selected: "pot" },
  { name: "recipes", icon: "book-outline", selected: "book" },
  { name: "community", icon: "compass-outline", selected: "compass" },
  { name: "profile", icon: "person-outline", selected: "person" },
] as const;

const move = LinearTransition.duration(140).reduceMotion(ReduceMotion.System);
const appear = FadeIn.duration(90).reduceMotion(ReduceMotion.System);

function getQuickAction(
  current: string,
  router: ReturnType<typeof useSafeRouter>,
  screenAction: ReturnType<typeof useDockAction>,
) {
  switch (current) {
    case "recipes":
    case "journal":
      return { label: "记录", icon: "create-outline", onPress: () => router.push("/diet-record", { action: "add" }) } as const;
    case "profile":
      return null;
    case "community":
    case "inventory":
      if (screenAction?.route !== current) return null;
      return { ...screenAction, icon: current === "community" ? "create-outline" : "add-circle-outline" } as const;
    default:
      return { label: "食语", icon: "sparkles-outline", onPress: () => router.push("/shiyu") } as const;
  }
}

export function AppTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  const insets = useSafeAreaInsets();
  const router = useSafeRouter();
  const screenAction = useDockAction();
  const keyboardInset = useTabKeyboard();
  const dark = useThemePreference().resolvedTheme === "dark";
  const colors = useAppThemeColors();
  const current = state.routes[state.index].name;
  const kitchen = current === "inventory" || current === "prep";
  const active = tabs.findIndex(tab => tab.name === (kitchen ? "index" : current === "journal" ? "recipes" : current));
  const action = getQuickAction(current, router, screenAction);
  const expanded = Boolean(action) && active >= 0;
  const columns = tabs.length + Number(expanded);
  const indicator = useAnimatedStyle(() => ({
    left: withSpring(`${Math.max(0, active) * 100 / columns}%` as const, {
      duration: 215, dampingRatio: 0.7, reduceMotion: ReduceMotion.System,
    }),
    width: withSpring(`${(expanded ? 2 : 1) * 100 / columns}%` as const, {
      duration: 215, dampingRatio: 0.7, reduceMotion: ReduceMotion.System,
    }),
  }));

  if (keyboardInset !== null) return null;

  return (
    <View pointerEvents="box-none" style={[styles.dock, { bottom: Math.max(insets.bottom + 5, 12) }]}>
      <View style={[styles.glass, { borderColor: dark ? "#ffffff35" : "#ffffffef" }]}>
        <BlurView
          tint={dark ? "systemMaterialDark" : "systemMaterialLight"}
          intensity={65}
          {...(Platform.OS === "android" ? { experimentalBlurMethod: "dimezisBlurView" as const } : {})}
          style={[StyleSheet.absoluteFill, { borderRadius: 23 }]}
          pointerEvents="none"
        />
        <LinearGradient pointerEvents="none" style={StyleSheet.absoluteFill}
          colors={dark ? ["#3041368a", "#151f1860"] : ["#fffef988", "#f9f5ea55"]} />
        <View className="flex-1 flex-row">
          <Animated.View pointerEvents="none" style={[styles.indicator, indicator, {
            backgroundColor: dark ? "#b9f4cb28" : "#668c5c22",
            borderColor: dark ? "#ecffed36" : "#ffffffc9",
          }]} />
          {tabs.map((tab, index) => {
            const route = state.routes.find(item => item.name === tab.name);
            if (!route) return null;
            const focused = index === active;
            const label = descriptors[route.key].options.title;
            return (
              <Animated.View key={route.key} layout={move} className="flex-row"
                style={{ flex: focused && expanded ? 2 : 1 }}>
                <Pressable
                  accessibilityRole="tab"
                  accessibilityLabel={label}
                  accessibilityState={{ selected: focused }}
                  onLongPress={() => navigation.emit({ type: "tabLongPress", target: route.key })}
                  onPress={() => {
                    const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
                    if (!event.defaultPrevented && current !== route.name) navigation.navigate(route.name);
                  }}
                  className="flex-1 items-center justify-center gap-0.5 active:opacity-65"
                >
                  {tab.name === "index"
                    ? <MaterialCommunityIcons name={focused ? tab.selected : tab.icon} size={26} color={focused ? colors.brand : colors.ink} />
                    : <Ionicons name={focused ? tab.selected : tab.icon} size={22} color={focused ? colors.brand : colors.ink} />}
                  <Text maxFontSizeMultiplier={1.35} className={focused ? "text-xs font-bold text-brand" : "text-xs text-ink"}>
                    {label}
                  </Text>
                </Pressable>
                {focused && action && (
                  <Animated.View key={action?.label} entering={appear} className="flex-1">
                    {action && (
                      <Pressable accessibilityRole="button" accessibilityLabel={action.label} onPress={action.onPress}
                        className="flex-1 items-center justify-center gap-0.5 active:opacity-65">
                        <Ionicons name={action.icon} size={22} color={colors["brand-strong"]} />
                        <Text numberOfLines={1} maxFontSizeMultiplier={1.35} className="text-xs font-bold text-brand-strong">
                          {action.label}
                        </Text>
                      </Pressable>
                    )}
                  </Animated.View>
                )}
              </Animated.View>
            );
          })}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    position: "absolute", alignSelf: "center", borderRadius: 24, width: "92%", maxWidth: 520, zIndex: 99,
    ...(Platform.OS === "web"
      ? { boxShadow: "0 4px 20px rgba(51, 42, 24, 0.16), 0 1px 3px rgba(51, 42, 24, 0.1)" }
      : { shadowColor: "#142414", shadowOffset: { width: 0, height: 5 }, shadowRadius: 16, shadowOpacity: 0.17, elevation: 8 }),
  },
  glass: { height: 66, borderRadius: 24, borderWidth: 1, overflow: "hidden", padding: 5 },
  indicator: { position: "absolute", height: "100%", borderRadius: 19, borderWidth: 1 },
});
