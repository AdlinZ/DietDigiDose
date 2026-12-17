import { useEffect, useRef, useState } from "react";
import { randomUUID } from "expo-crypto";
import { Image, ScrollView, Text, TouchableOpacity, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { songti } from "@/utils/typography";
import { RecipeCover } from "@/components/RecipeCover";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { useAuthFetch } from "@/contexts/AuthContext";
import { recommendationsApi, type CookingQueueItem, type RecipeRecommendationItem, type RecipeRecommendationPage } from "@/services/api";
import { resolveMediaUrl } from "@/utils/mediaUrl";
import type { DirectCookingResume } from "@/utils/cookingProgress";
import { getRecommendationPeriod } from "./recommendations";
import type { Recipe } from "./types";

type Suggestion = RecipeRecommendationItem<Recipe>;
type Props = {
  recipes: Recipe[];
  recommendations?: RecipeRecommendationPage<Recipe>;
  queue: CookingQueueItem[];
  directResume?: DirectCookingResume | null;
  servings?: number | null;
  loading: boolean;
  failed: boolean;
  retry: () => void;
};

function ingredientStatus(item?: Suggestion) {
  const features = item?.features;
  if (!features) return { label: "查看食材和步骤", ready: false };
  const missing = features.missingIngredients?.length;
  if (missing) return { label: `还缺 ${missing} 样食材`, ready: false };
  const ready = features.inventoryCoverage === 100 && missing === 0 &&
    features.matchedIngredients?.length > 0 && !features.uncertainIngredients?.length &&
    item.hardConstraints?.unmet?.length === 0 && !item.degraded?.includes("inventory_quantity_unknown");
  return { label: ready ? "食材齐全" : "用量待核对", ready };
}

function mealLabel() {
  const period = getRecommendationPeriod(new Date().getHours());
  return period === "晚间" ? "今晚推荐" : `${period}推荐`;
}

export function KitchenCarousel({ recipes, recommendations, queue, directResume, servings, loading, failed, retry }: Props) {
  const router = useSafeRouter();
  const authFetch = useAuthFetch();
  const { width, fontScale } = useWindowDimensions();
  const [size, setSize] = useState(Math.min(width, 600) - 32);
  const compact = size < 330;
  const [position, setPosition] = useState({ key: "", page: 0 });
  const scroll = useRef<ScrollView>(null);
  const current = queue.find(item => item.status === "cooking" && item.recipeAvailable);
  const localResume = directResume?.recipeId === current?.recipeId ? null : directResume;
  const resumeCount = Number(Boolean(current)) + Number(Boolean(localResume));
  const suggestions = recipes.filter(recipe => recipe.id !== current?.recipeId && recipe.id !== localResume?.recipeId).slice(0, 4 - resumeCount);
  const cards: { recipe?: Recipe; cooking?: CookingQueueItem; direct?: DirectCookingResume }[] = [
    ...(current ? [{ cooking: current }] : []),
    ...(localResume ? [{ direct: localResume }] : []),
    ...suggestions.map(recipe => ({ recipe })),
  ];
  if (!cards.length) cards.push({});
  const identity = [size, current?.id, localResume?.recipeId, ...suggestions.map(recipe => recipe.id)].join(",");
  const page = position.key === identity ? position.page : 0;
  const visible = cards[page]?.recipe;
  const item = recommendations?.items.find(entry => entry.recipeId === visible?.id);

  useEffect(() => {
    if (item && recommendations) logInteraction(item, recommendations, "exposure", authFetch);
  }, [item, recommendations, authFetch]);

  return (
    <View onLayout={event => setSize(event.nativeEvent.layout.width)}>
      <ScrollView key={identity} ref={scroll} horizontal pagingEnabled showsHorizontalScrollIndicator={false}
        scrollEventThrottle={64} onScroll={event => {
          if (size <= 0) return;
          const next = Math.min(cards.length - 1, Math.max(0, Math.round(event.nativeEvent.contentOffset.x / size)));
          if (next !== page) setPosition({ key: identity, page: next });
        }}>
        {cards.map(({ recipe, cooking, direct }) => {
          const suggestion = recommendations?.items.find(entry => entry.recipeId === recipe?.id);
          const queued = queue.find(entry => entry.recipeId === recipe?.id);
          const { label: status, ready } = ingredientStatus(suggestion);
          const title = cooking?.title ?? direct?.title ?? recipe?.title ?? (loading ? "正在找菜谱…" : "这顿吃什么？");
          const time = cooking?.cookTime ?? (suggestion?.features?.estimatedTimeMinutes || recipe?.cook_time);
          const portions = cooking?.plannedServings ?? (suggestion && servings ? servings : recipe?.serving_size);
          const meta = direct ? `第 ${direct.step + 1} / ${direct.total} 步` : [
            time && time > 0 ? `约 ${time} 分钟` : null,
            portions && portions > 0 ? `${portions} 人份` : null,
          ].filter(Boolean).join(compact ? " · " : "   ·   ");
          const action = cooking || direct ? "继续做饭" : queued ? "查看队列" : recipe ? (ready ? "开始做饭" : "看做法")
            : failed ? "重新加载" : "找菜谱";
          const uri = cooking?.imageUrl ?? recipe?.image_url ?? (direct ? recipes.find(entry => entry.id === direct.recipeId)?.image_url : undefined);
          const intro = !cooking && !direct && !recipe;
          const open = (start: boolean) => {
            if (cooking) {
              router.push("/cooking-mode", { recipeId: cooking.recipeId, queueItemId: cooking.id, queueVersion: cooking.version, fromQueue: true });
            } else if (direct) {
              router.push("/cooking-mode", { recipeId: direct.recipeId });
            } else if (!recipe) {
              if (failed) retry();
              else router.navigate("/inventory", { segment: "recipes" });
            } else {
              if (suggestion && recommendations) logInteraction(suggestion, recommendations, "view", authFetch);
              if (start && queued) router.push("/cooking-queue", { highlightRecipeId: recipe.id });
              else if (start && ready) router.push("/cooking-mode", {
                recipeId: recipe.id,
                ...(suggestion && recommendations?.scoringVersion ? { recommendationStart: {
                  requestId: recommendations.requestId, scoringVersion: recommendations.scoringVersion, key: `home-direct-${randomUUID()}`,
                } } : {}),
              });
              else router.push("/recipe-detail", { id: recipe.id, recommendationRequestId: recommendations?.requestId });
            }
          };
          return (
            <View key={cooking?.id ?? (direct ? `resume-${direct.recipeId}` : recipe?.id ?? "empty")} style={{ width: size }} className="grow overflow-hidden rounded-[22px] bg-[#123f26]">
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={intro || cooking || direct ? action : `查看${title}做法`}
                onPress={() => open(false)} activeOpacity={0.94} style={{ height: Math.min(224, size * 0.385) }}>
                {intro ? <Image source={require("@/assets/images/kitchen-intro.webp")} className="h-full w-full" resizeMode="cover" />
                  : <RecipeCover uri={uri ? resolveMediaUrl(uri) : null} className="h-full w-full" placeholderClassName="h-full w-full" />}
                <Text className="absolute left-3 top-3 rounded-lg bg-[#123f26e8] px-3 py-1.5 text-xs font-bold text-white">
                  {cooking || direct ? "正在做饭" : intro ? "厨房灵感" : mealLabel()}
                </Text>
                {intro && <Text className="absolute bottom-2 right-3 rounded-lg bg-black/50 px-2 py-1 text-xs text-white">AI 示意图</Text>}
              </TouchableOpacity>
              <View className={`grow overflow-hidden px-4 py-3 ${fontScale > 1.2 ? "gap-2" : "flex-row items-center gap-2"}`}>
                <Text accessible={false} pointerEvents="none" style={songti} className="absolute -right-1 -top-4 text-[110px] font-black text-white/5">食</Text>
                <View className={`gap-1 ${fontScale > 1.2 ? "" : "flex-1"}`}>
                  <Text numberOfLines={2} style={songti} className={compact ? "text-[22px] font-black text-[#fffaf1]" : "text-[27px] font-black text-[#fffaf1]"}>{title}</Text>
                  {!!meta && <Text className={compact ? "text-xs text-[#f7ebd0]" : "text-sm text-[#f7ebd0]"}>{meta}</Text>}
                  <View className="flex-row items-center gap-1">
                    {ready && <Ionicons name="checkmark-circle" color="#dbe9c7" size={15} />}
                    <Text className="flex-1 text-[13px] text-[#dbe9c7]">{cooking ? "继续队列中的这道菜" : direct ? "已保留本机进度" : recipe ? status
                      : failed ? "菜谱暂时无法加载" : "用家里的食材找道菜"}</Text>
                  </View>
                </View>
                <TouchableOpacity accessibilityRole="button" accessibilityLabel={action} onPress={() => open(true)}
                  className={`min-h-11 flex-row items-center justify-center gap-1 rounded-full bg-[#f9e7c5] ${compact ? "px-3" : "px-4"}`}>
                  <Text className={compact ? "text-sm font-bold text-[#143b22]" : "text-base font-bold text-[#143b22]"}>{action}</Text>
                  <Ionicons name="arrow-up" size={16} color="#143b22" style={{ transform: [{ rotate: "45deg" }] }} />
                </TouchableOpacity>
              </View>
            </View>
          );
        })}
      </ScrollView>
      {cards.length > 1 && (
        <View className="absolute right-3 top-3 flex-row rounded-full bg-black/50 px-1">
          {cards.map((card, index) => (
            <TouchableOpacity key={index} accessibilityRole="button" accessibilityLabel={`切换到${card.cooking?.title ?? card.direct?.title ?? card.recipe?.title}`}
              accessibilityState={{ selected: page === index }}
              onPress={() => scroll.current?.scrollTo({ x: index * size, animated: true })}
              className="h-7 w-6 items-center justify-center" hitSlop={{ top: 8, bottom: 8 }}>
              <View className={page === index ? "h-1.5 w-5 rounded-full bg-white" : "h-1.5 w-1.5 rounded-full bg-white/55"} />
            </TouchableOpacity>
          ))}
        </View>
      )}
    </View>
  );
}

function logInteraction(item: Suggestion, page: RecipeRecommendationPage<Recipe>, eventType: "view" | "exposure", authFetch: ReturnType<typeof useAuthFetch>) {
  void recommendationsApi.event(authFetch, {
    requestId: page.requestId, recipeId: item.recipeId, eventType, scoringVersion: page.scoringVersion,
    surface: "home", idempotencyKey: `home-${eventType}-${page.requestId}-${item.recipeId}`,
  }).catch(() => undefined);
}
