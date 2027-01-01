import { useCallback, useState } from "react";
import { ActivityIndicator, Image, ScrollView, Text, TouchableOpacity, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Screen } from "@/components/Screen";
import FontAwesome6 from "@/components/ThemedFontAwesome6";
import { useAuth, useAuthFetch } from "@/contexts/AuthContext";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { getAvatarSource } from "@/utils/defaultAvatar";
import { songti } from "@/utils/typography";
import { communityApi, recipesApi } from "@/services/api";

type PublicSummary = { posts_count: number; following_count: number; level?: { level: number; title: string; xp: number; nextXp: number | null } };

export default function ProfileScreen() {
  const { user, sessionGeneration } = useAuth();
  return <ProfileContent key={`${user?.id ?? "guest"}:${sessionGeneration}`} />;
}

function ProfileContent() {
  const router = useSafeRouter();
  const { bottom } = useSafeAreaInsets();
  const { user, isAuthenticated, isLoading } = useAuth();
  const authFetch = useAuthFetch();
  const [summary, setSummary] = useState<PublicSummary | null>(null);
  const [favorites, setFavorites] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const userId = user?.id;

  useFocusEffect(useCallback(() => {
    if (!isAuthenticated || !userId) return;
    let active = true;
    setFailed(false);
    void Promise.allSettled([
      communityApi.userProfile<PublicSummary>(authFetch, userId),
      recipesApi.favoriteCount(authFetch),
    ]).then(([profile, favorite]) => {
      if (!active) return;
      setSummary(profile.status === "fulfilled" ? profile.value : null);
      setFavorites(favorite.status === "fulfilled" ? Number(favorite.value?.count || 0) : null);
      setFailed(profile.status === "rejected" || favorite.status === "rejected");
    });
    return () => { active = false; };
  }, [authFetch, isAuthenticated, userId, refresh]));

  if (isLoading) return <Screen><ActivityIndicator className="mt-12" colorClassName="accent-brand" /></Screen>;
  if (!isAuthenticated || !user) return (
    <Screen>
      <View className="flex-1 items-center justify-center px-8">
        <View className="mb-5 h-20 w-20 items-center justify-center rounded-full bg-brand-soft">
          <FontAwesome6 name="user" size={32} colorClassName="accent-brand" />
        </View>
        <Text style={songti} className="mb-2 text-2xl font-black text-ink">我的食光</Text>
        <Text className="mb-7 text-center text-sm leading-6 text-copy-muted">登录后管理个人资料、收藏和创作内容。</Text>
        <TouchableOpacity accessibilityRole="button" onPress={() => router.push("/login")} className="w-full items-center rounded-2xl bg-brand-fill px-8 py-4">
          <Text className="font-bold text-on-brand">登录 / 注册</Text>
        </TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="关于食光烙记" onPress={() => router.push("/about")} className="mt-3 min-h-12 items-center justify-center px-6">
          <Text className="text-sm font-bold text-brand">关于食光烙记</Text>
        </TouchableOpacity>
      </View>
    </Screen>
  );

  const openHome = () => router.push("/user-profile", { userId: user.id });
  const stats = [
    { label: "动态", value: summary?.posts_count, action: openHome },
    { label: "关注", value: summary?.following_count, action: () => router.push("/following") },
    { label: "收藏菜谱", value: favorites, action: () => router.push("/favorites") },
  ];
  const creatorActions = [
    { label: "发布动态", icon: "pen-to-square" as const, action: () => router.push("/post-create") },
    { label: "投稿菜谱", icon: "book-medical" as const, action: () => router.push("/recipe-submit") },
    { label: "管理投稿", icon: "clipboard-list" as const, action: () => router.push("/recipe-submit", { tab: "mine" }) },
  ];
  const management = [
    { label: "健康档案与偏好", detail: "饮食限制、目标、做饭习惯", icon: "shield-halved" as const, action: () => router.push("/profile-settings") },
    { label: "健康数据", detail: "体重、体脂与健康记录", icon: "heart-pulse" as const, action: () => router.push("/health-data") },
    { label: "家庭共餐", detail: "共餐忌口与共享授权", icon: "users" as const, action: () => router.push("/household-dining") },
  ];

  return (
    <Screen safeAreaEdges={["top", "left", "right"]}>
      <ScrollView showsVerticalScrollIndicator={false} className="bg-canvas" contentContainerStyle={{ paddingBottom: bottom + 106 }}>
        <View className="mx-auto w-full max-w-[600px] px-5 pt-3">
          <View className="flex-row items-center gap-3">
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="查看我的个人主页" onPress={openHome} className="min-w-0 flex-1 flex-row items-center gap-3">
              <Image source={getAvatarSource(user.avatar_url, user.id ?? user.username)} className="h-16 w-16 rounded-full" />
              <View className="min-w-0 flex-1 gap-1">
                <Text style={songti} numberOfLines={1} className="text-2xl font-black text-ink">{user.username}</Text>
                {summary?.level && <Text numberOfLines={1} className="text-xs font-bold text-brand">Lv.{summary.level.level} · {summary.level.title}</Text>}
                <Text className="text-xs text-copy-muted">个人主页 ›</Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="编辑个人资料" onPress={() => router.push("/profile-edit")} className="h-11 w-11 items-center justify-center">
              <FontAwesome6 name="pen-to-square" size={17} colorClassName="accent-ink" />
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="打开设置" onPress={() => router.push("/settings")} className="h-11 w-11 items-center justify-center">
              <FontAwesome6 name="gear" size={18} colorClassName="accent-ink" />
            </TouchableOpacity>
          </View>
          {!!user.bio?.trim() && <Text numberOfLines={2} className="mt-3 text-sm leading-5 text-copy-muted">{user.bio}</Text>}
          <View className="mb-4 mt-4 flex-row">
            {stats.map(({ label, value, action }, index) => (
              <TouchableOpacity key={label} accessibilityRole="button" accessibilityLabel={`查看${label}`} accessibilityValue={{ text: value == null ? "未知" : String(value) }} onPress={action}
                className={`min-h-12 flex-1 items-center justify-center gap-1 ${index ? "border-l border-line" : ""}`}>
                <Text className="text-xl font-black text-ink">{value ?? "—"}</Text>
                <Text className="text-xs text-copy-muted">{label}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {failed && <TouchableOpacity accessibilityRole="button" onPress={() => setRefresh(n => n + 1)} className="mb-2 rounded-xl bg-warm-soft px-3 py-2"><Text className="text-xs text-ink">部分资料暂不可用 · 点击重试</Text></TouchableOpacity>}

          <View className="border-t border-line py-4">
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="打开创作中心" onPress={() => router.push("/creator-center")} className="mb-3 min-h-9 flex-row items-center justify-between">
              <Text style={songti} className="text-lg font-black text-ink">创作中心</Text>
              <View className="flex-row items-center gap-1"><Text className="text-xs font-bold text-brand">内容管理</Text><FontAwesome6 name="chevron-right" size={10} colorClassName="accent-brand" /></View>
            </TouchableOpacity>
            <View className="flex-row">
              {creatorActions.map(({ label, icon, action }) => <TouchableOpacity key={label} accessibilityRole="button" accessibilityLabel={label} onPress={action} className="min-h-16 flex-1 items-center justify-center gap-2">
                <View className="h-10 w-10 items-center justify-center rounded-xl bg-brand-soft"><FontAwesome6 name={icon} size={17} colorClassName="accent-brand" /></View>
                <Text className="text-xs font-medium text-ink">{label}</Text>
              </TouchableOpacity>)}
            </View>
          </View>

          <View className="border-t border-line pt-4">
            <Text style={songti} className="mb-1 text-lg font-black text-ink">个人管理</Text>
            {management.map(item => <ProfileRow key={item.label} {...item} />)}
          </View>
          <View className="mt-4 border-t border-line pt-4">
            <Text style={songti} className="mb-1 text-lg font-black text-ink">其他服务</Text>
            <ProfileRow label="帮助与反馈" detail="遇到问题或分享建议" icon="comment-dots" action={() => router.push("/feedback")} />
          </View>
        </View>
      </ScrollView>
    </Screen>
  );
}

function ProfileRow({ label, detail, icon, action }: { label: string; detail: string; icon: React.ComponentProps<typeof FontAwesome6>["name"]; action: () => void }) {
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={`打开${label}`} onPress={action} className="min-h-14 flex-row items-center gap-3 border-b border-line/60 py-3 active:opacity-70">
    <View className="w-8 items-center"><FontAwesome6 name={icon} size={16} colorClassName="accent-brand" /></View>
    <View className="min-w-0 flex-1 gap-1"><Text className="text-sm font-bold text-ink">{label}</Text><Text numberOfLines={1} className="text-xs text-copy-muted">{detail}</Text></View>
    <FontAwesome6 name="chevron-right" size={11} colorClassName="accent-copy-muted" />
  </TouchableOpacity>;
}
