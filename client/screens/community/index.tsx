import { resolveMediaUrl } from "@/utils/mediaUrl";
import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Image,
  ActivityIndicator,
  RefreshControl,
  TextInput,
  Alert,
  useWindowDimensions,
} from "react-native";
import { useScreenDockAction } from "@/contexts/DockActionContext";
import { SectionTabs } from "@/components/SectionTabs";
import { Screen } from "@/components/Screen";
import { useFocusEffect } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth, useAuthFetch } from "@/contexts/AuthContext";
import { useSafeRouter, useSafeSearchParams } from "@/hooks/useSafeRouter";
import FontAwesome6 from "@/components/ThemedFontAwesome6";
import { getAvatarSource } from "@/utils/defaultAvatar";
import { communityApi } from "@/services/api";
import type { ActivityStatus, Post } from "./types";
import { formatActivityDate, getActivityStatus, parseCommunityDate } from "./activity";
import { buildRefreshedFeed } from "./feed";
import { useAppThemeColors } from "@/hooks/useAppThemeColors";
import { DiscoveryCard } from "./DiscoveryCard";

const PAGE_SIZE = 12;

const MEAL_SHARE_CHANNEL = "晒饭";
const sections = ["关注", "推荐", MEAL_SHARE_CHANNEL, "菜谱"].map(title => ({ key: title, title }));
const extraSections = ["榜单", "活动", "问答"];

