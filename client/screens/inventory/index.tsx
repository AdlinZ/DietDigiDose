import { songti } from "@/utils/typography";
import { SavedInventoryEvidence } from "./SavedInventoryEvidence";
import { useKitchenwareAttributesForm } from "./useKitchenwareAttributesForm";
import { useState, useEffect, useCallback, useRef } from "react";
import {
  Animated,
  View,
  Text,
  ScrollView,
  RefreshControl,
  TouchableOpacity,
  Image,
  ActivityIndicator,
  Modal,
  TextInput,
  KeyboardAvoidingView,
  Alert,
  Platform,
  PanResponder,
} from "react-native";
import { useAppThemeColors } from "@/hooks/useAppThemeColors";
import { KitchenHeader } from "@/components/KitchenHeader";
import { FoodIntakeActions } from "@/components/FoodIntakeActions";
import { Screen } from "@/components/Screen";
import { RecipeBrowseArt, RecipeBrowseControls } from "./RecipeBrowseVisuals";
import { requestJson } from "@/services/api/client";
import { Redirect, useFocusEffect } from "expo-router";
import { useIsFocused } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth, useAuthFetch } from "@/contexts/AuthContext";
import { useSafeRouter, useSafeSearchParams } from "@/hooks/useSafeRouter";
import FontAwesome6 from "@/components/ThemedFontAwesome6";
import { SmartDateInput } from "@/components/SmartDateInput";
import * as ImagePicker from "expo-image-picker";
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
import * as Haptics from "expo-haptics";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  INVENTORY_SCAN_JOB_STORAGE_KEY,
  getUserStorageKey,
  getPrivateStorageGeneration,
} from "@/utils/userStorage";
import { dateKeyAfterDays } from "@/utils/date";
import { daysUntilDateKey, getExpirationBadgeConfig, getExpiringItems, getInventoryStatus, formatInventoryQuantity } from "@/utils/inventory";
import { aiApi, authApi, cookingQueueApi, foodsApi, healthApi, householdApi, insightsApi, recommendationsApi, recipesApi, shoppingListApi, type Household, type HouseholdActivityLog, type HouseholdInventoryItem, type RecipeRecommendationItem, type RecipeRecommendationPage } from "@/services/api";
import type { DetectedFood, InventoryItem, KitchenwareCatalogItem, KitchenwareItem, Recipe, StorageLocation } from "./types";
import { buildInventoryStorageGroups } from "./storageGroups";
import { PantryOverview, PantryCard } from "./PantryVisuals";
import { pantryVisible, type PantryFreshness } from "./pantryDisplay";
import { inferFoodCategory, MAX_AI_IMAGE_BASE64_LENGTH, mergeDetectedFoods, normalizeDetectedFoods } from "./scan";
import { useInventoryData } from "./useInventoryData";
import { useInventoryMutations } from "./useInventoryMutations";
import { InventoryFilters } from "@/screens/inventory/BrowseFilters";
import { InventorySegmentTabs, type InventorySegment } from "./InventorySegmentTabs";
import { KitchenwareSection, type KitchenwareStarterKit } from "./KitchenwareSection";
import { InventoryEntryForm } from "./InventoryEntryForm";
import { BrowseEmptyState } from "./BrowseEmptyState";
import { ManualInventoryEntry } from "./ManualInventoryEntry";
import { InventoryTextIntake } from "./InventoryTextIntake";
import { useRecognitionReview } from "./useRecognitionReview";
import { buildRecognitionIntake, quantityFields } from "./intakeEntry";
import { buildSavedInventoryPatch, storageLocationChange } from "./savedEdit";
import { normalizeShoppingItems } from "@/utils/shoppingList";
import { analyzeRecipeInventoryMatch, filterAndRankRecipes, filterInventoryItems, filterKitchenware } from "./selectors";
import {
  BatchReviewModal,
  CatalogDetailModal,
  ExpiredCleanupModal,
  InventoryHistoryModal,
  type ExpiredCleanupResult,
} from "./InventoryModals";
import { FamilyShareModal } from "./FamilyShareModal";
import {
  addInventoryLog,
  clearInventoryHistory,
  getInventoryHistory,
  type InventoryLogEntry,
} from "@/utils/inventoryHistory";
import { scheduleExpiringStockAlerts, type NotificationPreferences } from "@/utils/notifications";
import {
  COMMON_INGREDIENTS,
  inferCategoryByName,
  inferIngredientDefaults,
  searchCommonIngredients,
  type CommonIngredient,
} from "@/utils/ingredientRules";
import type { HealthProfile } from "@/utils/healthProfile";
import { appendUniqueItemsByKey } from "@/utils/pagination";

const KITCHENWARE_STARTER_KITS = [
  { name: "轻食减脂", items: ["空气炸锅", "平底锅", "电子秤", "玻璃保鲜盒"] },
  { name: "中式家常", items: ["炒锅", "汤锅", "蒸锅", "菜刀", "砧板"] },
  { name: "烘焙入门", items: ["烤箱", "烤盘", "蛋糕模具", "打蛋器", "硅胶刮刀"] },
] as const;

export default function InventoryScreen() {
  const { action, highlightItemId, segment } = useSafeSearchParams<{ action?: string; highlightItemId?: number; segment?: InventorySegment }>();
  if (segment === "recipes" && action !== "add" && !highlightItemId) return <Redirect href="/recipes" />;
  return <PantryAndRecipes />;
}

export function RecipeLibraryScreen({ embedded = false }: { embedded?: boolean }) {
  return <PantryAndRecipes recipeLibraryOnly embedded={embedded} />;
}

