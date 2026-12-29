import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PreparedMeal } from "@dietdigidose/contracts";
import { cookingQueueApi, dietApi, healthApi, inventoryApi, recipesApi, recommendationsApi,
  type ApiFetch, type CookingQueueItem, type RecipeRecommendationPage } from "@/services/api";
import { getExpiringItems } from "@/utils/inventory";
import type { DietRecord, HealthLog, InventoryItem, Recipe } from "./types";
import { recordCacheRender } from "@/services/api/cache";

export function useHomeData(authFetch: ApiFetch, isAuthenticated: boolean, today: string) {
  const scope = useMemo(() => ({ authFetch, isAuthenticated, today }), [authFetch, isAuthenticated, today]);
  const currentScope = useRef(scope);
  useLayoutEffect(() => { currentScope.current = scope; }, [scope]);
  const mounted = useRef(true);
  const latestRequest = useRef(0);
  const renderedScope = useRef(scope);
  const [dataScope, setDataScope] = useState(scope);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; latestRequest.current += 1; };
  }, []);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [recommendations, setRecommendations] = useState<RecipeRecommendationPage<Recipe>>();
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [todayRecords, setTodayRecords] = useState<DietRecord[]>([]);
  const [healthLogs, setHealthLogs] = useState<HealthLog[]>([]);
  const [preparedMeals, setPreparedMeals] = useState<PreparedMeal[]>([]);
  const [queue, setQueue] = useState<CookingQueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [failures, setFailures] = useState<string[]>([]);
  const hasRenderedData = useRef(false);

  const refresh = useCallback(async () => {
    if (!mounted.current || currentScope.current !== scope) return;
    const request = ++latestRequest.current;
    const renderStartedAt = Date.now();
    setLoading(true);
    const [suggestions, inventory, diet, health, prepared, cooking] = await Promise.allSettled([
      isAuthenticated
        ? recommendationsApi.recipes<Recipe>(authFetch, { surface: "home", pageSize: 4 })
        : recipesApi.listPage<Recipe>("?pageSize=4"),
      isAuthenticated ? inventoryApi.list(authFetch) : [],
      isAuthenticated ? dietApi.list(authFetch, today) : [],
      isAuthenticated ? healthApi.list(authFetch) : [],
      isAuthenticated ? dietApi.preparedMeals(authFetch) : [],
      isAuthenticated ? cookingQueueApi.list(authFetch) : [],
    ]);
    if (!mounted.current || currentScope.current !== scope || request !== latestRequest.current) return;
    const failed: string[] = [];
    // Do not replace constrained recommendations with generic public dishes on failure.
    const page = suggestions.status === "fulfilled" ? suggestions.value : undefined;
    const ranked = page && "requestId" in page ? page : undefined;
    const dishes = page && "requestId" in page ? page.items.map(item => item.recipe) : page?.items ?? [];
    if (!page) failed.push("菜谱");
    setRecommendations(ranked);
    setRecipes(dishes);
    void recipesApi.prefetchCovers(dishes);

    // Inventory and portions can change during cooking. Never offer stale actions after a failed refresh.
    if (inventory.status === "rejected") failed.push("库存");
    setInventoryItems(inventory.status === "fulfilled" ? inventory.value : []);
    if (prepared.status === "rejected") failed.push("待吃餐");
    setPreparedMeals(prepared.status === "fulfilled" ? prepared.value.filter(item => item.remaining_servings > 0) : []);
    if (cooking.status === "rejected") failed.push("烹饪队列");
    setQueue(cooking.status === "fulfilled" ? cooking.value : []);
    if (diet.status === "fulfilled") setTodayRecords(diet.value);
    else {
      failed.push("饮食记录");
      if (renderedScope.current !== scope) setTodayRecords([]);
    }
    if (health.status === "fulfilled") setHealthLogs(health.value);
    else {
      failed.push("健康数据");
      if (renderedScope.current !== scope) setHealthLogs([]);
    }
    renderedScope.current = scope;
    setDataScope(scope);
    setFailures(failed);
    setLoading(false);
    recordCacheRender(Date.now() - renderStartedAt, hasRenderedData.current);
    hasRenderedData.current = true;
  }, [authFetch, isAuthenticated, today, scope]);

  const visible = dataScope === scope;
  const expiringItems = getExpiringItems(inventoryItems);
  return {
    recipes: visible ? recipes : [], recommendations: visible ? recommendations : undefined,
    inventoryItems: visible ? inventoryItems : [], expiringItems: visible ? expiringItems : [],
    todayRecords: visible ? todayRecords : [], healthLogs: visible ? healthLogs : [],
    preparedMeals: visible ? preparedMeals : [], queue: visible ? queue : [],
    loading: !visible || loading, failures: visible ? failures : [], refresh,
    error: visible && failures.length ? `${failures.join("、")}暂时无法加载，其他内容仍可使用` : null,
  };
}
