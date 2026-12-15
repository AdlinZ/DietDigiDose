import { Text, TouchableOpacity, View } from "react-native";
import FontAwesome6 from "@/components/ThemedFontAwesome6";
import { Screen } from "@/components/Screen";
import { useAuth } from "@/contexts/AuthContext";
import { useSafeRouter, useSafeSearchParams } from "@/hooks/useSafeRouter";
import { ShiyuWelcome } from "./ShiyuWelcome";
import Assistant from "@/screens/ai-assistant";

// Kitchen questions are editable drafts. Only /ai-assistant handles automatic prompts.
export default function ShiyuScreen() {
  const { kitchenQuestion } = useSafeSearchParams<{ kitchenQuestion?: string }>();
  const { isAuthenticated, isLoading } = useAuth();
  const router = useSafeRouter();
  if (isLoading) return null;
  if (!isAuthenticated) {
    return (
      <Screen>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="返回"
          onPress={() => router.canGoBack() ? router.back() : router.replace("/")}
          className="ml-4 h-11 w-11 justify-center">
          <FontAwesome6 name="chevron-left" size={17} colorClassName="accent-ink" />
        </TouchableOpacity>
        <View className="flex-1 items-center justify-center gap-4 px-6">
          <View><ShiyuWelcome /></View>
          <Text className="text-center text-copy-muted">登录后，让食语帮你搭配下一餐。</Text>
          <TouchableOpacity accessibilityRole="button" onPress={() => router.replace("/login", { returnTo: { pathname: "/shiyu" } })}
            className="min-h-12 justify-center rounded-full bg-brand-fill px-6">
            <Text className="font-bold text-on-brand">登录后继续</Text>
          </TouchableOpacity>
        </View>
      </Screen>
    );
  }
  return <Assistant draft={typeof kitchenQuestion === "string" ? kitchenQuestion : ""} />;
}
