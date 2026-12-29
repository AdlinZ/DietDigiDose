import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { ActivityIndicator, ScrollView, Text, TouchableOpacity, View } from "react-native";
import { Screen } from "@/components/Screen";
import FontAwesome6 from "@/components/ThemedFontAwesome6";
import { useAuth, useAuthFetch } from "@/contexts/AuthContext";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { communityApi } from "@/services/api";
import { songti } from "@/utils/typography";

type PublishedPost = { id: number; content: string; category?: string };
type PostsResult = { posts: PublishedPost[] };
type State = { scope: string; posts?: PublishedPost[]; failed?: true };

export default function CreatorCenterScreen() {
  const router = useSafeRouter();
  const authFetch = useAuthFetch();
  const { user, isAuthenticated, isLoading, sessionGeneration } = useAuth();
  const userId = isAuthenticated ? user?.id : undefined;
  const scope = `${sessionGeneration}:${userId}`;
  const [state, setState] = useState<State | null>(null);
  const [refresh, setRefresh] = useState(0);
  const current = state?.scope === scope ? state : null;

  useFocusEffect(useCallback(() => {
    if (!userId) return;
    let active = true;
    setState({ scope });
    void communityApi.userProfile<PostsResult>(authFetch, userId).then(
      result => { if (active) setState({ scope, posts: result.posts }); },
      () => { if (active) setState({ scope, failed: true }); },
    );
    return () => { active = false; };
  }, [authFetch, refresh, scope, userId]));

  return (
    <Screen>
      <View className="flex-row items-center gap-3 border-b border-line bg-canvas px-4 py-2">
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="返回我的"
          onPress={() => router.canGoBack() ? router.back() : router.replace("/profile")}
          className="h-11 w-11 items-center justify-center rounded-full bg-surface">
          <FontAwesome6 name="arrow-left" size={16} colorClassName="accent-ink" />
        </TouchableOpacity>
        <Text style={songti} className="text-2xl font-black text-ink">创作中心</Text>
      </View>
      {isLoading ? <ActivityIndicator className="mt-8" colorClassName="accent-brand" /> : !userId ? (
        <View className="items-center gap-4 px-5 py-12">
          <Text className="text-base font-bold text-ink">登录后管理自己的内容</Text>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="登录创作中心"
            className="rounded-xl bg-brand-soft px-6 py-3"
            onPress={() => router.push("/login", { returnTo: { pathname: "/creator-center" } })}>
            <Text className="font-bold text-brand">去登录</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView className="bg-canvas" contentContainerClassName="mx-auto w-full max-w-[600px] gap-5 px-4 pb-12 pt-4">
          <View className="flex-row gap-3">
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="发布动态"
              onPress={() => router.push("/post-create")}
              className="flex-1 rounded-2xl bg-brand-soft p-4">
              <Text className="text-base font-black text-brand">发布动态</Text>
              <Text className="mt-1 text-xs text-copy-muted">分享这一餐</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="投稿菜谱"
              onPress={() => router.push("/recipe-submit")}
              className="flex-1 rounded-2xl bg-warm-soft p-4">
              <Text className="text-base font-black text-ink">投稿菜谱</Text>
              <Text className="mt-1 text-xs text-copy-muted">让食友照着做</Text>
            </TouchableOpacity>
          </View>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="管理菜谱投稿"
            className="rounded-2xl border border-line bg-surface p-4"
            onPress={() => router.push("/recipe-submit", { tab: "mine" })}>
            <Text className="text-base font-black text-ink">我的菜谱投稿</Text>
            <Text className="mt-1 text-xs text-copy-muted">查看审核状态，修改或撤回可操作的投稿</Text>
          </TouchableOpacity>
          <View className="rounded-2xl border border-line bg-surface p-4">
            <Text className="mb-2 text-base font-black text-ink">最近发布的动态</Text>
            {current?.failed ? (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="重试加载动态"
                className="min-h-11 justify-center" onPress={() => setRefresh(value => value + 1)}>
                <Text className="text-sm text-critical">加载失败 · 点击重试</Text>
              </TouchableOpacity>
            ) : !current?.posts ? (
              <ActivityIndicator className="py-4" colorClassName="accent-brand" />
            ) : !current.posts.length ? (
              <Text className="py-2 text-sm text-copy-muted">还没有发布动态。</Text>
            ) : current.posts.map(post => (
              <TouchableOpacity key={post.id} accessibilityRole="button"
                className="min-h-11 justify-center border-b border-line py-3"
                onPress={() => router.push("/post-detail", { id: post.id })}>
                <Text numberOfLines={2} className="text-sm font-bold text-ink">{post.content.trim() || "图片动态"}</Text>
                {!!post.category && <Text className="mt-1 text-xs text-copy-muted">{post.category}</Text>}
              </TouchableOpacity>
            ))}
          </View>
        </ScrollView>
      )}
    </Screen>
  );
}