export default function CommunityScreen() {
  const router = useSafeRouter();
  const { tab: returnTab } = useSafeSearchParams<{ tab?: string }>();
  const { isAuthenticated } = useAuth();
  const authFetch = useAuthFetch();
  const colors = useAppThemeColors();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const requestInFlight = useRef(false);
  const [refreshing, setRefreshing] = useState(false);

  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [mainTab, setMainTab] = useState(returnTab === "following" ? "关注" : "推荐");
  const [searchScope, setSearchScope] = useState<string | null>(null);
  const activeTab = searchScope ?? mainTab;
  useEffect(() => {
    if (returnTab === "following" && isAuthenticated) setMainTab("关注");
  }, [returnTab, isAuthenticated]);
  const guestFollowing = activeTab === "关注" && !isAuthenticated;
  const extraActive = extraSections.includes(activeTab);
  const category = extraActive ? activeTab : activeTab === MEAL_SHARE_CHANNEL ? "寻味" : "";
  const composerCategory = extraActive ? activeTab : "寻味";
  const scroll = useRef<ScrollView>(null);
  const [searchFocused, setSearchFocused] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [activityFilter, setActivityFilter] = useState<"进行中" | "即将开始" | "往期活动">("进行中");
  const [questionFilter, setQuestionFilter] = useState<"热门问题" | "待回答" | "已解决">("热门问题");
  const [hasMore, setHasMore] = useState(false);
  const refreshSequence = useRef(0);
  const fetchRequestSequence = useRef(0);
  const nextCursorRef = useRef<string | null>(null);

  const openPostComposer = useCallback((category?: string) => {
    const params = category ? { category } : {};
    if (isAuthenticated) {
      router.push("/post-create", params);
      return;
    }
    Alert.alert("登录后发布", "登录后即可把你的美食分享给社区食友。", [
      { text: "取消", style: "cancel" },
      {
        text: "去登录",
        onPress: () => router.push("/login", {
          returnTo: { pathname: "/post-create", params },
        }),
      },
    ]);
  }, [isAuthenticated, router]);

  useScreenDockAction({ route: "community", label: "发布", onPress: () => openPostComposer(composerCategory) });

  const fetchPosts = useCallback(async (forceRefresh = false, append = false) => {
    if (append && (requestInFlight.current || !nextCursorRef.current)) return;
    requestInFlight.current = true;
    const requestSequence = ++fetchRequestSequence.current;
    if (forceRefresh) setRefreshing(true);
    try {
      setLoading(true);
      setFetchError(null);
      if (append && !nextCursorRef.current) return;
      const cursorQuery = append && nextCursorRef.current ? `&cursor=${encodeURIComponent(nextCursorRef.current)}` : "";
      const query = `?category=${encodeURIComponent(category)}&sort=recommended&pageSize=${PAGE_SIZE}${cursorQuery}`;
      if (forceRefresh) {
        refreshSequence.current += 1;
        const cacheBuster = Date.now();
        const [recommended, latest] = await Promise.all([
          communityApi.postPage<Post>(`${query}&_=${cacheBuster}`, authFetch),
          communityApi.postPage<Post>(`?category=${encodeURIComponent(category)}&sort=latest&pageSize=${PAGE_SIZE}&_=${cacheBuster}`, authFetch),
        ]);
        if (requestSequence !== fetchRequestSequence.current) return;
        const refreshed = buildRefreshedFeed(recommended.items, latest.items, refreshSequence.current);
        setPosts(refreshed);
        nextCursorRef.current = recommended.nextCursor;
        setHasMore(Boolean(recommended.nextCursor));
      } else {
        const data = await communityApi.postPage<Post>(query, authFetch);
        if (requestSequence !== fetchRequestSequence.current) return;
        const nextPosts = Array.isArray(data.items) ? data.items : [];
        setPosts((current) => append ? [...current, ...nextPosts.filter((item) => !current.some((post) => post.id === item.id))] : nextPosts);
        nextCursorRef.current = data.nextCursor;
        setHasMore(Boolean(data.nextCursor));
      }
    } catch (e) {
      if (requestSequence !== fetchRequestSequence.current) return;
      if (!append) {
        setPosts([]);
        nextCursorRef.current = null;
      }
      setFetchError(e instanceof Error ? e.message : "社区内容加载失败");
    } finally {
      if (requestSequence === fetchRequestSequence.current) {
        requestInFlight.current = false;
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [activeTab, category, authFetch]);

  useFocusEffect(
    useCallback(() => {
      fetchPosts();
    }, [fetchPosts])
  );

  const handleLike = async (id: number) => {
    if (!isAuthenticated) {
      Alert.alert("登录后点赞", "登录后即可点赞支持这篇分享。", [
        { text: "取消", style: "cancel" },
        {
          text: "去登录",
          onPress: () => router.push("/login", {
            returnTo: { pathname: "/post-detail", params: { id, pendingAction: "like" } },
          }),
        },
      ]);
      return;
    }
    setPosts((prev) =>
      prev.map((p) =>
        p.id === id
          ? {
              ...p,
              is_liked: !p.is_liked,
              likes_count: p.is_liked ? p.likes_count - 1 : p.likes_count + 1,
            }
          : p
      )
    );

    try {
      const data = await communityApi.toggleLike(authFetch, id);
      setPosts((prev) => prev.map((item) => item.id === id ? { ...item, likes_count: data.likes_count, is_liked: data.is_liked } : item));
    } catch (e) {
      fetchPosts();
    }
  };

  const handleJoinEvent = async (post: Post) => {
    if (!isAuthenticated) {
      Alert.alert("登录后参加", "登录后即可参加社区活动。", [
        { text: "取消", style: "cancel" },
        {
          text: "去登录",
          onPress: () => router.push("/login", {
            returnTo: { pathname: "/post-detail", params: { id: post.id, pendingAction: "join" } },
          }),
        },
      ]);
      return;
    }
    if (getActivityStatus(post) === "ended") return;

    const previousJoined = Boolean(post.is_joined);
    const previousCount = post.participant_count || 0;
    setPosts((current) => current.map((item) => item.id === post.id ? {
      ...item,
      is_joined: !previousJoined,
      participant_count: Math.max(0, previousCount + (previousJoined ? -1 : 1)),
    } : item));

    try {
      const data = await communityApi.toggleJoin(authFetch, post.id);
      setPosts((current) => current.map((item) => item.id === post.id ? {
        ...item,
        is_joined: Boolean(data.is_joined),
        participant_count: Number(data.participant_count) || 0,
      } : item));
    } catch (error) {
      setPosts((current) => current.map((item) => item.id === post.id ? {
        ...item,
        is_joined: previousJoined,
        participant_count: previousCount,
      } : item));
      Alert.alert("操作失败", error instanceof Error ? error.message : "请稍后重试");
    }
  };

  // 格式化赞数 (如 1000+、10000+、5000+)
  const formatLikes = (count: number) => {
    if (count >= 10000) return "10000+";
    if (count >= 5000) return "5000+";
    if (count >= 1000) return "1000+";
    return count.toString();
  };

  // 过滤数据 (分类 Tab + 搜索关键词)
  const filteredPosts = useMemo(() => {
    return posts.filter((p) => {
      const pCat = p.category || "寻味";
      const matchCategory = extraActive ? pCat === activeTab
        : activeTab === "关注" ? p.author_is_followed === true
        : activeTab === "菜谱" ? Boolean(p.linked_recipe)
        : activeTab === MEAL_SHARE_CHANNEL ? pCat === "寻味" && !p.linked_recipe
        : true;
      const matchSearch = !searchQuery || p.content.includes(searchQuery) || p.username?.includes(searchQuery);
      return matchCategory && matchSearch;
    });
  }, [posts, activeTab, extraActive, searchQuery]);

  const rankedPosts = useMemo(() => {
    if (activeTab !== "榜单") return [];
    return [...filteredPosts].sort((left, right) => {
      const leftHeat =
        (left.likes_count || 0) +
        (left.comment_count || 0) * 3 +
        (left.views_count || 0) * 0.1;
      const rightHeat =
        (right.likes_count || 0) +
        (right.comment_count || 0) * 3 +
        (right.views_count || 0) * 0.1;
      return rightHeat - leftHeat || right.id - left.id;
    });
  }, [activeTab, filteredPosts]);

  const activityPosts = useMemo(() => {
    if (activeTab !== "活动") return [];
    const statusForFilter: Record<typeof activityFilter, ActivityStatus> = {
      "进行中": "ongoing",
      "即将开始": "upcoming",
      "往期活动": "ended",
    };
    return filteredPosts
      .filter((post) => getActivityStatus(post) === statusForFilter[activityFilter])
      .sort((left, right) => {
        const leftDate = parseCommunityDate(left.event_start_at)?.getTime() || 0;
        const rightDate = parseCommunityDate(right.event_start_at)?.getTime() || 0;
        return activityFilter === "往期活动" ? rightDate - leftDate : leftDate - rightDate;
      });
  }, [activeTab, activityFilter, filteredPosts]);

  const questionPosts = useMemo(() => {
    if (activeTab !== "问答") return [];
    return filteredPosts
      .filter((post) => {
        if (questionFilter === "待回答") return (post.comment_count || 0) === 0;
        if (questionFilter === "已解决") return post.question_status === "resolved";
        return true;
      })
      .sort((left, right) => {
        if (questionFilter === "热门问题") {
          const leftHeat = (left.comment_count || 0) * 5 + (left.views_count || 0) + (left.likes_count || 0) * 2;
          const rightHeat = (right.comment_count || 0) * 5 + (right.views_count || 0) + (right.likes_count || 0) * 2;
          return rightHeat - leftHeat;
        }
        return right.id - left.id;
      });
  }, [activeTab, filteredPosts, questionFilter]);

  const formatHeat = (post: Post) => {
    const heat = Math.round(
      (post.likes_count || 0) +
      (post.comment_count || 0) * 3 +
      (post.views_count || 0) * 0.1
    );
    if (heat >= 10000) return `${(heat / 10000).toFixed(1)}万`;
    if (heat >= 1000) return `${(heat / 1000).toFixed(1)}k`;
    return String(heat);
  };

  const showingRecommendations = searchScope === null && !fetchError && posts.length > 0
    && (guestFollowing || ((activeTab === "关注" || activeTab === "菜谱") && filteredPosts.length === 0));
  const displayedPosts = showingRecommendations ? posts : filteredPosts;
  const columns = useMemo(() => {
    const result: [Post[], Post[]] = [[], []];
    displayedPosts.forEach((post, index) => result[index % 2].push(post));
    return result;
  }, [displayedPosts]);

  const renderRanking = (post: Post, index: number) => {
    const rank = index + 1;
    const photo = post.image_url || post.image_urls?.[0];
    const recipe = post.linked_recipe;
    return (
      <View key={post.id} className="border-b border-line py-3">
        <View className="flex-row items-center">
          <Text className={rank <= 3 ? "mr-3 text-lg font-bold text-warm" : "mr-3 text-lg text-copy-muted"}>{rank}</Text>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={`查看${post.username}的主页`}
            onPress={() => router.push("/user-profile", { userId: post.user_id })}
            className="min-h-11 shrink flex-row items-center gap-2">
            <Image source={getAvatarSource(post.avatar_url, post.user_id ?? post.username)}
              className="h-8 w-8 rounded-full" />
            <Text numberOfLines={1} className="shrink text-sm font-bold text-ink">{post.username}</Text>
          </TouchableOpacity>
          <Text className="ml-3 text-xs text-copy-muted">热度 {formatHeat(post)}</Text>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={post.is_liked ? "取消点赞" : "点赞"}
            accessibilityState={{ selected: !!post.is_liked }} onPress={() => handleLike(post.id)}
            className="ml-auto min-h-11 min-w-11 flex-row items-center justify-end gap-1.5">
            <FontAwesome6 name="heart" size={15} solid={!!post.is_liked}
              colorClassName={post.is_liked ? "accent-critical" : "accent-copy-muted"} />
            <Text className={post.is_liked ? "text-xs text-critical" : "text-xs text-copy-muted"}>{formatLikes(post.likes_count)}</Text>
          </TouchableOpacity>
        </View>
        <TouchableOpacity accessibilityRole="button" activeOpacity={0.8}
          onPress={() => router.push("/post-detail", { id: post.id, postData: post })}
          className="flex-row items-start gap-4 pb-2 pt-1">
          {!!post.content && <Text className="flex-1 text-base leading-6 text-ink" numberOfLines={4}>{post.content}</Text>}
          {!!photo && <Image source={{ uri: resolveMediaUrl(photo) }} resizeMode="cover"
            accessibilityLabel="动态配图" className="h-20 w-24 rounded-xl" />}
        </TouchableOpacity>
        {recipe && (
          <TouchableOpacity accessibilityRole="link" accessibilityLabel={`查看关联菜谱 ${recipe.title}`}
            className="min-h-11 flex-row items-center gap-2" onPress={() => router.push("/recipe-detail", { id: recipe.id })}>
            <FontAwesome6 name="book-open" size={13} colorClassName="accent-brand" />
            <Text numberOfLines={1} className="flex-1 text-sm font-bold text-brand">{recipe.title} →</Text>
          </TouchableOpacity>
        )}
        {!!post.recommendation_reason && <Text className="text-xs text-copy-muted">{post.recommendation_reason}</Text>}
      </View>
    );
  };

  const renderActivity = (post: Post) => {
    const status = getActivityStatus(post);
    const startTime = parseCommunityDate(post.event_start_at)?.getTime();
    const endTime = parseCommunityDate(post.event_end_at)?.getTime();
    const progress = status === "ongoing" && startTime && endTime && endTime > startTime
      ? Math.min(100, Math.max(4, ((Date.now() - startTime) / (endTime - startTime)) * 100))
      : 0;

    const dates = [post.event_start_at, post.event_end_at]
      .filter(Boolean).map(value => formatActivityDate(value)).join(" — ");

    return (
      <View key={post.id} className="border-b border-line py-4">
        <TouchableOpacity accessibilityRole="button" activeOpacity={0.8}
          onPress={() => router.push("/post-detail", { id: post.id, postData: post })}
          className="flex-row items-center gap-3">
          <View className="flex-1 gap-2">
            <Text className="text-base font-bold leading-6 text-ink" numberOfLines={3}>{post.content}</Text>
            <Text className="text-xs text-copy-muted">
              {dates || "长期开放"}
            </Text>
          </View>
          {!!post.image_url && (
            <Image source={{ uri: resolveMediaUrl(post.image_url) }} className="h-16 w-20 rounded-xl" resizeMode="cover" />
          )}
        </TouchableOpacity>
        <View className="mt-2 flex-row items-center gap-4">
          <Text className="text-xs text-copy-muted">{post.participant_count || 0} 人参加</Text>
          <View className="flex-1">
            {status === "ongoing" && progress > 0 && (
              <View className="h-1 overflow-hidden rounded-full bg-line">
                <View className="h-full rounded-full bg-brand-fill" style={{ width: `${progress}%` }} />
              </View>
            )}
          </View>
          <TouchableOpacity accessibilityRole="button" disabled={status === "ended"}
            className="min-h-11 min-w-11 items-end justify-center" onPress={() => void handleJoinEvent(post)}>
            <Text className={status === "ended" ? "text-sm text-copy-muted" : "text-sm font-bold text-brand"}>
              {status === "ended" ? "已结束" : post.is_joined ? "已参加" : "参加活动"}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  const renderQuestion = (post: Post) => {
    const isResolved = post.question_status === "resolved";
    const answerCount = post.comment_count || 0;
    return (
      <TouchableOpacity
        key={post.id}
        onPress={() => router.push("/post-detail", { id: post.id, postData: post })}
        activeOpacity={0.88}
        className="flex-row gap-3 border-b border-line py-3.5"
      >
        <View className="w-11 items-center">
          <Text className={`text-lg font-black ${isResolved ? "text-brand" : answerCount > 0 ? "text-warm" : "text-copy-muted"}`}>{answerCount}</Text>
          <Text className={`text-xs font-bold ${isResolved ? "text-brand" : "text-copy-muted"}`}>个回答</Text>
        </View>
        <View className="min-w-0 flex-1">
          <View className="flex-row items-start gap-2">
            <Text className="flex-1 text-base font-bold leading-6 text-ink" numberOfLines={3}>{post.content}</Text>
            {post.image_url ? <Image source={{ uri: resolveMediaUrl(post.image_url) }} className="h-14 w-14 rounded-lg" resizeMode="cover" /> : null}
          </View>
          <View className="mt-2.5 flex-row flex-wrap items-center justify-between gap-y-2">
            <View className="min-w-[100px] flex-1 flex-row items-center gap-1.5 pr-2">
              <Text className="max-w-[55%] text-xs font-medium text-copy-muted" numberOfLines={1}>{post.username}</Text>
              {post.author_is_expert ? (
                <View className="rounded bg-brand-soft px-1.5 py-0.5">
                  <Text className="text-xs font-black text-brand">专业用户</Text>
                </View>
              ) : null}
            </View>
            <View className="flex-row items-center gap-2">
              <Text className="text-xs text-copy-muted">{post.views_count || 0} 浏览</Text>
              <View className={`rounded-full px-2 py-1 ${isResolved ? "bg-brand-soft" : "bg-warm-soft"}`}>
                <Text className={`text-xs font-black ${isResolved ? "text-brand" : "text-warm"}`}>
                  {isResolved ? "已解决" : answerCount > 0 ? "讨论中" : "待解答"}
                </Text>
              </View>
            </View>
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  const selectChannel = (tab: string) => {
    setMainTab(tab);
    setSearchScope(null);
    setSearchQuery("");
    scroll.current?.scrollTo({ y: 0, animated: false });
  };

  return (
    <Screen safeAreaEdges={["top", "left", "right"]}>
      {searchScope !== null ? (
        <View className={`flex-row items-center gap-3 border-b bg-canvas pl-5 pr-3 pt-2 ${searchFocused ? "border-brand" : "border-line"}`}>
          <FontAwesome6 name="magnifying-glass" size={16} colorClassName="accent-brand" />
          <TextInput autoFocus value={searchQuery} accessibilityLabel="搜索社区内容"
            onFocus={() => setSearchFocused(true)}
            onBlur={() => setSearchFocused(false)}
            onChangeText={query => {
              setSearchQuery(query);
              scroll.current?.scrollTo({ y: 0, animated: false });
            }}
            placeholder={`在${activeTab}中搜索内容或食友`}
            placeholderTextColorClassName="accent-copy-muted" returnKeyType="search"
            className="min-h-11 min-w-0 flex-1 py-0 text-base text-ink outline-none" />
          {!!searchQuery && (
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="清空搜索"
              hitSlop={10} onPress={() => setSearchQuery("")}>
              <FontAwesome6 name="circle-xmark" size={16} colorClassName="accent-copy-muted" />
            </TouchableOpacity>
          )}
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="取消搜索"
            className="h-11 min-w-11 items-center justify-center"
            onPress={() => selectChannel(mainTab)}>
            <Text className="text-sm font-bold text-brand">取消</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <SectionTabs sections={sections} active={activeTab} onSelect={selectChannel}
          leading={
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="打开社区搜索"
              onPress={() => setSearchScope(mainTab)} className="h-11 w-11 items-center justify-center pb-1">
              <FontAwesome6 name="magnifying-glass" size={17} colorClassName="accent-ink" />
            </TouchableOpacity>
          }
        />
      )}
      {searchScope !== null && (
        <SectionTabs sections={[mainTab, ...extraSections].map(title => ({ key: title, title }))}
          active={searchScope} onSelect={tab => {
            setSearchScope(tab);
            scroll.current?.scrollTo({ y: 0, animated: false });
          }} />
      )}
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void fetchPosts(true)}
            tintColor={colors.brand}
            colors={[colors.brand]}
          />
        }
        contentContainerStyle={{ paddingBottom: insets.bottom + 140 }}
        scrollEventThrottle={100}
        onScroll={({ nativeEvent: { layoutMeasurement, contentOffset, contentSize } }) => {
          if ((!guestFollowing || showingRecommendations) && hasMore && !loading && !fetchError && contentOffset.y + layoutMeasurement.height >= contentSize.height - 280) {
            void fetchPosts(false, true);
          }
        }}
        className="bg-canvas"
      >
        {fetchError ? (
          <TouchableOpacity onPress={() => void fetchPosts()} className="mx-5 my-2 rounded-2xl border border-critical/40 bg-danger-soft p-3">
            <Text className="text-xs font-bold text-critical">{fetchError} · 点击重试</Text>
          </TouchableOpacity>
        ) : null}

        {guestFollowing && (
          <View className={showingRecommendations
            ? "mx-4 mt-2 flex-row items-center justify-between gap-2 px-1"
            : "mx-4 mt-1 items-center px-5 py-12"}>
            <Text className={showingRecommendations ? "flex-1 text-sm text-ink" : "text-sm font-black text-ink"}>
              登录后查看已关注食友的动态
            </Text>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="登录后查看关注动态"
              onPress={() => router.push("/login", { returnTo: { pathname: "/community", params: { tab: "following" } } })}
              className="min-h-11 justify-center rounded-xl bg-brand-soft px-4">
              <Text className="text-sm font-bold text-brand">去登录</Text>
            </TouchableOpacity>
            {!showingRecommendations && (
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="先看推荐内容"
                onPress={() => selectChannel("推荐")} className="mt-1 px-5 py-3">
                <Text className="text-sm text-copy-muted">先看推荐</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
        {showingRecommendations && (
          <View className="mx-auto w-full max-w-[720px] px-4 pb-1 pt-3">
            <Text accessibilityRole="header" className="text-sm font-bold text-ink">社区推荐</Text>
            {!guestFollowing && (
              <Text className="mt-1 text-xs text-copy-muted">
                {activeTab === "关注" ? "暂时没有已关注食友的动态" : "暂时没有关联菜谱的帖子"}
              </Text>
            )}
          </View>
        )}
        {loading && posts.length === 0 ? (
          <View className="py-20 items-center">
            <ActivityIndicator size="large" colorClassName="accent-brand" />
          </View>
        ) : displayedPosts.length === 0 || (guestFollowing && !showingRecommendations) ? (
          guestFollowing ? null : <View className="mx-4 mt-1 items-center px-5 py-12">
            <View className="h-12 w-12 items-center justify-center rounded-2xl bg-background-secondary">
              <FontAwesome6
                name={activeTab === "榜单" ? "ranking-star" : "note-sticky"}
                size={20}
                colorClassName="accent-brand"
              />
            </View>
            <Text className="mt-3 text-sm font-black text-ink">{activeTab === "关注" && !searchQuery ? "暂时没有已关注食友的动态" : "暂时没有相关内容"}</Text>
            <Text className="mt-1 text-xs text-copy-muted">{activeTab === "关注" && !searchQuery ? "去推荐看看，找到想关注的食友" : "换个关键词，或者发布第一条动态"}</Text>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="重新加载社区内容"
              onPress={() => void fetchPosts(true)} className="mt-4 rounded-xl bg-brand-soft px-5 py-3">
              <Text className="text-sm font-bold text-brand">重新加载</Text>
            </TouchableOpacity>
          </View>
        ) : activeTab === "榜单" ? (
          <View className="mx-auto w-full max-w-[600px] px-5 pb-2 pt-1">
            <Text className="py-3 text-xs text-copy-muted">根据点赞、讨论和浏览热度综合排名</Text>
            <View className="gap-3">
              {rankedPosts.map(renderRanking)}
            </View>
          </View>
        ) : activeTab === "活动" ? (
          <View className="mx-auto w-full max-w-[600px] px-5 pb-2 pt-1">
            <View className="mt-3 flex-row gap-3">
              {(["进行中", "即将开始", "往期活动"] as const).map((filter) => (
                <TouchableOpacity key={filter} accessibilityRole="button"
                  accessibilityState={{ selected: activityFilter === filter }}
                  onPress={() => setActivityFilter(filter)} className="min-h-11 justify-center pr-3">
                  <Text className={activityFilter === filter ? "text-sm font-bold text-brand" : "text-sm text-copy-muted"}>{filter}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {activityPosts.length ? (
              <View className="gap-3">{activityPosts.map(renderActivity)}</View>
            ) : (
              <View className="items-center py-10">
                <FontAwesome6 name="calendar-day" size={22} colorClassName="accent-copy-muted" />
                <Text className="mt-3 text-xs font-bold text-copy-muted">当前没有{activityFilter}的项目</Text>
              </View>
            )}
          </View>
        ) : activeTab === "问答" ? (
          <View className="mx-auto w-full max-w-[600px] px-5 pb-2 pt-1">
            <View className="mt-3 flex-row gap-3">
              {(["热门问题", "待回答", "已解决"] as const).map((filter) => (
                <TouchableOpacity key={filter} accessibilityRole="button"
                  accessibilityState={{ selected: questionFilter === filter }}
                  onPress={() => setQuestionFilter(filter)} className="min-h-11 justify-center pr-3">
                  <Text className={questionFilter === filter ? "text-sm font-bold text-brand" : "text-sm text-copy-muted"}>{filter}</Text>
                </TouchableOpacity>
              ))}
            </View>
            {questionPosts.length ? (
              <View className="gap-3">{questionPosts.map(renderQuestion)}</View>
            ) : (
              <View className="items-center py-10">
                <FontAwesome6 name="comment-dots" size={22} colorClassName="accent-copy-muted" />
                <Text className="mt-3 text-xs font-bold text-copy-muted">这里暂时没有{questionFilter}</Text>
              </View>
            )}
          </View>
        ) : (
          <View className="mx-auto w-full max-w-[720px] flex-row gap-2 px-2 pt-2">
            {columns.map((items, index) => (
              <View key={index} className="min-w-0 flex-1">
                {items.map(post => (
                  <DiscoveryCard
                    key={post.id}
                    post={post}
                    compact={width < 360}
                    likes={formatLikes(post.likes_count)}
                    onLike={handleLike}
                  />
                ))}
              </View>
            ))}
          </View>
        )}

        {(!guestFollowing || showingRecommendations) && loading && posts.length > 0 && !refreshing ? <ActivityIndicator className="py-4" color={colors.brand} /> : null}
        {(!guestFollowing || showingRecommendations) && hasMore && !loading && !fetchError ? (
          <View className="items-center px-4 py-4">
            <TouchableOpacity onPress={() => void fetchPosts(false, true)} className="rounded-full border border-brand bg-surface px-5 py-2.5 active:opacity-80">
              <Text className="text-xs font-bold text-brand">加载更多内容</Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </ScrollView>
    </Screen>
  );
}