function PantryAndRecipes({ recipeLibraryOnly = false, embedded = false }: { recipeLibraryOnly?: boolean; embedded?: boolean }) {
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const colors = useAppThemeColors();
  const [refreshing, setRefreshing] = useState(false);
  const refreshInFlight = useRef(false);
  const [pantrySearch,setPantrySearch]=useState("");
  const [freshnessFilter,setFreshnessFilter]=useState<PantryFreshness|"all">("all");
  const [groupByStorage,setGroupByStorage]=useState(false);
  const router = useSafeRouter();
  const { action, highlightItemId, segment } = useSafeSearchParams<{ action?: string; highlightItemId?: number; segment?: InventorySegment }>();
  const { isAuthenticated, token, user } = useAuth();
  const inventoryScanJobStorageKey = recipeLibraryOnly ? null : getUserStorageKey(
    INVENTORY_SCAN_JOB_STORAGE_KEY,
    user?.id,
  );
  const recognitionOwner = useRef(user?.id);
  recognitionOwner.current = user?.id;
  const authFetch = useAuthFetch();
  const {
    items,
    setItems,
    recipes,
    recipeTotal,
    hasMoreRecipes: hasMoreRecipePages,
    kitchenware,
    kitchenwareCatalog,
    loadingItems,
    loadingRecipes,
    inventoryUnavailable,
    recipesUnavailable,
    retryInventory,
    retryRecipes,
    loadingMoreRecipes,
    loadingKitchenware,
    sectionErrors,
    refresh: fetchData,
    reloadRecipes,
    loadMoreRecipes,
  } = useInventoryData(authFetch, isAuthenticated, user?.id, recipeLibraryOnly ? "recipes" : "pantry");
  const inventoryMutations = useInventoryMutations(authFetch, user?.id);
  const [healthProfile, setHealthProfile] = useState<HealthProfile | null>(null);

  useEffect(() => {
    if (!isAuthenticated) {
      setHealthProfile(null);
      return;
    }
    void healthApi.profile<HealthProfile>(authFetch).then(setHealthProfile).catch(() => setHealthProfile(null));
  }, [authFetch, isAuthenticated]);

  const activeSegment: InventorySegment = recipeLibraryOnly ? "recipes"
    : !highlightItemId && action !== "add" && segment === "kitchenware" ? "kitchenware" : "inventory";
  const setActiveSegment = (next: InventorySegment) => router.setParams({ segment: next, action: undefined, highlightItemId: undefined });
  const scrollRef = useRef<ScrollView>(null);
  const recipeScrollOffset = useRef(0);
  const recipeReturnOffset = useRef<number | null>(null);
  useEffect(() => {
    if (!recipeLibraryOnly || !focused || recipeReturnOffset.current == null) return;
    const restore = () => {
      if (recipeReturnOffset.current != null) scrollRef.current?.scrollTo({ y: recipeReturnOffset.current, animated: false });
    };
    const frame = requestAnimationFrame(restore);
    const timer = setTimeout(() => { restore(); recipeReturnOffset.current = null; }, 320);
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [focused, recipeLibraryOnly]);
  useEffect(() => { scrollRef.current?.scrollTo({ y: 0, animated: false }); }, [activeSegment]);

  // Kitchenware State
  const [activeKitchenwareCategory, setActiveKitchenwareCategory] = useState("全部");
  const [kitchenwareModalVisible, setKitchenwareModalVisible] = useState(false);
  const [editingKitchenware, setEditingKitchenware] = useState<KitchenwareItem | null>(null);
  const [kwName, setKwName] = useState("");
  const [kwCategory, setKwCategory] = useState("小家电");
  const [kwStatus, setKwStatus] = useState("良好");
  const [kwNote, setKwNote] = useState("");
  const [kwImageUrl, setKwImageUrl] = useState("");
  const [kwPurchaseDate, setKwPurchaseDate] = useState("");
  const kitchenwareAttributesForm = useKitchenwareAttributesForm();
  const [savingKitchenware, setSavingKitchenware] = useState(false);
  const [selectedCatalogKitchenware, setSelectedCatalogKitchenware] = useState<KitchenwareCatalogItem | null>(null);
  const [addingStarterKit, setAddingStarterKit] = useState<string | null>(null);

  const openKitchenwareModal = (item?: KitchenwareItem) => {
    setEditingKitchenware(item || null);
    setKwName(item?.name || "");
    setKwCategory(item?.category || "小家电");
    setKwStatus(item?.status || "良好");
    setKwNote(item?.note || "");
    setKwImageUrl(item?.image_url || "");
    setKwPurchaseDate(item?.purchase_date || "");
    kitchenwareAttributesForm.reset(item?.attributes);
    setKitchenwareModalVisible(true);
  };

  const handleSaveKitchenware = async () => {
    if (!kwName.trim()) {
      Alert.alert("提示", "请输入厨具名称");
      return;
    }
    const attributes = kitchenwareAttributesForm.parse();
    if (!attributes.success) { Alert.alert("规格无效","请输入有效的正数容量或直径；未核对可留空。"); return; }
    try {
      setSavingKitchenware(true);
      const payload = {
          name: kwName,
          attributes: attributes.data,
          category: kwCategory,
          status: kwStatus,
          note: kwNote,
          image_url: kwImageUrl.trim() || null,
          purchase_date: kwPurchaseDate || null,
      };
      if (editingKitchenware) await inventoryMutations.updateKitchenware.mutateAsync({ id: editingKitchenware.id, input: payload });
      else await inventoryMutations.createKitchenware.mutateAsync(payload);
      setKitchenwareModalVisible(false);
      Alert.alert("保存成功", `厨具【${kwName}】已保存到我的装备库。`);
    } catch {
      Alert.alert("保存失败", "网络异常，请稍后重试");
    } finally {
      setSavingKitchenware(false);
    }
  };

  const addCatalogKitchenware = async (item: KitchenwareCatalogItem) => {
    if (kitchenware.some((owned) => owned.name === item.name)) {
      Alert.alert("已在装备库", `你已录入【${item.name}】。`);
      return;
    }
    try {
      setSavingKitchenware(true);
      await inventoryMutations.createKitchenware.mutateAsync({
        name: item.name, category: item.category, status: "良好", note: item.care_note || "", image_url: null, purchase_date: null,
      });
      setSelectedCatalogKitchenware(null);
      Alert.alert("已加入装备库", `已添加【${item.name}】，现在可用于食谱匹配和保养提醒。`);
    } catch {
      Alert.alert("添加失败", "网络异常，请稍后重试");
    } finally {
      setSavingKitchenware(false);
    }
  };

  const addStarterKit = async (kit: KitchenwareStarterKit) => {
    const targets = kitchenwareCatalog.filter((item) => kit.items.some((name) => name === item.name) && !kitchenware.some((owned) => owned.name === item.name));
    if (!targets.length) {
      Alert.alert("已配置完成", `「${kit.name}」套装中的厨具已都在你的装备库。`);
      return;
    }
    try {
      setAddingStarterKit(kit.name);
      await Promise.all(targets.map((item) => inventoryMutations.createKitchenware.mutateAsync({
        name: item.name, category: item.category, status: "良好", note: item.care_note || "", image_url: null, purchase_date: null,
      })));
      Alert.alert("套装已加入", `已将 ${targets.length} 件「${kit.name}」装备加入你的资产库。`);
    } catch {
      Alert.alert("添加失败", "部分厨具可能未保存，请刷新后重试。");
    } finally {
      setAddingStarterKit(null);
    }
  };

  // Inventory State
  const [draggedItemId, setDraggedItemId] = useState<number | null>(null);
  const dragPan = useRef(new Animated.ValueXY()).current;
  const longPressedItemId = useRef<number | null>(null);
  const storageFolderRefs = useRef<Partial<Record<StorageLocation, View | null>>>({});
  const [activeInventoryCategory, setActiveInventoryCategory] = useState("全部");
  const [modalVisible, setModalVisible] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItem | null>(null);
  const [entryMode, setEntryMode] = useState<"choose" | "manual">("choose");

  // Form State for Inventory Item
  const [foodName, setFoodName] = useState("");
  const [category, setCategory] = useState("蔬菜");
  const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
  const [quantity, setQuantity] = useState("");
  const [expirationDate, setExpirationDate] = useState(
    dateKeyAfterDays(7)
  );
  const [storageLocation, setStorageLocation] = useState("冷藏");
  const [imageUrl, setImageUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [scanningReceipt, setScanningReceipt] = useState(false);
  const [aiAssisting, setAiAssisting] = useState(false);
  const [batchReviewVisible, setBatchReviewVisible] = useState(false);
  const review = useRecognitionReview(value => {
    setSavingDetectedFoods(false);
    setBatchReviewVisible(Boolean(value.foods.length || value.pending));
    setPendingScanJobId(value.jobId);
  }, !recipeLibraryOnly);
  const detectedFoods = review.value.foods;
  const setDetectedFoods = review.setFoods;
  const [savingDetectedFoods, setSavingDetectedFoods] = useState(false);
  const [pendingScanJobId, setPendingScanJobId] = useState<string | null>(null);
  const reviewOnlyScan = useRef<string | null>(null);
  const catalogScan = useRef<{jobId:string;owner:number}|null>(null);
  const [scanPreview,setScanPreview] = useState<{jobId:string;owner:number;uri:string}|null>(null);
  const resumeManualCatalog = () => {
    const origin=catalogScan.current;
    if(origin&&origin.jobId===review.value.jobId&&origin.owner===recognitionOwner.current){
      setEntryMode("manual");setEditingItem(null);setModalVisible(true);
    }
  };
  const intakeBatchKey = review.value.batchKey;
  const pendingIntakeSource = review.value.source;
  const setPendingIntakeSource = (source: "barcode" | "receipt" | "image") => { void review.update({ source }).catch(() => undefined); };
  const [barcodeScannerVisible, setBarcodeScannerVisible] = useState(false);
  const [barcodeInput, setBarcodeInput] = useState("");
  const [barcodeLookingUp, setBarcodeLookingUp] = useState(false);
  const scannedBarcodesRef = useRef(new Set<string>());
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [suggestions, setSuggestions] = useState<Array<{ name: string; category?: string }>>([]);
  const [loadingSuggestions, setLoadingSuggestions] = useState(false);

  // Recipe Filter State (Phase 2: 今天吃什么)
  const [cookTimeLimit, setCookTimeLimit] = useState<number>(0);
  const [matchStatusFilter, setMatchStatusFilter] = useState<string>("全部");

  // Inventory Maintenance State (Phase 3: 扣减、过期清理、操作历史、提醒)
  const [historyModalVisible, setHistoryModalVisible] = useState(false);
  const [historyLogs, setHistoryLogs] = useState<InventoryLogEntry[]>([]);
  const [clearingExpired, setClearingExpired] = useState(false);
  const [expiredCleanupVisible, setExpiredCleanupVisible] = useState(false);
  const [expiredCleanupResult, setExpiredCleanupResult] = useState<ExpiredCleanupResult | null>(null);
  const [expiringAlertsEnabled, setExpiringAlertsEnabled] = useState(false);

  // Household Family Sharing State (Phase 5)
  const [familyModalVisible, setFamilyModalVisible] = useState(false);
  const [households, setHouseholds] = useState<Household[]>([]);
  const [activeHousehold, setActiveHousehold] = useState<Household | null>(null);

  const refreshHouseholds = useCallback(async () => {
    if (recipeLibraryOnly || !isAuthenticated) return;
    try {
      const list = await householdApi.mine(authFetch);
      setHouseholds(list);
    } catch {
      // ignore
    }
  }, [authFetch, isAuthenticated, recipeLibraryOnly]);

  useEffect(() => {
    void refreshHouseholds();
  }, [refreshHouseholds]);

  const loadFamilyInventory = useCallback(async () => {
    if (!activeHousehold || !isAuthenticated) return;
    try {
      const familyItems = await householdApi.inventoryList(authFetch, activeHousehold.id);
      const mapped: InventoryItem[] = familyItems.map((fi: HouseholdInventoryItem) => ({
        id: fi.id,
        user_id: fi.created_by_user_id,
        food_name: fi.food_name,
        category: fi.category,
        quantity: fi.quantity,
        expiration_date: fi.expiration_date,
        storage_location: fi.storage_location as StorageLocation,
        image_url: fi.image_url || null,
        is_available: fi.is_available,
        scope: "shared",
        created_at: fi.created_at,
        creator_name: fi.creator_name,
        version: fi.version,
      }));
      setItems(mapped);
    } catch {
      // ignore
    }
  }, [activeHousehold, authFetch, isAuthenticated, setItems]);

  useEffect(() => {
    if (activeHousehold) {
      void loadFamilyInventory();
    } else {
      void fetchData();
    }
  }, [activeHousehold, loadFamilyInventory, fetchData]);

  useEffect(() => {
    let active = true;
    setExpiringAlertsEnabled(false);
    if (recipeLibraryOnly || !token || !user?.id) return () => { active = false; };
    void authApi.notificationPreferences<NotificationPreferences>(token)
      .then((preferences) => {
        if (active) setExpiringAlertsEnabled(preferences.expiring_alert);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [recipeLibraryOnly, token, user?.id]);

  useEffect(() => {
    if (recipeLibraryOnly || !user?.id) return;
    void scheduleExpiringStockAlerts(items, user.id, expiringAlertsEnabled);
  }, [expiringAlertsEnabled, items, recipeLibraryOnly, user?.id]);

  const openHistoryModal = async () => {
    if (activeHousehold) {
      try {
        const familyLogs = await householdApi.historyList(authFetch, activeHousehold.id);
        const mappedLogs: InventoryLogEntry[] = familyLogs.map((l: HouseholdActivityLog) => ({
          id: String(l.id),
          foodName: `${l.food_name} (@${l.operator_name || "成员"})`,
          action: l.action,
          quantity: l.quantity,
          storageLocation: l.storage_location,
          timestamp: Date.parse(l.created_at) || Date.now(),
        }));
        setHistoryLogs(mappedLogs);
      } catch {
        setHistoryLogs([]);
      }
    } else {
      const logs = await getInventoryHistory(user?.id);
      setHistoryLogs(logs);
    }
    setHistoryModalVisible(true);
  };

  const handleClearHistory = async () => {
    if (!activeHousehold) {
      await clearInventoryHistory(user?.id);
    }
    setHistoryLogs([]);
  };

  const handleQuickConsumeItem = async (item: InventoryItem) => {
    const saveOutcome = async (outcome: "used" | "discarded" | "expired" | "gifted" | "transferred" | "unknown") => {
      try {
        await insightsApi.recordOutcome(authFetch, activeHousehold ? {
          scope: "household", householdId: activeHousehold.id, itemId: item.id,
          itemVersion: item.version || 1, outcome, source: "manual",
          idempotencyKey: `household-outcome-${outcome}:${activeHousehold.id}:${item.id}:v${item.version || 1}`,
          closeItem: true,
        } : {
          scope: "personal", itemId: item.id, itemVersion: item.version || 1,
          outcome, source: "manual",
          idempotencyKey: `personal-outcome-${outcome}:${item.id}:v${item.version || 1}`,
          closeItem: true,
        });
        if (activeHousehold) await loadFamilyInventory();
        else {
          await addInventoryLog({ foodName: item.food_name, action: "consume", quantity: item.quantity, storageLocation: item.storage_location }, user?.id);
          await fetchData();
        }
      } catch (error) {
        Alert.alert("结果记录失败", error instanceof Error ? error.message : "请刷新库存后重试");
      }
    };
    Alert.alert("记录库存结果", `【${item.food_name}】最后如何处理？未知结果不会算作节约或浪费。`, [
      { text: "取消", style: "cancel" },
      {
        text: "已吃完/用完",
        onPress: () => void saveOutcome("used"),
      },
      {
        text: "其他结果",
        onPress: () => Alert.alert("选择实际结果", "分类后仍可在周报中修正。", [
          { text: "丢弃", onPress: () => void saveOutcome("discarded") },
          { text: "赠送", onPress: () => void saveOutcome("gifted") },
          { text: "转移", onPress: () => void saveOutcome("transferred") },
          { text: "结果未知", onPress: () => void saveOutcome("unknown") },
          { text: "取消", style: "cancel" },
        ]),
      },
    ]);
  };

  const getExpiredItems = () => items.filter(
    (item) => getInventoryStatus(item).freshness === "expired"
  );

  const handleBatchClearExpired = () => {
    if (getExpiredItems().length === 0) return;
    setExpiredCleanupResult(null);
    setExpiredCleanupVisible(true);
  };

  const confirmBatchClearExpired = async () => {
    const expiredItems = getExpiredItems();
    if (expiredItems.length === 0 || clearingExpired) return;

    setClearingExpired(true);
    const removalResults = await Promise.allSettled(
      expiredItems.map((item) => insightsApi.recordOutcome(authFetch, activeHousehold ? {
        scope: "household", householdId: activeHousehold.id, itemId: item.id,
        itemVersion: item.version || 1, outcome: "expired", source: "cleanup",
        idempotencyKey: `household-outcome-expired:${activeHousehold.id}:${item.id}:v${item.version || 1}`,
        closeItem: true,
      } : {
        scope: "personal", itemId: item.id, itemVersion: item.version || 1,
        outcome: "expired", source: "cleanup",
        idempotencyKey: `personal-outcome-expired:${item.id}:v${item.version || 1}`,
        closeItem: true,
      }))
    );
    const succeededItems = expiredItems.filter((_, index) => removalResults[index]?.status === "fulfilled");
    const failedCount = expiredItems.length - succeededItems.length;

    if (!activeHousehold && succeededItems.length > 0) {
      await Promise.allSettled(
        succeededItems.map((item) => addInventoryLog(
          {
            foodName: item.food_name,
            action: "expire_clear",
            quantity: item.quantity,
            storageLocation: item.storage_location,
          },
          user?.id
        ))
      );
    }

    if (succeededItems.length > 0) {
      const succeededIds = new Set(succeededItems.map((item) => item.id));
      setItems((current) => current.filter((item) => !succeededIds.has(item.id)));
      if (activeHousehold) await loadFamilyInventory();
      else await fetchData();
    }

    setExpiredCleanupResult({ succeeded: succeededItems.length, failed: failedCount });
    setClearingExpired(false);
  };

  const handleAddMissingFromCard = async (recipeTitle: string, missingItems: Array<{ name: string; amount?: string }>) => {
    if (!missingItems.length) return;
    try {
      const normalized = normalizeShoppingItems(await shoppingListApi.list<unknown[]>(authFetch));
      const existingNames = new Set(normalized.map((i) => i.name));

      const newItems = missingItems
        .filter((item) => !existingNames.has(item.name))
        .map((item) => ({
          clientId: `recipe-missing:${recipeTitle}:${item.name}`,
          name: item.name,
          amount: item.amount || "适量",
          category: inferCategoryByName(item.name),
          checked: false,
        }));

      if (newItems.length === 0) {
        Alert.alert("已在采购清单", "缺失食材已在你的采购清单中。");
        return;
      }

      await Promise.all(newItems.map((item) => shoppingListApi.create(authFetch, item)));
      Alert.alert("已加入采购清单", `已为【${recipeTitle}】将 ${newItems.length} 种缺少食材加入采购清单！`, [
        { text: "查看清单", onPress: () => router.push("/shopping-list") },
        { text: "好的", style: "cancel" },
      ]);
    } catch {
      Alert.alert("添加失败", "保存采购清单失败，请重试。");
    }
  };

  const handleRecipeExecution = async (
    recipe: Recipe,
    analysis: ReturnType<typeof analyzeRecipeInventoryMatch>,
    startImmediately = false,
  ) => {
    if (!isAuthenticated) {
      router.push("/login", { returnTo: { pathname: "/inventory" } });
      return;
    }
    if (analysis.blocked) {
      const reason = analysis.healthConflicts.some((risk) => risk.severity === "severe")
        ? `检测到严重过敏冲突：${analysis.healthConflicts.map((risk) => risk.name).join("、")}`
        : `缺少必需厨具：${analysis.missingKitchenware.join("、")}`;
      Alert.alert("暂不能执行", `${reason}。请先处理安全限制或选择可靠替代方案。`);
      return;
    }
    try {
      const queued = await cookingQueueApi.add(authFetch, { recipeId: recipe.id });
      if (!startImmediately) {
        Alert.alert("已加入烹饪队列", `库存覆盖 ${analysis.coveragePercent}%，可在队列继续备料和补齐缺项。`, [
          { text: "查看队列", onPress: () => router.push("/cooking-queue", { highlightRecipeId: recipe.id }) },
          { text: "继续浏览", style: "cancel" },
        ]);
        return;
      }
      const started = await cookingQueueApi.start(authFetch, queued.item.id, queued.item.version);
      router.push("/cooking-mode", {
        recipeId: recipe.id,
        fromQueue: true,
        queueItemId: started.id,
        queueVersion: started.version,
      });
    } catch (error) {
      Alert.alert("操作失败", error instanceof Error ? error.message : "请刷新后重试");
    }
  };

  const applyIngredientDefaults = (name: string, explicitLocation?: StorageLocation) => {
    setFoodName(name);
    // Choosing a corrected name for an existing item must not overwrite saved fields.
    if (!editingItem) {
      const defaults = inferIngredientDefaults(name, explicitLocation || (storageLocation as StorageLocation));
      setCategory(defaults.category);
      setStorageLocation(defaults.storageLocation);
      setExpirationDate(defaults.expirationDate);
    }
    setSuggestions([]);
  };

  const handleFoodNameChange = (text: string) => {
    setFoodName(text);
    if (!text.trim()) {
      setSuggestions([]);
      return;
    }
    const local = searchCommonIngredients(text).map((item) => ({ name: item.name, category: item.category }));
    setSuggestions(local);
  };

  useEffect(() => {
    if (foodName.trim().length < 2) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        setLoadingSuggestions(true);
        const remote = await foodsApi.search<{ name: string; category?: string }>(foodName.trim());
        if (active && Array.isArray(remote) && remote.length > 0) {
          setSuggestions((prev) => {
            const names = new Set(prev.map((p) => p.name));
            const newItems = remote.filter((r) => r.name && !names.has(r.name)).slice(0, 5);
            return [...prev, ...newItems];
          });
        }
      } catch {
        // ignore network failure
      } finally {
        if (active) setLoadingSuggestions(false);
      }
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [foodName]);

  const handleStorageLocationChange = (newLoc: StorageLocation) => {
    const change = storageLocationChange(storageLocation, newLoc, foodName, !!editingItem);
    if (!change) return;
    setStorageLocation(change.storageLocation);
    if (change.expirationDate !== undefined) setExpirationDate(change.expirationDate);
  };

  const handleAddPresetToBatch = (preset: CommonIngredient) => {
    const defaults = inferIngredientDefaults(preset.name);
    const newItem: DetectedFood = {
      id: `batch-${Date.now()}-${Math.random()}`,
      foodName: preset.name,
      quantity: "",
      suggestedStorageLocation: defaults.storageLocation,
      estimatedExpireDays: null,
      expirationDate: "",
      source: "manual",
      selected: true,
    };
    setDetectedFoods((prev) => [newItem, ...prev]);
  };

  useEffect(() => {
    if (isAuthenticated) return;
    setModalVisible(false);
    setBatchReviewVisible(false);
    setKitchenwareModalVisible(false);
    setSelectedCatalogKitchenware(null);
  }, [isAuthenticated]);

  const suggestedDate = (days: number) => dateKeyAfterDays(days);

  const presentScanRecognition = async (recognized: DetectedFood[], jobId: string, isActive = () => true) => {
    const canPresent = () => isActive() && review.canPresent(jobId);
    if (!canPresent()) return;
    const accepted = await inventoryMutations.acceptScan.mutateAsync(jobId);
    if (!canPresent()) return;
    if (accepted.items.length) void fetchData();
    const savedIds = new Set(accepted.savedSourceItemIds);
    const reviewed = review.current.current.jobId === jobId ? review.current.current.foods : recognized;
    const remaining = reviewed.filter(item => !savedIds.has(item.id));
    if (accepted.items.length) Alert.alert("识别项目已保存", `${accepted.items.map(item => item.food_name).join("、")}已保存。${remaining.length ? `还有 ${remaining.length} 项需要确认。` : "本次项目已全部保存。"}`, [
      { text: "关闭", style: "cancel" },
      { text: "撤销本次入库", onPress: () => { void inventoryMutations.undoScan.mutateAsync(jobId).then(() => {
        if (!isActive()) return;
        void fetchData();
        Alert.alert("已撤销", "本次已入库食材已撤销。");
      }).catch(error => { if (isActive()) Alert.alert("未能撤销", error instanceof Error ? error.message : "请检查网络后重试"); }); } },
    ]);
    else if (accepted.undoneSourceItemIds.length) Alert.alert("本次入库已撤销", remaining.length ? `还有 ${remaining.length} 项尚未确认。` : "未重新添加已撤销的项目。");
    if (remaining.length) presentRecognition(remaining, true, jobId);
    else if (!recognized.length) presentRecognition([], true);
  };

  const getScanJob = async (jobId: string) => {
    return aiApi.inventoryScan<{ status: string; items?: unknown; error?: string }>(authFetch, jobId);
  };

  const waitForScanJob = async (jobId: string): Promise<DetectedFood[]> => {
    const deadline = Date.now() + 45000;
    while (Date.now() < deadline) {
      const job = await getScanJob(jobId);
      if (job.status === "completed") {
        return normalizeDetectedFoods(job.items, jobId);
      }
      if (job.status === "failed") {
        if (inventoryScanJobStorageKey) {
          await AsyncStorage.removeItem(inventoryScanJobStorageKey);
        }
        setPendingScanJobId(null);
        throw new Error(job.error || "识别失败，请换一张更清晰的图片重试");
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 1500));
    }
    throw new Error("识别仍在后台进行。你可以关闭窗口或退出 App，稍后回到库存页即可继续查看结果。");
  };

  const presentReadyScan = async (items: DetectedFood[], jobId: string, isActive = () => true) => {
    if (reviewOnlyScan.current !== jobId) return presentScanRecognition(items, jobId, isActive);
    if (isActive() && review.canPresent(jobId)) presentRecognition(items, true, jobId, "image");
  };

  const startScanConversation = async (base64: string, imageUri: string, directReview = false, fromCatalog = false) => {
    if (!review.ready || review.value.pending) throw new Error("请先恢复并重试上次入库，再开始新识别");
    if (base64.length > MAX_AI_IMAGE_BASE64_LENGTH) {
      throw new Error("图片文件过大，请裁剪到只保留订单或商品区域后重试。");
    }

    const startOwner = recognitionOwner.current;
    const isActive = () => recognitionOwner.current === startOwner && Boolean(startOwner);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const data = await aiApi.createInventoryScan<{ jobId?: string }>(authFetch, base64, controller.signal);
      if (!data.jobId) throw new Error("AI 识别任务创建失败，请稍后重试");

      if (!isActive()) return;
      reviewOnlyScan.current = directReview ? data.jobId : null;
      if(startOwner){setScanPreview({jobId:data.jobId,owner:startOwner,uri:imageUri});catalogScan.current=fromCatalog?{jobId:data.jobId,owner:startOwner}:null;}
      setPendingScanJobId(data.jobId);
      if (inventoryScanJobStorageKey) {
        await AsyncStorage.setItem(inventoryScanJobStorageKey, directReview ? "review:" + data.jobId : data.jobId);
      }
      if (!isActive()) return;
      setModalVisible(false);
      if (directReview) {
        setScanningReceipt(true);
        try { await presentReadyScan(await waitForScanJob(data.jobId), data.jobId, isActive); }
        finally { if (isActive()) setScanningReceipt(false); }
        return;
      }
      router.push("/ai-assistant", {
        inventory_scan_job_id: data.jobId,
        inventory_scan_image_uri: imageUri,
      });
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new Error("图片上传等待超时，请检查网络后重试。");
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  };

  useEffect(() => {
    if (recipeLibraryOnly || !review.ready) return;
    if (review.value.foods.length || review.value.pending) return;
    setPendingScanJobId(null);
    if (!isAuthenticated || !inventoryScanJobStorageKey) return;
    let active = true;
    const restorePendingScan = async () => {
      const stored = await AsyncStorage.getItem(inventoryScanJobStorageKey);
      if (!stored || !active) return;
      const jobId = stored.startsWith("review:") ? stored.slice(7) : stored;
      reviewOnlyScan.current = stored.startsWith("review:") ? jobId : null;
      setPendingScanJobId(jobId);
      setScanningReceipt(true);
      try {
        const job = await getScanJob(jobId);
        if (!active) return;
        if (job.status === "completed") {
          await presentReadyScan(normalizeDetectedFoods(job.items, jobId), jobId, () => active);
        } else if (job.status === "failed") {
          await AsyncStorage.removeItem(inventoryScanJobStorageKey);
          setPendingScanJobId(null);
          Alert.alert("上次图片识别失败", job.error || "请换一张更清晰的图片重试。");
        } else {
          const recognized = await waitForScanJob(jobId);
          if (active) await presentReadyScan(recognized, jobId, () => active);
        }
      } catch {
        // Keep the job id: a temporary network failure must not discard a recoverable result.
      } finally {
        if (active) setScanningReceipt(false);
      }
    };
    void restorePendingScan();
    return () => { active = false; };
  }, [isAuthenticated, inventoryScanJobStorageKey, recipeLibraryOnly, review.ready]);

  const presentRecognition = (recognized: DetectedFood[], _openManualForm = false, jobId = pendingScanJobId, source = pendingIntakeSource) => {
    if (recognized.length === 0) {
      Alert.alert("暂未识别到食材", "请确认图片清晰、商品名称可见；你也可以改为手动录入。");
      return;
    }
    const prepared = recognized.map((item) => ({
      ...item,
      source: item.source || source,
      expirationDate: item.expirationDate || (item.estimatedExpireDays == null ? "" : suggestedDate(item.estimatedExpireDays)),
    }));
    void review.update({ foods: prepared, batchKey: `inventory-intake-${jobId || Date.now()}`, source, jobId }).catch(() => undefined);
    setModalVisible(false);
    setBatchReviewVisible(true);
  };

  const lookupBarcode = async (rawBarcode: string) => {
    const barcode = rawBarcode.trim();
    if (!/^\d{8,14}$/.test(barcode) || barcodeLookingUp || scannedBarcodesRef.current.has(barcode)) return;
    scannedBarcodesRef.current.add(barcode);
    setBarcodeLookingUp(true);
    try {
      const food = await foodsApi.barcode<{ name: string; category?: string; barcode: string; brands?: string | null }>(barcode);
      const defaults = inferIngredientDefaults(food.name);
      setDetectedFoods((current) => [...current, {
        id: `barcode-${barcode}`,
        foodName: food.name,
        quantity: "",
        suggestedStorageLocation: defaults.storageLocation,
        estimatedExpireDays: defaults.shelfLifeDays,
        expirationDate: "",
        selected: true,
        source: "barcode",
        confidence: 1,
        barcode,
        missingFields: ["到期日期"],
      }]);
      setBarcodeInput("");
    } catch (error) {
      scannedBarcodesRef.current.delete(barcode);
      Alert.alert("条码暂未识别", error instanceof Error ? error.message : "可改为拍照或手动录入");
    } finally {
      setBarcodeLookingUp(false);
    }
  };

  const openBarcodeScanner = async () => {
    if (!review.ready) return;
    if (review.value.pending || review.value.foods.length) {
      setModalVisible(false);
      setBatchReviewVisible(true);
      if (review.value.pending) Alert.alert("请先处理上次入库", "确认上次入库结果后再开始新的录入。");
      return;
    }
    if (Platform.OS !== "web" && !cameraPermission?.granted) {
      const permission = await requestCameraPermission();
      if (!permission.granted) {
        Alert.alert("需要相机权限", "拒绝相机权限后仍可在条码录入页手动输入条码。");
      }
    }
    scannedBarcodesRef.current = new Set();
    await review.update({ foods: [], source: "barcode", batchKey: `inventory-intake-barcode-${Date.now()}`, jobId: null });
    setModalVisible(false);
    setBarcodeScannerVisible(true);
  };

  const handleBarcodeScanned = (result: BarcodeScanningResult) => {
    void lookupBarcode(result.data);
  };

  const openPendingScanResult = async () => {
    if (!pendingScanJobId) return;
    if (review.value.jobId === pendingScanJobId && (review.value.foods.length || review.value.pending)) {
      setBatchReviewVisible(true);
      return;
    }
    setScanningReceipt(true);
    try {
      const job = await getScanJob(pendingScanJobId);
      if (job.status === "completed") {
        await presentReadyScan(normalizeDetectedFoods(job.items, pendingScanJobId), pendingScanJobId);
      } else if (job.status === "failed") {
        if (inventoryScanJobStorageKey) {
          await AsyncStorage.removeItem(inventoryScanJobStorageKey);
        }
        setPendingScanJobId(null);
        Alert.alert("图片识别失败", job.error || "请换一张更清晰的图片重试。");
      } else {
        await presentReadyScan(await waitForScanJob(pendingScanJobId), pendingScanJobId);
      }
    } catch (error) {
      Alert.alert("识别仍在处理中", error instanceof Error ? error.message : "请稍后再查看结果。");
    } finally {
      setScanningReceipt(false);
    }
  };

  const saveDetectedFoods = async () => {
    if (!review.ready || savingDetectedFoods) return;
    const owner = user?.id;
    if (!owner) return;
    const generation = getPrivateStorageGeneration(owner);
    const current = () => recognitionOwner.current === owner && generation === getPrivateStorageGeneration(owner);
    setSavingDetectedFoods(true);
    try {
      const request = review.current.current.pending ?? buildRecognitionIntake(detectedFoods, intakeBatchKey, pendingIntakeSource, review.value.jobId);
      await review.submit(request, async value => {
        await inventoryMutations.bulkIntake.mutateAsync(value);
        if (current() && review.value.jobId && inventoryScanJobStorageKey) {
          const stored = await AsyncStorage.getItem(inventoryScanJobStorageKey);
          if (current() && (stored === review.value.jobId || stored === "review:" + review.value.jobId)) await AsyncStorage.removeItem(inventoryScanJobStorageKey);
        }
      }, current);
      if (!current()) return;
      await Promise.allSettled(request.items.map(item => addInventoryLog({ foodName: item.food_name, action: "add", quantity: item.quantity, storageLocation: item.storage_location }, owner)));
      if (!current()) return;
      setPendingScanJobId(null);
      setBatchReviewVisible(false);
      resumeManualCatalog();
      catalogScan.current=null;setScanPreview(null);
      Alert.alert("已一键批量入库", `已成功将 ${request.items.length} 种食材导入你的保鲜库！`);
    } catch (error) {
      if (!current()) return;
      Alert.alert("入库结果尚未确认", error instanceof Error ? error.message : "请检查网络后重试原请求。");
    } finally {
      if (current()) setSavingDetectedFoods(false);
    }
  };

  const selectFoodPhoto = async (source: "camera" | "library", useAiAssist = false, directReview = false, fromCatalog = false): Promise<void> => {
    try {
      if (source === "camera") {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) {
          Alert.alert("相机权限未开启", "不用开启相机权限，也可以选照片或手动存食材。", [
            { text: "取消", style: "cancel" },
            { text: "从相册选", onPress: () => void selectFoodPhoto("library", useAiAssist, directReview, fromCatalog) },
            { text: "手动录入", onPress: () => modalVisible ? setEntryMode("manual") : openAddModal() },
          ]);
          return;
        }
      }

      const result = source === "camera"
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.45, base64: true })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, quality: 0.45, base64: true });
      const asset = result.assets?.[0];
      if (result.canceled || !asset?.base64) return;

      const imageData = `data:${asset.mimeType || "image/jpeg"};base64,${asset.base64}`;
      // Recognition has its own review flow; do not attach its image to the manual draft.
      if (!useAiAssist) {
        setImageUrl(imageData);
        return;
      }

      setPendingIntakeSource("image");
      setAiAssisting(true);
      await startScanConversation(asset.base64, asset.uri, directReview, fromCatalog);
    } catch (error) {
      Alert.alert("图片识别失败", error instanceof Error ? error.message : "请检查网络或重新拍摄一张清晰的食材照片。");
    } finally {
      setAiAssisting(false);
    }
  };

  const openAiFoodAssist = (direct = false, chooseSource = false) => {
    if (activeHousehold) {
      Alert.alert("请切回个人保鲜库", "家庭食材请先使用手动录入，不会把识别结果写到另一个库存。");
      return;
    }
    if (!review.ready || review.value.pending) {
      setBatchReviewVisible(true);
      Alert.alert("请先处理上次入库", "确认上次入库结果后再开始新的录入。");
      return;
    }
    if (aiAssisting || scanningReceipt) return;
    if (direct && pendingScanJobId) { void openPendingScanResult(); return; }
    // React Native 的 Alert 在 Web 端没有稳定的操作按钮支持；浏览器里直接打开相册选择器。
    if (Platform.OS === "web") {
      void selectFoodPhoto("library", true, direct, chooseSource);
      return;
    }
    if (direct && !chooseSource) { void selectFoodPhoto("camera", true, true); return; }
    Alert.alert("AI 辅助录入", chooseSource ? "拍照识别结果单独确认，本次已选食材会保留，之后继续添加。" : "单个食材、购物清单或订单截图都可以。识别出多项时，你可以逐项确认后批量入库。", [
      { text: "取消", style: "cancel" },
      { text: "相册选择", onPress: () => selectFoodPhoto("library", true, direct, chooseSource) },
      { text: "现在拍照", onPress: () => selectFoodPhoto("camera", true, direct, chooseSource) },
    ]);
  };

  const handleScanReceiptAndBatchAdd = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.6,
        base64: true,
      });

      if (result.canceled || !result.assets?.[0]?.base64) return;

      setPendingIntakeSource("receipt");
      setScanningReceipt(true);
      await startScanConversation(result.assets[0].base64, result.assets[0].uri);
    } catch (error) {
      Alert.alert("图片识别失败", error instanceof Error ? error.message : "小票识别过程出现错误");
    } finally {
      setScanningReceipt(false);
    }
  };

  // Recipe State
  const [activeRecipeCategory, setActiveRecipeCategory] = useState("全部");
  const [recipeLibrary, setRecipeLibrary] = useState<"official" | "personal">("official");
  const activeRecipeLibrary = isAuthenticated ? recipeLibrary : "official";
  const [recipeSearchQuery, setRecipeSearchQuery] = useState("");
  const [visibleRecipeCount, setVisibleRecipeCount] = useState(12);
  const [recommendationItems, setRecommendationItems] = useState<Array<RecipeRecommendationItem<Recipe>>>([]);
  const [recommendationRequestId, setRecommendationRequestId] = useState<string | null>(null);
  const [recommendationVersion, setRecommendationVersion] = useState("");
  const [recommendationTotal, setRecommendationTotal] = useState(0);
  const [recommendationCursor, setRecommendationCursor] = useState<string | null>(null);
  const [prefetchedRecommendationPage, setPrefetchedRecommendationPage] = useState<RecipeRecommendationPage<Recipe> | null>(null);
  const [loadingRecommendations, setLoadingRecommendations] = useState(false);
  const [recommendationKey, setRecommendationKey] = useState("");
  const [recommendationFailed, setRecommendationFailed] = useState(false);
  const currentRecommendationKey = JSON.stringify([user?.id, activeRecipeCategory, activeRecipeLibrary, cookTimeLimit, matchStatusFilter, recipeSearchQuery.trim()]);
  const recommendationKeyRef = useRef(currentRecommendationKey);
  recommendationKeyRef.current = currentRecommendationKey;
  const currentRecommendations = isAuthenticated && recommendationKey === currentRecommendationKey ? recommendationItems : [];

  const [favoriteSnapshot, setFavoriteSnapshot] = useState<{ owner: number; ids: Set<number> } | null>(null);
  const favoriteOwner = useRef(user?.id);
  favoriteOwner.current = user?.id;
  const [favoriteBusy, setFavoriteBusy] = useState<number | null>(null);
  const favoriteMutationRef = useRef(false);
  const [favoriteNotice, setFavoriteNotice] = useState("");
  const [expandedRecipe, setExpandedRecipe] = useState<number | null>(null);
  const [recipeRefreshVersion, setRecipeRefreshVersion] = useState(0);
  useEffect(() => { if (!favoriteNotice) return; const timer=setTimeout(()=>setFavoriteNotice(""),2200); return ()=>clearTimeout(timer); }, [favoriteNotice]);
  const favoriteIds = isAuthenticated && favoriteSnapshot?.owner === user?.id ? favoriteSnapshot?.ids : undefined;

  useEffect(() => {
    if (!recipeLibraryOnly || !focused || !isAuthenticated || user?.id == null) {
      if (!isAuthenticated) { setFavoriteSnapshot(null); setFavoriteNotice(""); }
      return;
    }
    let current = true;
    const owner = user.id;
    void requestJson<Array<{id: number}>>(authFetch, "/api/v1/recipes/favorites", { cache: "no-store" })
      .then(rows => { if (current && favoriteOwner.current === owner) setFavoriteSnapshot({ owner, ids: new Set(rows.map(row => row.id)) }); })
      .catch(() => { if (current && favoriteOwner.current === owner) setFavoriteSnapshot(null); });
    return () => { current = false; };
  }, [authFetch, focused, isAuthenticated, recipeLibraryOnly, recipeRefreshVersion, user?.id]);

  const toggleBrowseFavorite = async (recipe: Recipe) => {
    if (!isAuthenticated || user?.id == null) {
      router.push("/login", { returnTo: { pathname: "/recipe-detail", params: { id: recipe.id, pendingAction: "favorite" } } });
      return;
    }
    if (favoriteMutationRef.current) return;
    favoriteMutationRef.current = true;
    setFavoriteBusy(recipe.id);
    setFavoriteNotice("");
    const owner = user.id;
    try {
      const state = await requestJson<{is_favorited: boolean}>(authFetch, `/api/v1/recipes/${recipe.id}/favorite`, { cache: "no-store" });
      if (favoriteOwner.current !== owner) return;
      if (state.is_favorited) await recipesApi.unfavorite(authFetch, recipe.id);
      else await recipesApi.favorite(authFetch, recipe.id);
      if (favoriteOwner.current !== owner) return;
      setFavoriteSnapshot(previous => {
        if (!previous || previous.owner !== owner) return previous;
        const ids = new Set(previous.ids);
        if (state.is_favorited) ids.delete(recipe.id); else ids.add(recipe.id);
        return { owner, ids };
      });
      setRecipeRefreshVersion(value => value + 1);
      setFavoriteNotice(state.is_favorited ? "已取消收藏" : "已收藏");
    } catch {
      if (favoriteOwner.current === owner) setFavoriteNotice("收藏操作未完成，请重试。");
    } finally {
      favoriteMutationRef.current = false;
      setFavoriteBusy(null);
    }
  };

  useEffect(() => {
    setVisibleRecipeCount(12);
    setExpandedRecipe(null);
  }, [activeRecipeCategory, activeRecipeLibrary, cookTimeLimit, matchStatusFilter, recipeSearchQuery]);

  useEffect(() => {
    if (!recipeLibraryOnly || !focused) return;
    const timer = setTimeout(() => {
      void reloadRecipes({
        category: activeRecipeCategory === "全部" || activeRecipeCategory === "冰箱可做"
          ? undefined
          : activeRecipeCategory,
        search: recipeSearchQuery,
        maxCookTime: cookTimeLimit,
        scope: activeRecipeLibrary,
      });
    }, 300);
    return () => clearTimeout(timer);
  }, [activeRecipeCategory, activeRecipeLibrary, cookTimeLimit, focused, isAuthenticated, recipeLibraryOnly, recipeSearchQuery, recipeRefreshVersion, reloadRecipes]);

  useEffect(() => {
    if (!recipeLibraryOnly || !focused) return;
    if (!isAuthenticated) {
      setLoadingRecommendations(false);
      setRecommendationItems([]);
      setRecommendationKey("");
      setRecommendationFailed(false);
      setRecommendationRequestId(null);
      setRecommendationCursor(null);
      setPrefetchedRecommendationPage(null);
      setRecommendationTotal(0);
      return;
    }
    let active = true;
    setLoadingRecommendations(true);
    setRecommendationFailed(false);
    const timer = setTimeout(() => {
      void recommendationsApi.recipes<Recipe>(authFetch, {
        surface: "inventory",
        category: activeRecipeCategory === "全部" ? undefined : activeRecipeCategory,
        search: recipeSearchQuery.trim() || undefined,
        maxCookTime: cookTimeLimit || undefined,
        matchStatus: matchStatusFilter === "完全可做" ? "full"
          : matchStatusFilter === "缺1-2样" ? "missing_few"
            : matchStatusFilter === "优先临期" ? "expiring" : "all",
        pageSize: 24,
      }).then((page) => {
        if (!active) return;
        setRecommendationKey(currentRecommendationKey);
        setRecommendationItems(page.items);
        setRecommendationRequestId(page.requestId);
        setRecommendationVersion(page.scoringVersion);
        setRecommendationCursor(page.nextCursor);
        setRecommendationTotal(page.total);
        setPrefetchedRecommendationPage(null);
        if (page.nextCursor) {
          void recommendationsApi.recipes<Recipe>(authFetch, {
            surface: "inventory", pageSize: 24, cursor: page.nextCursor,
          }).then((nextPage) => {
            if (active) setPrefetchedRecommendationPage(nextPage);
          }).catch(() => undefined);
        }
        void Promise.all(page.items.map((item) => recommendationsApi.event(authFetch, {
          requestId: page.requestId,
          recipeId: item.recipeId,
          eventType: "exposure",
          scoringVersion: page.scoringVersion,
          surface: "inventory",
          idempotencyKey: `inventory-exposure-${page.requestId}-${item.recipeId}`,
        }).catch(() => undefined)));
      }).catch((error) => {
        console.warn("Unified recipe recommendations unavailable", error);
        if (active) { setRecommendationItems([]); setRecommendationKey(currentRecommendationKey); setRecommendationFailed(true); setRecommendationCursor(null); setPrefetchedRecommendationPage(null); }
      }).finally(() => {
        if (active) setLoadingRecommendations(false);
      });
    }, 300);
    return () => { active = false; clearTimeout(timer); };
  }, [activeRecipeCategory, activeRecipeLibrary, authFetch, cookTimeLimit, focused, isAuthenticated, matchStatusFilter, recipeLibraryOnly, recipeSearchQuery, recipeRefreshVersion]);

  const inventoryCategories = ["全部", "家庭共享", "蔬菜", "肉食", "水果", "乳制品", "粮油干货"];
  const recipeCategories = ["全部", "减脂", "增肌", "营养餐单", "快手菜"];

  useFocusEffect(
    useCallback(() => {
      fetchData();
    }, [fetchData])
  );

  const openAddModal = useCallback(() => {
    if (!isAuthenticated) {
      Alert.alert("登录后录入食材", "登录后才能保存和管理你的食材。", [
        { text: "取消", style: "cancel" },
        { text: "去登录", onPress: () => router.push("/login", { returnTo: { pathname: "/inventory", params: { action: "add" } } }) },
      ]);
      return;
    }
    setEditingItem(null);
    setFoodName("");
    setCategory("蔬菜");
    setCategoryMenuOpen(false);
    setQuantity("");
    setExpirationDate(dateKeyAfterDays(5));
    setStorageLocation("冷藏");
    setImageUrl("");
    setEntryMode("manual");
    setModalVisible(true);
  }, [isAuthenticated, router]);

  useEffect(() => {
    if (recipeLibraryOnly || action !== "add") return;
    openAddModal();
    router.setParams({ action: undefined, segment: "inventory" });
  }, [action, openAddModal, recipeLibraryOnly]);

  const photoActionHandled = useRef(false);
  useEffect(() => {
    if (action !== "photo") { photoActionHandled.current = false; return; }
    if (recipeLibraryOnly || !isAuthenticated || !review.ready || photoActionHandled.current) return;
    photoActionHandled.current = true;
    router.setParams({ segment: "inventory" }, ["action"]);
    openAiFoodAssist(true);
  }, [action, isAuthenticated, recipeLibraryOnly, review.ready, router, openAiFoodAssist]);

  const openEditModal = (item: InventoryItem) => {
    setEditingItem(item);
    setFoodName(item.food_name);
    setCategory(item.category);
    setCategoryMenuOpen(false);
    setQuantity(item.quantity);
    setExpirationDate(item.expiration_date);
    setStorageLocation(item.storage_location);
    setImageUrl(item.image_url || "");
    setEntryMode("manual");
    setModalVisible(true);
  };

  const handleSaveItem = async () => {
    if (!isAuthenticated) {
      setModalVisible(false);
      Alert.alert("请先登录", "登录后才能将食材保存到食材库。", [
        { text: "取消", style: "cancel" },
        { text: "去登录", onPress: () => router.push("/login") },
      ]);
      return;
    }
    if (!foodName.trim()) {
      Alert.alert("提示", "请输入食材名称");
      return;
    }
    try {
      setSaving(true);
      const payload = {
        food_name: foodName,
        category,
        quantity: quantity.trim() || "数量未知",
        expiration_date: expirationDate,
        storage_location: storageLocation as StorageLocation,
        image_url: imageUrl.trim() || null,
        ...(!activeHousehold ? quantityFields(quantity) : {}),
        ...(editingItem?.version ? { version: editingItem.version } : {}),
      };

      if (editingItem) {
        const patch = buildSavedInventoryPatch(editingItem, {
          foodName, category, quantity, expirationDate, storageLocation: storageLocation as StorageLocation, imageUrl,
        }, !!activeHousehold);
        if (patch) {
          if (activeHousehold) {
            await householdApi.inventoryUpdate(authFetch, activeHousehold.id, editingItem.id, patch);
            await loadFamilyInventory();
          } else {
            await inventoryMutations.updateInventory.mutateAsync({ id: editingItem.id, input: patch });
            await addInventoryLog({ foodName: payload.food_name, action: "edit", quantity: payload.quantity, storageLocation: payload.storage_location }, user?.id);
          }
        }
      } else if (activeHousehold) {
        await householdApi.inventoryCreate(authFetch, activeHousehold.id, payload);
        await loadFamilyInventory();
      } else {
        await inventoryMutations.createInventory.mutateAsync(payload);
        await addInventoryLog({ foodName: payload.food_name, action: "add", quantity: payload.quantity, storageLocation: payload.storage_location }, user?.id);
      }
      if (!editingItem && pendingScanJobId) {
        if (inventoryScanJobStorageKey) {
          await AsyncStorage.removeItem(inventoryScanJobStorageKey);
        }
        setPendingScanJobId(null);
      }
      setModalVisible(false);
    } catch (e) {
      Alert.alert("保存失败", e instanceof Error ? e.message : "网络异常，请重试");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteItem = (id: number) => {
    Alert.alert("确认删除", "确定要移除该食材吗？", [
      { text: "取消", style: "cancel" },
      {
        text: "删除",
        style: "destructive",
        onPress: async () => {
          try {
            if (activeHousehold) {
              await householdApi.inventoryRemove(authFetch, activeHousehold.id, id, items.find(item => item.id === id)?.version ?? 0);
              await loadFamilyInventory();
            } else {
              await inventoryMutations.removeInventory.mutateAsync(id);
            }
            setModalVisible(false);
            setEditingItem(null);
          } catch (e) {
            Alert.alert("移除失败", e instanceof Error ? e.message : "请刷新后重试");
          }
        },
      },
    ]);
  };

  const getStorageLocationAtPoint = useCallback((pageX: number, pageY: number) => {
    return new Promise<StorageLocation | null>((resolve) => {
      const folders = Object.entries(storageFolderRefs.current) as Array<[StorageLocation, View | null]>;
      const measurableFolders = folders.filter(([, folder]) => folder);
      if (measurableFolders.length === 0) {
        resolve(null);
        return;
      }

      let remaining = measurableFolders.length;
      let destination: StorageLocation | null = null;
      measurableFolders.forEach(([location, folder]) => {
        folder?.measureInWindow((x, y, width, height) => {
          if (pageX >= x && pageX <= x + width && pageY >= y && pageY <= y + height) {
            destination = location;
          }
          remaining -= 1;
          if (remaining === 0) resolve(destination);
        });
      });
    });
  }, []);

  const moveItemToStorage = useCallback(async (item: InventoryItem, storageLocation: StorageLocation) => {
    if (item.storage_location === storageLocation) return;

    const previousLocation = item.storage_location;
    setItems((currentItems) =>
      currentItems.map((currentItem) =>
        currentItem.id === item.id ? { ...currentItem, storage_location: storageLocation } : currentItem,
      ),
    );

    try {
      if (activeHousehold) {
        await householdApi.inventoryUpdate(authFetch, activeHousehold.id, item.id, { storage_location: storageLocation,version: item.version });
        await loadFamilyInventory();
      } else {
        await inventoryMutations.updateInventory.mutateAsync({ id: item.id, input: { storage_location: storageLocation } });
      }
    } catch (error) {
      setItems((currentItems) =>
        currentItems.map((currentItem) =>
          currentItem.id === item.id ? { ...currentItem, storage_location: previousLocation } : currentItem,
        ),
      );
      Alert.alert("移动失败", error instanceof Error ? error.message : "未能更新食材的存放位置，请稍后重试。");
    }
  }, [activeHousehold, authFetch, loadFamilyInventory]);

  const handleItemDrop = useCallback(async (item: InventoryItem, pageX: number, pageY: number) => {
    const destination = await getStorageLocationAtPoint(pageX, pageY);
    longPressedItemId.current = null;
    setDraggedItemId(null);
    dragPan.setValue({ x: 0, y: 0 });
    if (destination) await moveItemToStorage(item, destination);
  }, [dragPan, getStorageLocationAtPoint, moveItemToStorage]);

  const handleItemLongPress = (itemId: number) => {
    longPressedItemId.current = itemId;
    setDraggedItemId(itemId);
    void Haptics.selectionAsync();
  };

  const createItemPanResponder = (item: InventoryItem) => PanResponder.create({
    // 长按已进入拖拽态时，优先由卡片接管手势，避免 ScrollView 抢走上下滑动。
    onMoveShouldSetPanResponderCapture: () => longPressedItemId.current === item.id,
    onMoveShouldSetPanResponder: (_event, gesture) =>
      longPressedItemId.current===item.id && (Math.abs(gesture.dx) > 5 || Math.abs(gesture.dy) > 5),
    onPanResponderGrant: () => {
      dragPan.setValue({ x: 0, y: 0 });
      setDraggedItemId(item.id);
    },
    onPanResponderMove: Animated.event(
      [null, { dx: dragPan.x, dy: dragPan.y }],
      { useNativeDriver: false },
    ),
    onPanResponderRelease: (_event, gesture) => {
      void handleItemDrop(item, gesture.moveX, gesture.moveY);
    },
    onPanResponderTerminate: () => {
      longPressedItemId.current = null;
      setDraggedItemId(null);
      dragPan.setValue({ x: 0, y: 0 });
    },
  });

  const handleMaintainKitchenware = async (item: KitchenwareItem) => {
    try {
      await inventoryMutations.maintainKitchenware.mutateAsync(item.id);
      Alert.alert("保养完成", `已更新【${item.name}】的保养记录。`);
    } catch {
      Alert.alert("更新失败", "网络异常，请稍后重试");
    }
  };

  const handleDeleteKitchenware = (item: KitchenwareItem) => {
    Alert.alert("移除厨具", `确定要移除【${item.name}】吗？`, [
      { text: "取消", style: "cancel" },
      {
        text: "移除",
        style: "destructive",
        onPress: async () => {
          try {
            await inventoryMutations.removeKitchenware.mutateAsync(item.id);
          } catch {
            Alert.alert("移除失败", "请稍后重试");
          }
        },
      },
    ]);
  };

  // Status helper for inventory items
  const getStatusBadge = (expDate: string) => {
    const diffDays = daysUntilDateKey(expDate);

    if (diffDays === null) {
      return { text: "日期异常", bg: "bg-copy-muted/15", color: "text-copy-muted" };
    } else if (diffDays < 0) {
      return { text: "已过期", bg: "bg-critical/15", color: "text-critical" };
    } else if (diffDays <= 3) {
      return { text: `临期 ${diffDays}天`, bg: "bg-warm/15", color: "text-warm" };
    } else {
      return { text: `新鲜 ${diffDays}天`, bg: "bg-brand/15", color: "text-brand" };
    }
  };

  const filteredItems = pantryVisible(filterInventoryItems(items, activeInventoryCategory),pantrySearch,freshnessFilter);
  const expiredItemsForCleanup = getExpiredItems();
  const expiringFoods = getExpiringItems(items).map(item => item.food_name);

  // Catalog scope and pagination remain authoritative; the recommendation service verifies quantity-sensitive filters.
  const quantityFilter = matchStatusFilter !== "全部";
  const recipeSearch = recipeSearchQuery.trim().toLocaleLowerCase();
  const catalogCandidates = recipes.filter(recipe => !recipeSearch || [recipe.title, recipe.description, ...(recipe.tags ?? []), ...(recipe.ingredients ?? []).map(ingredient => ingredient.name)].some(value => value?.toLocaleLowerCase().includes(recipeSearch)));
  const catalogFiltered = filterAndRankRecipes(catalogCandidates, items, activeRecipeCategory, "", cookTimeLimit, "全部");
  const filteredRecipes = quantityFilter ? catalogFiltered.filter(recipe => {
    const rec = currentRecommendations.find(item => item.recipeId === recipe.id);
    if (!rec || !Array.isArray(rec.features.uncertainIngredients) || rec.degraded.includes("inventory_quantity_unknown")) return false;
    if (matchStatusFilter === "完全可做") return rec.features.uncertainIngredients.length === 0 && rec.features.inventoryCoverage === 100;
    if (matchStatusFilter === "缺1-2样") return rec.features.uncertainIngredients.length === 0 && rec.features.missingIngredients.length >= 1 && rec.features.missingIngredients.length <= 2;
    return rec.features.expiringIngredients.length > 0;
  }) : catalogFiltered;
  const moreRecommendationPages = quantityFilter && isAuthenticated && recommendationKey === currentRecommendationKey && Boolean(recommendationCursor);
  const recipeListBusy = loadingRecipes || (quantityFilter && isAuthenticated && recommendationKey !== currentRecommendationKey);
  const recipeListUnavailable = recipesUnavailable || (quantityFilter && isAuthenticated && recommendationFailed);
  const moreRecipePages = (!quantityFilter || isAuthenticated) && (hasMoreRecipePages || moreRecommendationPages);
  const filteredKitchenware = filterKitchenware(kitchenware, activeKitchenwareCategory);
  const visibleRecipes = filteredRecipes.slice(0, visibleRecipeCount);
  const hasMoreVisibleRecipes = visibleRecipeCount < filteredRecipes.length;

  const handleShowMoreRecipes = async () => {
    if (!hasMoreVisibleRecipes && hasMoreRecipePages) await loadMoreRecipes();
    if (!hasMoreVisibleRecipes && moreRecommendationPages && recommendationCursor && !loadingRecommendations) {
      const cursor = recommendationCursor; const key = currentRecommendationKey;
      setLoadingRecommendations(true);
      try {
        const page = await recommendationsApi.recipes<Recipe>(authFetch, { surface: "inventory", pageSize: 24, cursor });
        if (key === recommendationKeyRef.current) {
          setRecommendationItems(prev => appendUniqueItemsByKey(prev, page.items, item => item.recipeId));
          setRecommendationCursor(page.nextCursor); setPrefetchedRecommendationPage(null);
        }
      } catch { if (key === recommendationKeyRef.current) setRecipeRefreshVersion(value => value + 1); } finally { if (key === recommendationKeyRef.current) setLoadingRecommendations(false); }
    }
    setVisibleRecipeCount((count) => count + 12);
  };

  const personalCatalog = !editingItem && !activeHousehold && entryMode === "manual";
  const quickIntake = false;
  const pantryTabs = activeSegment !== "recipes" ? (<InventorySegmentTabs
            active={activeSegment}
            counts={{ inventory: items.length, kitchenware: kitchenware.length }}
            signedIn={isAuthenticated}
            hideDockAdd={activeSegment === "inventory" && isAuthenticated && !activeHousehold}
            onHistory={openHistoryModal}
            trailing={activeSegment==="inventory"&&isAuthenticated?<View className="ml-auto flex-row items-center gap-1"><TouchableOpacity accessibilityLabel="到期优先" accessibilityState={{selected:!groupByStorage}} onPress={()=>setGroupByStorage(false)} className={!groupByStorage?"min-h-10 justify-center rounded-full border border-brand bg-brand-soft px-2":"min-h-10 justify-center rounded-full border border-line bg-kitchen-paper px-2"}><Text className="text-[11px] font-bold text-ink">到期优先</Text></TouchableOpacity><TouchableOpacity accessibilityLabel="按位置分组" accessibilityState={{selected:groupByStorage}} onPress={()=>setGroupByStorage(true)} className={groupByStorage?"min-h-10 justify-center rounded-full border border-brand bg-brand-soft px-2":"min-h-10 justify-center rounded-full border border-line bg-kitchen-paper px-2"}><Text className="text-[11px] font-bold text-ink">按位置分组</Text></TouchableOpacity></View>:undefined}
            onChange={setActiveSegment}
            onAdd={() => {
              if (activeSegment === "inventory") openAddModal();
              else if (isAuthenticated) openKitchenwareModal();
              else router.push("/login", { returnTo: { pathname: "/inventory", params: { segment: "kitchenware" } } });
            }}
          />) : null;
  return (
    <Screen safeAreaEdges={embedded ? ["left", "right"] : ["top", "left", "right"]}>
      {recipeLibraryOnly ? (!embedded && (
        <View className="border-b border-line bg-canvas" />
      )) : <KitchenHeader active="inventory" onSegment={setActiveSegment} />}
      <ScrollView
        ref={scrollRef}
        accessibilityLabel={recipeLibraryOnly ? "食谱列表" : undefined}
        onScroll={recipeLibraryOnly ? event => { recipeScrollOffset.current = event.nativeEvent.contentOffset.y; } : undefined}
        onScrollBeginDrag={recipeLibraryOnly ? () => { recipeReturnOffset.current = null; } : undefined}
        scrollEventThrottle={recipeLibraryOnly ? 16 : undefined}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: insets.bottom + 140 }}
        refreshControl={<RefreshControl
          refreshing={refreshing}
          onRefresh={() => {
            if (refreshInFlight.current) return;
            refreshInFlight.current = true;
            setRefreshing(true);
            void Promise.allSettled([fetchData(), refreshHouseholds()]).finally(() => {
              refreshInFlight.current = false;
              setRefreshing(false);
            });
          }}
          tintColor={colors.brand}
          colors={[colors.brand]}
        />}
        className="bg-canvas"
      >
        {activeSegment !== "inventory" || !isAuthenticated ? pantryTabs : null}

        {sectionErrors[activeSegment] && !(activeSegment === "inventory" && inventoryUnavailable) && !(activeSegment === "recipes" && recipesUnavailable) ? (
          <TouchableOpacity
            onPress={() => void fetchData()}
            className="mx-5 mt-3 rounded-2xl border border-warm/30 bg-warm-soft p-3"
          >
            <Text className="text-xs font-bold text-warm">{sectionErrors[activeSegment]} · 点击重试</Text>
          </TouchableOpacity>
        ) : null}

        {/* CONTENT SEGMENT 1: INVENTORY */}
        {activeSegment === "inventory" && (
          <View className="flex-1">
            {!isAuthenticated ? (
              <View className="flex-1 items-center justify-center p-6">
                <View className="w-20 h-20 bg-brand/10 rounded-full items-center justify-center mb-4">
                  <FontAwesome6 name="basket-shopping" size={32} colorClassName="accent-brand" />
                </View>
                <Text className="text-xl font-bold text-ink">解锁智能食材保鲜库</Text>
                <Text className="text-sm text-copy-muted text-center mt-2 mb-6">
                  登录后可随时记录冰箱食材、自动临期提醒并智能生成美味菜单。
                </Text>
                <View>
                  <TouchableOpacity
                    onPress={() => router.push("/login", { returnTo: { pathname: "/inventory", params: { action: "add" } } })}
                    className="bg-brand-fill px-6 py-3 rounded-2xl shadow-sm active:opacity-90"
                  >
                    <Text className="text-sm font-bold text-white">登录并添加食材</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ) : (
              <>
                <View className="mx-4 mb-2 flex-row items-center gap-2">
                  <View className="min-h-10 min-w-0 flex-1 flex-row items-center gap-2"><FontAwesome6 name="house" size={13} colorClassName="accent-brand"/><Text numberOfLines={1} className="flex-1 text-xs font-bold text-ink">{activeHousehold?activeHousehold.name:"个人保鲜库"}</Text></View><TouchableOpacity onPress={openHistoryModal} accessibilityRole="button" accessibilityLabel="操作历史" className="min-h-10 flex-row items-center gap-1.5 rounded-full border border-line bg-kitchen-paper px-3"><FontAwesome6 name="clock-rotate-left" size={13} colorClassName="accent-brand"/><Text className="text-xs font-bold text-ink">历史</Text></TouchableOpacity>
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel="打开库存周报" onPress={()=>router.push("/inventory-insights")} className="min-h-11 flex-row items-center gap-1.5 rounded-full border border-line bg-kitchen-paper px-3"><FontAwesome6 name="chart-line" size={13} colorClassName="accent-brand"/><Text className="text-xs font-bold text-ink">周报</Text></TouchableOpacity>
                </View>
                <View className="mx-4 mb-3 min-h-11 flex-row items-center gap-2 rounded-full border border-line bg-kitchen-paper px-3.5"><FontAwesome6 name="magnifying-glass" size={15} colorClassName="accent-copy-muted"/><TextInput accessibilityLabel="搜索库存食材" value={pantrySearch} onChangeText={setPantrySearch} placeholder="搜索食材、分类或位置" className="min-w-0 flex-1 py-2 text-sm text-ink" returnKeyType="search"/>{pantrySearch.length>0&&<TouchableOpacity accessibilityLabel="清空库存搜索" onPress={()=>setPantrySearch("")} className="p-2"><FontAwesome6 name="circle-xmark" size={14} colorClassName="accent-copy-muted"/></TouchableOpacity>}</View>
                {!loadingItems&&!inventoryUnavailable&&<PantryOverview items={items} filter={freshnessFilter} onFilter={setFreshnessFilter} onClear={handleBatchClearExpired} clearing={clearingExpired} hasRecipe={expiringFoods.length>0||items.some(i=>i.is_available&&getInventoryStatus(i).freshness!=="expired")} onRecipe={()=>router.push({pathname:"/ai-assistant",params:expiringFoods.length?{prefill_food:expiringFoods[0],prompt:"保鲜库里的"+expiringFoods.join("、")+"即将到期，帮我优先用这些食材搭配今晚的餐单。"}:{prompt:"帮我用保鲜库现有食材搭配一份晚餐食谱"}})}/>}
                {(pendingScanJobId || scanningReceipt) && (
                  <TouchableOpacity accessibilityRole="button" disabled={scanningReceipt} onPress={openPendingScanResult}
                    className="mx-4 min-h-11 flex-row items-center gap-2 px-2">
                    <FontAwesome6 name="receipt" size={14} colorClassName="accent-brand" />
                    <Text className="flex-1 text-sm font-semibold text-brand">{scanningReceipt ? "正在识别…" : "查看上次识别结果"}</Text>
                    <FontAwesome6 name="chevron-right" size={10} colorClassName="accent-brand" />
                  </TouchableOpacity>
                )}
                {!activeHousehold && <View className="mx-4 mb-2"><FoodIntakeActions onManual={openAddModal} onPhoto={() => openAiFoodAssist(true)} photoBusy={aiAssisting || !review.ready} /></View>}
                {pantryTabs}

                <InventoryFilters category={activeInventoryCategory} onChange={setActiveInventoryCategory} />

                <View className="px-4">
                  {loadingItems ? (
                    <View className="py-16 items-center">
                      <ActivityIndicator size="large" colorClassName="accent-brand" />
                    </View>
                  ) : inventoryUnavailable || filteredItems.length === 0 ? (
                    <BrowseEmptyState kind="inventory" unavailable={inventoryUnavailable} hasItems={items.length > 0}
                      onRetry={() => void retryInventory()} onPrimary={openAddModal} hideEmptyAdd={!activeHousehold}
                      onReset={() => {setActiveInventoryCategory("全部");setPantrySearch("");setFreshnessFilter("all");}} />
                  ) : (
                    !groupByStorage ? <View>{filteredItems.map(item=><PantryCard key={item.id} item={item} onEdit={()=>openEditModal(item)} onOutcome={()=>void handleQuickConsumeItem(item)} highlight={Number(highlightItemId)===item.id}/>)}</View> : (
                    <View>
                      <Text className="mb-2 text-xs text-copy-muted">长按食材可拖动到其他存放区</Text>
                      {buildInventoryStorageGroups(filteredItems).map(group=>{
                        if(group.items.length===0&&(activeInventoryCategory!=="全部"||group.key==="位置待确认"||pantrySearch||freshnessFilter!=="all"))return null;
                        return <View key={group.key} ref={node=>{if(group.key!=="位置待确认")storageFolderRefs.current[group.key as StorageLocation]=node;}} className="mb-3 rounded-[20px] border border-line bg-canvas px-2.5 py-2">
                          <View className="mb-2 flex-row items-center justify-between gap-2 px-1"><View className="flex-1 flex-row items-center gap-2"><View className={"h-9 w-9 items-center justify-center rounded-xl "+group.iconBg}><FontAwesome6 name={group.icon as any} size={14} colorClassName={group.iconColorClass}/></View><View><Text className="text-sm font-bold text-ink">{group.title}</Text><Text className="text-[11px] text-copy-muted">{group.items.length} 项</Text></View></View>{group.key!=="位置待确认"&&<TouchableOpacity accessibilityLabel={"存入"+group.key+"食材"} onPress={()=>{setStorageLocation(group.key);openAddModal();}} className="h-11 w-11 items-center justify-center"><View className="h-8 w-8 items-center justify-center rounded-full bg-brand-fill"><FontAwesome6 name="plus" size={12} colorClassName="accent-on-brand"/></View></TouchableOpacity>}</View>
                          {group.items.length===0?<View className="rounded-xl border border-dashed border-line p-4"><Text className="text-center text-xs text-copy-muted">暂无食材，可拖入或添加</Text></View>:group.items.map(item=><Animated.View key={item.id} {...createItemPanResponder(item).panHandlers} style={draggedItemId===item.id?{zIndex:30,elevation:30,opacity:0.92,transform:dragPan.getTranslateTransform()}:undefined}><PantryCard item={item} onEdit={()=>{if(longPressedItemId.current===item.id){longPressedItemId.current=null;setDraggedItemId(null);return;}openEditModal(item);}} onLongPress={()=>handleItemLongPress(item.id)} onOutcome={()=>void handleQuickConsumeItem(item)} highlight={Number(highlightItemId)===item.id}/></Animated.View>)}
                        </View>;
                      })}
                    </View>)
                  )}
                </View>
              </>
            )}
          </View>
        )}
        {activeSegment === "recipes" && (
          <View className="flex-1">
            <TouchableOpacity accessibilityRole="button" onPress={() => router.push(isAuthenticated ? "/recipe-import" : "/login")} className="mx-4 mt-2 min-h-10 self-end justify-center rounded-full bg-brand-fill px-3 py-2"><Text className="text-xs font-bold text-on-brand">智能导入</Text></TouchableOpacity>
            <RecipeBrowseControls
              scope={activeRecipeLibrary} onScope={setRecipeLibrary} canViewPersonal={isAuthenticated}
              onLogin={() => router.push("/login", { returnTo: { pathname: "/recipes" } })}
              onFavorites={() => { recipeReturnOffset.current = recipeScrollOffset.current; if (isAuthenticated) router.push("/favorites"); else router.push("/login", { returnTo: { pathname: "/favorites" } }); }}
              favoriteCount={favoriteIds?.size}
              search={recipeSearchQuery} onSearch={setRecipeSearchQuery}
              category={activeRecipeCategory} onCategory={setActiveRecipeCategory}
              time={cookTimeLimit} onTime={setCookTimeLimit}
              match={matchStatusFilter} onMatch={value => {if (!isAuthenticated && value !== "全部") router.push("/login", { returnTo: { pathname: "/recipes" } }); else setMatchStatusFilter(value);}}
            />
            <View className="mx-4 mb-1 flex-row items-center justify-between gap-2">
              <Text className="flex-1 text-xs text-copy-muted">{recipeListBusy ? "正在加载食谱…" : recipeListUnavailable ? "食谱暂未加载" : `已找到 ${filteredRecipes.length} 道${activeRecipeLibrary === "personal" ? "个人" : "官方"}食谱${moreRecipePages ? " · 还可继续加载" : ""}`}</Text>
              <TouchableOpacity accessibilityLabel="刷新食谱" className="min-h-8 flex-row items-center gap-1 px-2" onPress={() => {setRecipeRefreshVersion(value => value + 1); void retryRecipes();}}>
                <FontAwesome6 name="rotate-right" size={12} colorClassName="accent-copy-muted"/><Text className="text-xs text-copy-muted">刷新</Text>
              </TouchableOpacity>
            </View>
            {!!favoriteNotice && <Text accessibilityLiveRegion="polite" className="mx-4 mb-2 text-xs text-brand">{favoriteNotice}</Text>}
            {/* Food journal: editorial recipe list */}
            <View className="px-4 pb-4 pt-1">
              {recipeListBusy ? (
                <View className="py-16 items-center">
                  <ActivityIndicator size="large" colorClassName="accent-brand" />
                </View>
              ) : recipeListUnavailable || filteredRecipes.length === 0 ? (
                <BrowseEmptyState kind="recipes" unavailable={recipeListUnavailable}
                  hasMore={moreRecipePages} loadingMore={loadingMoreRecipes}
                  hasFilters={Boolean(recipeSearchQuery.trim() || cookTimeLimit || activeRecipeCategory !== "全部" || matchStatusFilter !== "全部")}
                  personal={activeRecipeLibrary === "personal"} onRetry={() => {setRecipeRefreshVersion(v=>v+1);void retryRecipes();}}
                  onPrimary={() => void handleShowMoreRecipes()} onReset={() => {
                    setRecipeSearchQuery("");
                    setActiveRecipeCategory("全部");
                    setCookTimeLimit(0);
                    setMatchStatusFilter("全部");
                  }} />
              ) : (
                <View className="gap-3">
                  {visibleRecipes.map((recipe, index) => {
                    const localAnalysis = analyzeRecipeInventoryMatch(recipe, items, { healthProfile, kitchenware });
                    const recommendation = currentRecommendations.find((item) => item.recipeId === recipe.id);
                    const uncertainQuantity = !recommendation || !Array.isArray(recommendation.features.uncertainIngredients) || !!recommendation.features.uncertainIngredients?.length
                      || recommendation.degraded.includes("inventory_quantity_unknown");
                    const analysis = recommendation ? { ...localAnalysis,
                      matchedIngredients: recommendation.features.matchedIngredients,
                      missingIngredients: recommendation.features.missingIngredients,
                      expiringIngredients: recommendation.features.expiringIngredients,
                      coveragePercent: recommendation.features.inventoryCoverage,
                      matchStatus: !uncertainQuantity && recommendation.features.inventoryCoverage === 100 ? "full" as const : "partial" as const,
                      availableSubstitutes: [],
                    } : localAnalysis;
                    const expiringMatch = analysis.expiringIngredients[0];

                    const featured = index === 0 && activeRecipeLibrary === "official" && activeRecipeCategory === "全部"
                      && !recipeSearchQuery.trim() && !cookTimeLimit && matchStatusFilter === "全部";
                    const favorite = favoriteIds?.has(recipe.id) ?? false;
                    return (
                      <View key={recipe.id} className="overflow-hidden rounded-[20px] border border-line bg-kitchen-paper">
                        <View className={featured ? "relative" : "flex-row items-start gap-3 p-3"}>
                          <TouchableOpacity
                            className={featured ? "w-full" : "min-w-0 flex-1 flex-row items-start gap-3"}
                            activeOpacity={0.85}
                          onPressIn={recipe.source === "private_import" ? undefined : () => void recipesApi.prefetchDetail(recipe.id).catch(() => undefined)}
                          onPress={() => {
                            if (recommendation && recommendationRequestId) {
                              void recommendationsApi.event(authFetch, {
                                requestId: recommendationRequestId,
                                recipeId: recipe.id,
                                eventType: "view",
                                scoringVersion: recommendationVersion,
                                surface: "inventory",
                                idempotencyKey: `inventory-view-${recommendationRequestId}-${recipe.id}`,
                              }).catch(() => undefined);
                            }
                            recipeReturnOffset.current = recipeScrollOffset.current;
                            router.push("/recipe-detail", { id: recipe.id, recommendationRequestId: recommendation ? recommendationRequestId ?? undefined : undefined });
                          }}

                          >
                            {!featured && <RecipeBrowseArt recipe={recipe} featured={false}/>}
                            <View className={featured ? "w-full" : "min-w-0 flex-1"}>
                              {featured && <View className="relative"><RecipeBrowseArt recipe={recipe} featured/><View className="absolute left-3 top-3 rounded-full border border-line bg-kitchen-paper px-3 py-1.5"><Text className="text-xs font-bold text-brand-strong">{!uncertainQuantity && analysis.matchStatus === "full" ? "今日顺手" : "官方食谱"}</Text></View></View>}
                              <View className={featured ? "px-3 pb-3 pt-2.5 pr-5" : "min-w-0 flex-1 pr-1"}>
                                <Text numberOfLines={2} className={featured ? "text-lg font-bold text-ink" : "pr-5 text-sm font-bold text-ink"}>{recipe.title}</Text>
                                {!!recipe.description && <Text numberOfLines={featured ? 2 : 1} className="mt-1 text-xs leading-5 text-copy-muted">{recipe.description}</Text>}
                                <View className="mt-1.5 flex-row flex-wrap gap-1">
                                  {!uncertainQuantity && analysis.matchStatus === "full" ? <View className="rounded-md bg-kitchen-sage px-2 py-1"><Text className="text-[11px] font-semibold text-brand-strong">✓ 完全可做</Text></View> : null}
                                  {!uncertainQuantity && expiringMatch && <View className="rounded-md border border-line bg-kitchen-sand px-2 py-1"><Text className="text-[11px] font-semibold text-warm">优先临期 · {expiringMatch.name} · 剩{expiringMatch.daysLeft}天</Text></View>}
                                  {analysis.missingIngredients.length > 0 ? <View className="rounded-md border border-line px-2 py-1"><Text numberOfLines={1} className="text-[11px] text-ink">缺 {analysis.missingIngredients.length} 样 · {analysis.missingIngredients[0].name}</Text></View> : uncertainQuantity ? <View className="rounded-md border border-line px-2 py-1"><Text className="text-[11px] text-copy-muted">食材用量待核对</Text></View> : null}
                                </View>
                                {!!analysis.healthConflicts.length && <Text className="mt-1 text-xs font-bold text-critical" numberOfLines={2}>健康冲突：{analysis.healthConflicts.map(risk => risk.name).join("、")}</Text>}
                                <Text className="mt-2 text-xs text-copy-muted">{recipe.cook_time == null ? "烹饪时间未标注" : `烹饪 ${recipe.cook_time} 分钟`}{recipe.difficulty ? ` · ${recipe.difficulty}` : ""} · {recipe.calories == null ? "营养待补全" : `${recipe.nutrition_is_estimated ? "约" : ""}${recipe.calories} kcal`}</Text>
                              </View>
                            </View>
                          </TouchableOpacity>
                          <TouchableOpacity accessibilityRole="button" accessibilityLabel={`${favorite ? "取消收藏" : "收藏"} ${recipe.title}`}
                            accessibilityState={{selected:favorite, disabled:favoriteBusy!==null}} disabled={favoriteBusy!==null} style={{zIndex:20,elevation:4}}
                            className={`absolute items-center justify-center rounded-full ${featured ? "right-3 top-3 h-10 w-10 border border-line bg-kitchen-paper" : "right-2 top-2 h-8 w-8"}`}
                            onPress={() => void toggleBrowseFavorite(recipe)}>
                            <FontAwesome6 name="heart" solid={favorite} size={featured ? 20 : 15} colorClassName={favorite?"accent-warm":"accent-copy-muted"}/>
                          </TouchableOpacity>
                        </View>
                        <TouchableOpacity accessibilityRole="button" accessibilityLabel={`展开操作 ${recipe.title}`} accessibilityState={{expanded:expandedRecipe===recipe.id}}
                          onPress={() => setExpandedRecipe(current => current===recipe.id ? null : recipe.id)} className="min-h-7 flex-row items-center justify-end gap-1 px-3 pb-1">
                          <Text className="text-[11px] text-copy-muted">食材与操作</Text><FontAwesome6 name={expandedRecipe===recipe.id?"chevron-up":"chevron-down"} size={9} colorClassName="accent-copy-muted"/>
                        </TouchableOpacity>
                        {expandedRecipe===recipe.id && <View className="border-t border-line px-3 pt-2">
                          <Text className="text-xs text-brand">库存覆盖 {analysis.coveragePercent}%{uncertainQuantity?"（用量待核对）":""}</Text>
                          {recipe.protein != null && <Text className="mt-1 text-xs text-copy-muted">蛋白质 {recipe.protein}g{recipe.nutrition_is_estimated?" · 估算":""}</Text>}
                          {recommendation && <Text className="mt-1 text-xs text-copy-muted">推荐依据：{recommendation.reasons.join("；")} · {recommendation.scoringVersion}</Text>}
                          {analysis.missingIngredients.length > 0 ? <Text className="mt-1 text-xs text-warm">缺：{analysis.missingIngredients.map(i=>i.name).join("、")}</Text> : analysis.matchedIngredients.length > 0 ? <Text className="mt-1 text-xs text-brand">{recommendation && !uncertainQuantity?"已知足量":"名称匹配"}：{analysis.matchedIngredients.map(i=>i.name).join("、")}</Text> : null}
                          {!!analysis.availableSubstitutes.length && <Text className="mt-1 text-xs text-brand">可替代：{analysis.availableSubstitutes.map(item=>`${item.missing}→${item.substitute}`).join("、")}</Text>}
                          {!!analysis.missingKitchenware.length && <Text className="mt-1 text-xs text-critical">缺厨具：{analysis.missingKitchenware.join("、")}</Text>}
                          <Text className="mb-2 mt-1 text-[10px] text-copy-muted">{analysis.dataUpdatedAt ? `库存更新于 ${new Date(analysis.dataUpdatedAt).toLocaleDateString()}` : "基于当前库存快照"}</Text>
                        {/* 底部快捷操作 */}
                        <View className="px-3 pb-3">
                          {analysis.missingIngredients.length > 0 ? (
                            <TouchableOpacity
                              onPress={() => handleAddMissingFromCard(recipe.title, analysis.missingIngredients)}
                              className="flex-row items-center justify-center gap-1 rounded-xl bg-warm-soft border border-warm/30 py-2 active:opacity-80"
                            >
                              <FontAwesome6 name="cart-plus" size={9} colorClassName="accent-warm" />
                              <Text className="text-[10px] font-black text-warm">补齐缺料到采购单</Text>
                            </TouchableOpacity>
                          ) : (
                            <TouchableOpacity
                              onPress={() =>
                                router.push({
                                  pathname: "/ai-assistant",
                                  params: {
                                    prompt: `请作为我的私厨，为我指导烹饪【${recipe.title}】的详细步骤、调料配比与注意事项。`,
                                  },
                                })
                              }
                              className="flex-row items-center justify-center gap-1.5 rounded-xl bg-brand-soft py-2 active:opacity-80"
                            >
                              <FontAwesome6 name="wand-magic-sparkles" size={9} colorClassName="accent-brand" />
                              <Text className="text-[10px] font-black text-brand">AI 烹饪指导</Text>
                            </TouchableOpacity>
                          )}
                          <View className="mt-2 flex-row gap-1.5">
                            <TouchableOpacity
                              onPress={() => void handleRecipeExecution(recipe, analysis)}
                              disabled={analysis.blocked}
                              className="flex-1 items-center rounded-xl bg-background-secondary py-2 disabled:opacity-40"
                            >
                              <Text className="text-[9px] font-black text-copy-muted">加入队列</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              onPress={() => void handleRecipeExecution(recipe, analysis, true)}
                              disabled={analysis.blocked || analysis.missingIngredients.length > 0 || uncertainQuantity}
                              className="flex-1 items-center rounded-xl bg-brand-fill py-2 disabled:opacity-40"
                            >
                              <Text className="text-[9px] font-black text-white">直接开做</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                        </View>}
                      </View>
                    );
                  })}
                  {(hasMoreVisibleRecipes || moreRecipePages) && (
                    <View className="w-full items-center pt-1">
                      <TouchableOpacity
                        onPress={() => void handleShowMoreRecipes()}
                        disabled={loadingMoreRecipes || loadingRecommendations}
                        className="flex-row items-center gap-2 rounded-full border border-line bg-surface px-6 py-3"
                      >
                        {loadingMoreRecipes || loadingRecommendations ? <ActivityIndicator size="small" colorClassName="accent-brand" /> : null}
                        <Text className="text-xs font-black text-copy-muted">
                          {hasMoreVisibleRecipes ? "再看 12 道" : "加载更多推荐"}
                        </Text>
                        {!loadingMoreRecipes && !loadingRecommendations ? <FontAwesome6 name="chevron-down" size={9} colorClassName="accent-copy-muted" /> : null}
                      </TouchableOpacity>
                      <Text className="mt-2 text-[10px] text-copy-muted">
                        当前筛选展示 {visibleRecipes.length} 道 · 当前库共 {recipeTotal} 道
                      </Text>
                    </View>
                  )}
                </View>
              )}
            </View>
          </View>
        )}

        <KitchenwareSection
          active={activeSegment === "kitchenware"}
          isAuthenticated={isAuthenticated}
          items={kitchenware}
          filteredItems={filteredKitchenware}
          starterKits={KITCHENWARE_STARTER_KITS}
          addingStarterKit={addingStarterKit}
          activeCategory={activeKitchenwareCategory}
          loading={loadingKitchenware}
          onLogin={() => router.push("/login")}
          onAddStarterKit={(kit) => void addStarterKit(kit)}
          onCategoryChange={setActiveKitchenwareCategory}
          onOpenEditor={openKitchenwareModal}
          onDelete={handleDeleteKitchenware}
          onMaintain={(item) => void handleMaintainKitchenware(item)}
          onRequestRecipes={(item) => router.push({
            pathname: "/ai-assistant",
            params: { prompt: `请为我的【${item.name}】推荐 3 道专属极速美味食谱，附带所需食材与操作技巧！` },
          })}
        />

        {/* 个人快录用底部卡片；编辑、家庭库存及其他录入方式保留全屏。 */}
        <Modal
          visible={modalVisible && isAuthenticated}
          animationType="slide"
          transparent
          presentationStyle="overFullScreen"
          onRequestClose={() => setModalVisible(false)}
        >
          <KeyboardAvoidingView
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            className={quickIntake ? "flex-1 items-center justify-end bg-black/40" : "flex-1 bg-canvas"}
          >
          <View
            accessibilityViewIsModal
            accessibilityLabel={quickIntake ? "存食材快录卡" : undefined}
            className={quickIntake ? "w-full max-w-[560px] overflow-hidden rounded-t-[28px] bg-canvas" : "flex-1 bg-canvas"}
            style={quickIntake ? { height: 416 + insets.bottom, maxHeight: "96%" } : { paddingTop: insets.top }}
          >
            {personalCatalog ? null : quickIntake ? (
              <View className="px-5 pb-2 pt-3">
                <View className="mb-2 h-1 w-8 self-center rounded-full bg-line" />
                <View className="flex-row items-center gap-1">
                  <TouchableOpacity onPress={() => setModalVisible(false)} accessibilityRole="button" accessibilityLabel="关闭食材录入页面"
                    className="-ml-2 h-11 w-11 items-center justify-center">
                    <FontAwesome6 name="xmark" size={16} colorClassName="accent-copy-muted" />
                  </TouchableOpacity>
                  <Text className="flex-1 text-lg font-bold text-ink">存食材</Text>
                  <TouchableOpacity onPress={() => openAiFoodAssist(true)} disabled={aiAssisting} accessibilityRole="button" accessibilityLabel="拍照识别"
                    className="h-11 flex-row items-center gap-1.5 px-2">
                    <FontAwesome6 name="camera" size={15} colorClassName="accent-brand" />
                    <Text className="text-xs font-bold text-brand">拍照</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => setEntryMode("choose")} accessibilityRole="button" accessibilityLabel="更多录入方式"
                    className="h-11 w-11 items-center justify-center">
                    <FontAwesome6 name="ellipsis" size={16} colorClassName="accent-brand" />
                  </TouchableOpacity>
                </View>
              </View>
            ) : <View className="border-b border-line bg-surface">
              <View className="h-14 w-full max-w-[720px] self-center flex-row items-center px-4">
                <View className="w-[84px] items-start">
                  <TouchableOpacity
                    onPress={() => setModalVisible(false)}
                    accessibilityLabel="关闭食材录入页面"
                    className="h-9 w-9 items-center justify-center rounded-full bg-canvas active:opacity-70"
                  >
                    <FontAwesome6 name="xmark" size={15} colorClassName="accent-copy-muted" />
                  </TouchableOpacity>
                </View>
                <View className="flex-1 items-center">
                  <Text className="text-[16px] font-black text-ink">
                    {editingItem ? "编辑食材" : "添加食材"}
                  </Text>
                </View>
                <View className="w-[84px] items-end">
                  {!editingItem && entryMode === "manual" ? (
                    <TouchableOpacity
                      onPress={() => setEntryMode("choose")}
                      accessibilityLabel="更多录入方式"
                      className="h-9 flex-row items-center gap-1.5 px-1 active:opacity-70"
                    >
                      <FontAwesome6 name="wand-magic-sparkles" size={10} colorClassName="accent-brand" />
                      <Text className="text-[11px] font-black text-brand">更多方式</Text>
                    </TouchableOpacity>
                  ) : (
                    <View className="h-9" />
                  )}
                </View>
              </View>
            </View>}

            {!editingItem && entryMode === "choose" ? (
              <ScrollView
                className="flex-1"
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ paddingBottom: insets.bottom + 28 }}
              >
                <View className="w-full max-w-[680px] self-center px-5 pb-6 pt-5">
                  <View className="mb-4">
                    <Text className="text-[26px] font-black leading-8 text-ink">怎么添加更方便？</Text>
                    <Text className="mt-2 text-sm leading-6 text-copy-muted">拍一张照片自动识别，或用不到一分钟手动填好。</Text>
                  </View>

                  <TouchableOpacity
                    onPress={() => openAiFoodAssist()}
                    disabled={aiAssisting}
                    className="min-h-[190px] overflow-hidden rounded-[28px] bg-brand-fill p-6 active:opacity-90 disabled:opacity-60"
                  >
                    <View className="absolute -right-10 -top-12 h-44 w-44 rounded-full bg-surface/10" />
                    <View className="h-12 w-12 items-center justify-center rounded-2xl bg-surface/15">
                      {aiAssisting ? <ActivityIndicator colorClassName="accent-on-brand" /> : <FontAwesome6 name="camera" size={19} colorClassName="accent-on-brand" />}
                    </View>
                    <View className="mt-8 flex-row items-end justify-between gap-4">
                      <View className="flex-1">
                        <Text className="text-lg font-black text-white">{aiAssisting ? "AI 正在识别…" : "拍照智能录入"}</Text>
                        <Text className="mt-1.5 text-xs leading-5 text-emerald-50">自动识别名称、数量、存放位置和建议到期日</Text>
                      </View>
                      {!aiAssisting && (
                        <View className="h-10 w-10 items-center justify-center rounded-full bg-surface/15">
                          <FontAwesome6 name="arrow-right" size={14} colorClassName="accent-on-brand" />
                        </View>
                      )}
                    </View>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={openBarcodeScanner}
                    className="mt-4 flex-row items-center rounded-[24px] border border-line bg-surface p-4 active:opacity-80"
                  >
                    <View className="h-12 w-12 items-center justify-center rounded-2xl bg-warm-soft">
                      <FontAwesome6 name="barcode" size={17} colorClassName="accent-warm" />
                    </View>
                    <View className="ml-4 flex-1">
                      <Text className="text-[15px] font-black text-ink">连续扫描条码</Text>
                      <Text className="mt-1 text-[11px] leading-4 text-copy-muted">逐件扫描后统一确认数量、单位和到期日</Text>
                    </View>
                    <FontAwesome6 name="chevron-right" size={12} colorClassName="accent-copy-muted" />
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => setEntryMode("manual")}
                    className="mt-4 flex-row items-center rounded-[24px] border border-line bg-surface p-4 active:opacity-80"
                  >
                    <View className="h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft">
                      <FontAwesome6 name="pen" size={15} colorClassName="accent-brand" />
                    </View>
                    <View className="ml-4 flex-1">
                      <Text className="text-[15px] font-black text-ink">手动录入</Text>
                      <Text className="mt-1 text-[11px] leading-4 text-copy-muted">信息少、想精确填写时更合适</Text>
                    </View>
                    <FontAwesome6 name="chevron-right" size={12} colorClassName="accent-copy-muted" />
                  </TouchableOpacity>

                  {!activeHousehold ? <InventoryTextIntake saveIntake={input => inventoryMutations.bulkIntake.mutateAsync(input)} onSaved={() => setModalVisible(false)} /> : null}

                  <TouchableOpacity
                    onPress={() => { setModalVisible(false); handleScanReceiptAndBatchAdd(); }}
                    className="mt-5 flex-row items-center justify-center gap-2 py-3"
                  >
                    <FontAwesome6 name="receipt" size={13} colorClassName="accent-brand" />
                    <Text className="text-xs font-black text-brand">扫描小票，批量导入多种食材</Text>
                  </TouchableOpacity>
                </View>
              </ScrollView>
            ) : !editingItem && !activeHousehold ? (
              <ManualInventoryEntry saveIntake={input => inventoryMutations.bulkIntake.mutateAsync(input)} onSaved={() => setModalVisible(false)} onPhoto={source => void selectFoodPhoto(source)} photoUrl={imageUrl} bottomInset={insets.bottom} catalogMode inventory={items} onRecognize={() => openAiFoodAssist(true, true)} onClose={() => setModalVisible(false)} onMore={() => setEntryMode("choose")} />
            ) : (
              <InventoryEntryForm
                evidencePanel={modalVisible && editingItem && !activeHousehold && user?.id && token ? <SavedInventoryEvidence key={`${user.id}:${editingItem.id}:${token}`} itemId={editingItem.id} version={editingItem.version} accountScope={`${user.id}:${token}`} authFetch={authFetch} /> : undefined}
                editingItem={editingItem}
                foodName={foodName}
                category={category}
                categoryMenuOpen={categoryMenuOpen}
                quantity={quantity}
                storageLocation={storageLocation}
                expirationDate={expirationDate}
                imageUrl={imageUrl}
                suggestions={suggestions}
                saving={saving}
                bottomInset={insets.bottom}
                onFoodNameChange={handleFoodNameChange}
                onApplySuggestion={applyIngredientDefaults}
                onToggleCategoryMenu={() => setCategoryMenuOpen((open) => !open)}
                onCategoryChange={(value) => {
                  setCategory(value);
                  setCategoryMenuOpen(false);
                }}
                onQuantityChange={setQuantity}
                onStorageLocationChange={handleStorageLocationChange}
                onExpirationDateChange={setExpirationDate}
                onSelectPhoto={(source) => void selectFoodPhoto(source)}
                onRemovePhoto={() => setImageUrl("")}
                onRequestAiRecipe={(item) => {
                  setModalVisible(false);
                  router.push({
                    pathname: "/ai-assistant",
                    params: {
                      prefill_food: item.food_name,
                      prompt: `我冰箱里有【${item.food_name}】(${item.quantity})，请帮我生成一份优先消耗它的营养餐单！`,
                    },
                  });
                }}
                onDelete={handleDeleteItem}
                onSave={() => void handleSaveItem()}
              />
            )}
          </View>
          </KeyboardAvoidingView>
        </Modal>

        <BatchReviewModal
          visible={batchReviewVisible}
          foods={detectedFoods}
          saving={savingDetectedFoods}
          locked={Boolean(review.value.pending)}
          error={review.error || (review.value.pending ? "上次入库结果尚未确认，重试将沿用原始请求；确认前不能修改项目。" : "")}
          photoUri={scanPreview&&scanPreview.owner===user?.id&&scanPreview.jobId===review.value.jobId?scanPreview.uri:undefined}
          onClose={() => {setBatchReviewVisible(false);resumeManualCatalog();}}
          onChange={setDetectedFoods}
          onSave={saveDetectedFoods}
          onAddItem={handleAddPresetToBatch}
          onMergeDuplicates={() => setDetectedFoods((current) => mergeDetectedFoods(current))}
        />

        <Modal visible={barcodeScannerVisible} animationType="slide" onRequestClose={() => setBarcodeScannerVisible(false)}>
          <Screen safeAreaEdges={["top", "bottom"]}>
            <View className="flex-1 bg-ink">
              <View className="flex-row items-center justify-between px-4 py-3">
                <TouchableOpacity onPress={() => setBarcodeScannerVisible(false)} className="h-10 w-10 items-center justify-center rounded-full bg-white/15">
                  <FontAwesome6 name="xmark" size={14} colorClassName="accent-on-brand" />
                </TouchableOpacity>
                <Text className="text-base font-black text-white">连续扫描商品条码</Text>
                <View className="h-10 min-w-10 items-center justify-center rounded-full bg-brand-fill px-3"><Text className="text-xs font-black text-white">{detectedFoods.length}</Text></View>
              </View>
              {Platform.OS !== "web" && cameraPermission?.granted ? (
                <CameraView
                  style={{ flex: 1 }}
                  facing="back"
                  barcodeScannerSettings={{ barcodeTypes: ["ean13", "ean8", "upc_a", "upc_e"] }}
                  onBarcodeScanned={handleBarcodeScanned}
                />
              ) : (
                <View className="flex-1 items-center justify-center px-8">
                  <FontAwesome6 name="barcode" size={40} colorClassName="accent-on-brand" />
                  <Text className="mt-4 text-center text-sm leading-6 text-white/80">相机不可用或权限未开启，可在下方手动输入条码继续。</Text>
                </View>
              )}
              <View className="bg-surface px-5 pb-6 pt-4">
                <View className="flex-row items-center rounded-2xl border border-line bg-background-secondary px-3">
                  <TextInput
                    value={barcodeInput}
                    onChangeText={setBarcodeInput}
                    placeholder="手动输入 8–14 位条码"
                    placeholderTextColorClassName="accent-copy-muted"
                    keyboardType="number-pad"
                    onSubmitEditing={() => void lookupBarcode(barcodeInput)}
                    className="h-12 flex-1 text-sm text-ink"
                  />
                  <TouchableOpacity onPress={() => void lookupBarcode(barcodeInput)} disabled={barcodeLookingUp} className="rounded-xl bg-brand-fill px-4 py-2 disabled:opacity-50">
                    {barcodeLookingUp ? <ActivityIndicator size="small" colorClassName="accent-on-brand" /> : <Text className="text-xs font-black text-white">添加</Text>}
                  </TouchableOpacity>
                </View>
                <Text className="mt-2 text-[10px] text-copy-muted">已识别 {detectedFoods.length} 项；重复条码会自动忽略。</Text>
                <TouchableOpacity
                  onPress={() => {
                    setBarcodeScannerVisible(false);
                    if (detectedFoods.length) setBatchReviewVisible(true);
                  }}
                  disabled={!detectedFoods.length}
                  className="mt-4 items-center rounded-2xl bg-brand-fill py-4 disabled:opacity-40"
                >
                  <Text className="text-sm font-black text-white">完成扫描并逐项确认</Text>
                </TouchableOpacity>
              </View>
            </View>
          </Screen>
        </Modal>

        <ExpiredCleanupModal
          visible={expiredCleanupVisible}
          items={expiredItemsForCleanup}
          clearing={clearingExpired}
          result={expiredCleanupResult}
          onClose={() => {
            if (clearingExpired) return;
            setExpiredCleanupVisible(false);
            setExpiredCleanupResult(null);
          }}
          onConfirm={() => void confirmBatchClearExpired()}
          onRetry={() => {
            setExpiredCleanupResult(null);
            void confirmBatchClearExpired();
          }}
        />

        <CatalogDetailModal
          item={selectedCatalogKitchenware}
          saving={savingKitchenware}
          owned={Boolean(selectedCatalogKitchenware && kitchenware.some((item) => item.name === selectedCatalogKitchenware.name))}
          onClose={() => setSelectedCatalogKitchenware(null)}
          onAdd={addCatalogKitchenware}
        />

        {/* Kitchenware Add Modal */}
        <Modal visible={kitchenwareModalVisible} animationType="slide" transparent onRequestClose={() => setKitchenwareModalVisible(false)}>
          <View className="flex-1 bg-black/40 justify-end">
            <View className="bg-surface rounded-t-[32px] p-6 max-h-[85%]">
              <View className="flex-row items-center justify-between mb-4 border-b border-background-secondary pb-3">
                <Text className="text-lg font-black text-ink">
                  {editingKitchenware ? "编辑厨具" : "录入我的新厨具/家电"}
                </Text>
                <TouchableOpacity onPress={() => setKitchenwareModalVisible(false)}>
                  <FontAwesome6 name="xmark" size={18} colorClassName="accent-copy-muted" />
                </TouchableOpacity>
              </View>

              <ScrollView showsVerticalScrollIndicator={false} className="space-y-4">
                <View>
                  <Text className="text-xs font-bold text-copy-muted mb-1">厨具名称</Text>
                  <TextInput
                    value={kwName}
                    onChangeText={setKwName}
                    placeholder="搜索或输入厨具名称，如空气炸锅"
                    className="bg-canvas px-4 py-3 rounded-2xl border border-line text-sm text-ink"
                  />
                  {!editingKitchenware && (
                    <View className="mt-2">
                      <Text className="text-[11px] font-bold text-copy-muted mb-1.5">常用厨具类型</Text>
                      <View><ScrollView horizontal showsHorizontalScrollIndicator={false}>
                        <View className="flex-row gap-2 pr-4">
                          {kitchenwareCatalog.filter((item) => !kwName.trim() || item.name.includes(kwName.trim())).slice(0, 8).map((item) => (
                            <TouchableOpacity key={item.id} onPress={() => setSelectedCatalogKitchenware(item)} className="bg-brand/10 border border-brand/15 px-3 py-2 rounded-xl">
                              <Text className="text-xs font-bold text-brand">{item.name}</Text>
                            </TouchableOpacity>
                          ))}
                        </View>
                      </ScrollView></View>
                    </View>
                  )}
                </View>

                <View>
                  <Text className="text-xs font-bold text-copy-muted mb-1">厨具类型</Text>
                  <View>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                      <View className="flex-row gap-2">
                        {["小家电", "烹饪锅具", "刀具餐具", "烘焙工具", "其他"].map((cat) => (
                          <TouchableOpacity
                            key={cat}
                            onPress={() => setKwCategory(cat)}
                            className={`items-center rounded-xl border px-3 py-2.5 ${
                              kwCategory === cat
                                ? "bg-brand-fill border-brand"
                                : "bg-canvas border-line"
                            }`}
                          >
                            <Text
                              className={`text-xs ${
                                kwCategory === cat ? "text-white font-bold" : "text-copy-muted"
                              }`}
                            >
                              {cat}
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    </ScrollView>
                  </View>
                </View>

                <View>
                  <Text className="text-xs font-bold text-copy-muted mb-1">当前状态</Text>
                  <View>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                      <View className="flex-row gap-2">
                        {["常用", "良好", "需保养", "维修中", "闲置"].map((status) => (
                          <TouchableOpacity
                            key={status}
                            onPress={() => setKwStatus(status)}
                            className={`rounded-xl border px-3 py-2 ${
                              kwStatus === status
                                ? "border-brand bg-brand-fill"
                                : "border-line bg-canvas"
                            }`}
                          >
                            <Text className={`text-xs font-bold ${kwStatus === status ? "text-white" : "text-copy-muted"}`}>
                              {status}
                            </Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    </ScrollView>
                  </View>
                </View>

                {kitchenwareAttributesForm.fields}

                <View>
                  <Text className="text-xs font-bold text-copy-muted mb-1">规格 / 备注</Text>
                  <TextInput
                    value={kwNote}
                    onChangeText={setKwNote}
                    placeholder="如: 32L 大容量 双温双控"
                    className="bg-canvas px-4 py-3 rounded-2xl border border-line text-sm text-ink"
                  />
                </View>

                <View>
                  <Text className="text-xs font-bold text-copy-muted mb-1">购买日期（可选）</Text>
                  <SmartDateInput accessibilityLabel="购买日期（可选）" value={kwPurchaseDate} onChange={setKwPurchaseDate} />
                </View>

                <View>
                  <Text className="text-xs font-bold text-copy-muted mb-1">图片 URL（可选）</Text>
                  <TextInput
                    value={kwImageUrl}
                    onChangeText={setKwImageUrl}
                    placeholder="https://..."
                    className="bg-canvas px-4 py-3 rounded-2xl border border-line text-sm text-ink"
                  />
                </View>

                <TouchableOpacity
                  onPress={handleSaveKitchenware}
                  disabled={savingKitchenware}
                  className="bg-brand-fill py-4 rounded-2xl items-center mt-4 shadow-sm active:opacity-90"
                >
                  {savingKitchenware ? (
                    <ActivityIndicator colorClassName="accent-on-brand" />
                  ) : (
                    <Text className="text-base font-bold text-white">
                      {editingKitchenware ? "保存修改" : "确认入库装备"}
                    </Text>
                  )}
                </TouchableOpacity>
              </ScrollView>
            </View>
          </View>
        </Modal>
        <InventoryHistoryModal
          visible={historyModalVisible}
          logs={historyLogs}
          onClose={() => setHistoryModalVisible(false)}
          onClear={handleClearHistory}
        />
        <FamilyShareModal
          visible={familyModalVisible}
          activeHousehold={activeHousehold}
          households={households}
          onClose={() => setFamilyModalVisible(false)}
          onSelectHousehold={(h) => setActiveHousehold(h)}
          onRefreshHouseholds={refreshHouseholds}
        />
      </ScrollView>
    </Screen>
  );
}
