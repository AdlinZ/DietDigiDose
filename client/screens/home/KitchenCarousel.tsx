
import { useEffect, useRef, useState } from "react";
import { randomUUID } from "expo-crypto";
import { ScrollView, Text, TouchableOpacity, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@/components/KitchenIcons";
import { songti } from "@/utils/typography";
import { RecipeCover } from "@/components/RecipeCover";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { useAppThemeColors } from "@/hooks/useAppThemeColors";
import { useAuthFetch } from "@/contexts/AuthContext";
import { recommendationsApi, type CookingQueueItem, type RecipeRecommendationItem, type RecipeRecommendationPage } from "@/services/api";
import { resolveMediaUrl } from "@/utils/mediaUrl";
import { formatRecommendationTime, getRecommendationPeriod } from "./recommendations";
import type { Recipe } from "./types";

type Suggestion = RecipeRecommendationItem<Recipe>;
type Props = {
  recipes: Recipe[];
  recommendations?: RecipeRecommendationPage<Recipe>;
  queue: CookingQueueItem[];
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

export function KitchenCarousel({ recipes, recommendations, queue, servings, loading, failed, retry }: Props) {
  const router = useSafeRouter();
  const authFetch = useAuthFetch();
  const colors = useAppThemeColors();
  const { width, fontScale } = useWindowDimensions();
  const [size, setSize] = useState(Math.min(width, 600) - 32);
  const compact = size < 330;
  const [position, setPosition] = useState({ key: "", page: 0 });
  const scroll = useRef<ScrollView>(null);
  const suggestions = recipes.slice(0, 4);
  const cards: (Recipe | undefined)[] = suggestions.length ? suggestions : [undefined];
  const identity = [size, ...suggestions.map(recipe => recipe.id)].join(",");
  const page = position.key === identity ? position.page : 0;
  const visible = cards[page];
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
        {cards.map(recipe => {
          const suggestion = recommendations?.items.find(entry => entry.recipeId === recipe?.id);
          const queued = queue.find(entry => entry.recipeId === recipe?.id);
          const { label: status, ready } = ingredientStatus(suggestion);
          const title = recipe?.title ?? (loading ? "正在找菜谱…" : "这顿吃什么？");
          const features = suggestion?.features;
          const portions = suggestion && servings ? servings : recipe?.serving_size;
          const meta = [
            formatRecommendationTime(recipe?.cook_time, features?.estimatedTimeMinutes, features?.cookingSchedule?.complete),
            portions && portions > 0 ? `${portions} 人份` : null,
          ].filter(Boolean).join(compact ? " · " : "   ·   ");
          const action = queued ? "查看队列" : recipe ? (ready ? "开始做饭" : "看做法")
            : failed ? "重新加载" : "找菜谱";
          const uri = recipe?.image_url;
          const intro = !recipe;
          const open = (start: boolean) => {
            if (!recipe) {
              if (failed) retry();
              else router.navigate("/recipes");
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
            <View key={recipe?.id ?? "empty"} style={{ width: size }} className="grow overflow-hidden rounded-[22px] border border-line bg-kitchen-paper p-4">
              <View className="mb-3 flex-row flex-wrap items-center justify-between gap-2">
                <Text className="rounded-full bg-kitchen-sage px-3 py-1 text-xs font-bold text-brand-strong">
                  {intro ? "厨房灵感" : mealLabel()}
                </Text>
                {!!meta && <Text className="text-xs font-medium text-copy-muted">{meta}</Text>}
              </View>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={intro ? action : `查看${title}做法`}
                onPress={() => open(false)} activeOpacity={0.85} className="min-h-11 flex-row items-center gap-3">
                <View className="min-w-0 flex-1 gap-2">
                  <Text numberOfLines={2} style={songti}
                    className={compact ? "text-[24px] font-black text-ink" : "text-[28px] font-black text-ink"}>{title}</Text>
                  <View className="flex-row items-center gap-1">
                    {ready && <Ionicons name="checkmark-circle" color={colors["brand-strong"]} size={15} />}
                    <Text className="flex-1 text-sm text-copy-muted">{recipe ? status
                      : failed ? "菜谱暂时无法加载" : "用家里的食材找道菜"}</Text>
                  </View>
                </View>
                {!!uri && fontScale <= 1.2 && (
                  <View className="h-20 w-20 overflow-hidden rounded-xl">
                    <RecipeCover uri={resolveMediaUrl(uri)} className="h-full w-full" placeholderClassName="h-full w-full" />
                  </View>
                )}
              </TouchableOpacity>
              <View className="mt-4 flex-row flex-wrap gap-2">
                <TouchableOpacity accessibilityRole="button" accessibilityLabel={action} onPress={() => open(true)}
                  className="min-h-11 min-w-[120px] grow flex-row items-center justify-center gap-2 rounded-xl bg-brand-fill px-3 py-2 active:opacity-70">
                  <Text className="text-sm font-bold text-on-brand">{action}</Text>
                  <Ionicons name="arrow-forward" size={17} color={colors["on-brand"]} />
                </TouchableOpacity>
                {cards.length > 1 && (
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel="换一道"
                    onPress={() => scroll.current?.scrollTo({ x: ((page + 1) % cards.length) * size, animated: true })}
                    className="min-h-11 grow items-center justify-center rounded-xl border border-line px-4 py-2 active:opacity-70">
                    <Text className="text-sm font-bold text-brand-strong">换一道</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          );
        })}
      </ScrollView>
      {cards.length > 1 && (
        <View className="mt-1 flex-row items-center justify-center gap-1">
          {cards.map((card, index) => (
            <TouchableOpacity key={index} accessibilityRole="button" accessibilityLabel={`切换到${card?.title}`}
              accessibilityState={{ selected: page === index }}
              onPress={() => scroll.current?.scrollTo({ x: index * size, animated: true })}
              className="h-9 w-10 items-center justify-center" hitSlop={{ top: 8, bottom: 8 }}>
              <View className={page === index ? "h-1.5 w-5 rounded-full bg-brand" : "h-1.5 w-1.5 rounded-full bg-line"} />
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
