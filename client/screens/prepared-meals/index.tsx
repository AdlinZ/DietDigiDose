import { cookingMinutesError, isValidCookingMinutes } from "@/utils/reportedCookingMinutes";
import { useRefreshOnResume } from "@/hooks/useRefreshOnResume";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, ScrollView, Text, TextInput, TouchableOpacity, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFocusEffect } from "expo-router";
import * as Crypto from "expo-crypto";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { preparedMealEventSchema, type PreparedMeal, type PreparedMealEventInput } from "@dietdigidose/contracts";
import { subtractQuantityValues } from "@dietdigidose/contracts/quantity-decimal";
import { Screen } from "@/components/Screen";
import { useAuth, useAuthFetch } from "@/contexts/AuthContext";
import { useSafeRouter, useSafeSearchParams } from "@/hooks/useSafeRouter";
import type { DietRecord } from "@/services/api/types";
import { ApiError, dietApi } from "@/services/api";
import { getPrivateStorageGeneration, getUserStorageKey, removeUserPrivateStorage, writeUserPrivateStorage } from "@/utils/userStorage";
import { mergePreparedMeals } from "@/utils/preparedMealState";
import { toLocalDateKey } from "@/utils/date";

const mealLabel = (value: string) => ({ breakfast: "早餐", lunch: "午餐", dinner: "晚餐", snack: "加餐" } as Record<string,string>)[value] ?? value;

type Pending = { mealId: string; input: PreparedMealEventInput };
class PendingRecoveryError extends Error {}
const pendingStorageTasks = new Map<number, Promise<unknown>>();

// A remount or refresh must not race an older migration/write for the same account.
function withPendingStorage<T>(userId: number, task: () => Promise<T>): Promise<T> {
  const previous = pendingStorageTasks.get(userId) ?? Promise.resolve();
  const result = previous.catch(() => undefined).then(task);
  pendingStorageTasks.set(userId, result);
  const clear = () => { if (pendingStorageTasks.get(userId) === result) pendingStorageTasks.delete(userId); };
  void result.then(clear, clear);
  return result;
}

function parsePending(stored: string): Pending {
  try {
    const value = JSON.parse(stored) as Pending;
    if (!value || typeof value.mealId !== "string" || !value.mealId.trim()) throw new Error("Invalid meal id");
    preparedMealEventSchema.parse(value.input);
    // Validate without replacing the saved payload or generating a new operation id.
    return value;
  } catch {
    throw new PendingRecoveryError("本地待确认记录损坏，已保留原记录。请先核对饮食记录，暂不能提交新操作。");
  }
}

function samePending(first: Pending, second: Pending) {
  const fields = Object.keys(first.input) as Array<keyof PreparedMealEventInput>;
  return first.mealId === second.mealId && fields.length === Object.keys(second.input).length
    && fields.every(field => first.input[field] === second.input[field]);
}

function unallocatedServings(meal: PreparedMeal) {
  return (meal.allocations ?? []).reduce((remaining, row) =>
    row.status === "active" || row.status === "conflict" ? subtractQuantityValues(remaining, row.remainingServings) : remaining,
  meal.remaining_servings);
}

export default function PreparedMealsScreen() {
  const { user, isAuthenticated, sessionGeneration } = useAuth();
  const userId = isAuthenticated ? user?.id : undefined;
  const generation = userId ? getPrivateStorageGeneration(userId) : 0;
  return <PreparedMealsAccount key={`${userId ?? "signed-out"}:${sessionGeneration}:${generation}`} userId={userId} generation={generation} />;
}

function PreparedMealsAccount({ userId, generation }: { userId?: number; generation: number }) {
  const router = useSafeRouter();
  const { eatMealId } = useSafeSearchParams<{ eatMealId?: string }>();
  const requestedMeal = useRef(eatMealId);
  const authFetch = useAuthFetch();
  const list = useRef<ScrollView>(null);
  const [submissionFailure, setSubmitError] = useState<string | Error>("");
  const submitError = submissionFailure instanceof Error ? submissionFailure.message : submissionFailure;
  const [savedRecord, setSavedRecord] = useState<DietRecord | null>(null);
  const [meals, setMeals] = useState<PreparedMeal[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [selection, setSelection] = useState<{ meal: PreparedMeal; type: PreparedMealEventInput["type"]; editTime?: boolean } | null>(null);
  const [allocationId, setAllocationId] = useState<string | null>(null);
  const [reportedMinutes,setReportedMinutes] = useState("");
  const [showHistory, setShowHistory] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [servings, setServings] = useState("1");
  const [customPortion, setCustomPortion] = useState(false);
  const [editingDate, setEditingDate] = useState(false);
  const bottomInset = useSafeAreaInsets().bottom;
  const [date, setDate] = useState(toLocalDateKey());
  const [pending, setPending] = useState<Pending | null>(null);
  const [recovering, setRecovering] = useState(Boolean(userId));
  const [pendingError, setPendingError] = useState("");
  const busy = useRef(false);
  const alive = useRef(true);
  const key = getUserStorageKey("prepared-meal-pending", userId);
  const requestRevision = useRef(0);
  const recoveryRevision = useRef(0);
  const isCurrent = useCallback(() => alive.current && Boolean(userId) && generation === getPrivateStorageGeneration(userId!), [userId, generation]);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; requestRevision.current += 1; recoveryRevision.current += 1; };
  }, []);

  const refreshMeals = useCallback(async () => {
    if (!isCurrent()) return;
    const revision = ++requestRevision.current;
    setLoading(true); setError("");
    try {
      const value = await dietApi.preparedMeals(authFetch, { cache: "no-store" });
      if (!isCurrent() || revision !== requestRevision.current) return;
      setMeals(items => mergePreparedMeals(items, value, true));
      // Clear the transport warning only. A pending write still needs explicit confirmation.
      setSubmitError(previous => previous instanceof Error ? "" : previous);
    } catch (e) { if (isCurrent() && revision === requestRevision.current) setError(e instanceof Error ? e.message : "待吃餐加载失败"); }
    finally { if (isCurrent() && revision === requestRevision.current) setLoading(false); }
  }, [authFetch, isCurrent]);

  useRefreshOnResume(useCallback(() => {
    if (!busy.current) void refreshMeals();
  }, [refreshMeals]));

  const restorePending = useCallback(async () => {
    if (!isCurrent() || !userId || !key) return;
    const revision = ++recoveryRevision.current;
    const current = () => isCurrent() && revision === recoveryRevision.current;
    setRecovering(true);
    try {
      await withPendingStorage(userId, async () => {
        if (!current()) return;
        const currentStored = await AsyncStorage.getItem(key);
        if (!current()) return;
        const legacyKey = `prepared-meal-pending:${userId}`;
        const legacyStored = await AsyncStorage.getItem(legacyKey);
        if (!current()) return;
        const stored = currentStored ?? legacyStored;
        const restored = stored === null ? null : parsePending(stored);
        if (currentStored !== null && legacyStored !== null && !samePending(restored!, parsePending(legacyStored))) {
          throw new PendingRecoveryError("本地待确认记录存在冲突，已保留两份原记录。请先核对饮食记录，暂不能提交新操作。");
        }
        if (currentStored === null && stored !== null) {
          if (!await writeUserPrivateStorage("prepared-meal-pending", userId, generation, stored) || !current()) return;
        }
        // Also finish a migration whose previous legacy-key removal failed.
        if (legacyStored !== null) {
          await AsyncStorage.removeItem(legacyKey);
          if (!current()) return;
        }
        setPending(restored);
        setPendingError("");
      });
    } catch (e) {
      if (current()) setPendingError(e instanceof PendingRecoveryError ? e.message : "无法恢复本地待确认记录，请刷新重试。恢复前暂不能提交新操作。");
    } finally { if (current()) setRecovering(false); }
  }, [generation, isCurrent, key, userId]);

  const load = useCallback(() => {
    if (busy.current) return;
    void restorePending();
    void refreshMeals();
  }, [refreshMeals, restorePending]);
  useFocusEffect(useCallback(() => {
    setSelection(null); setSubmitError(""); setSavedRecord(null); setNotice(""); load();
    return () => { requestRevision.current += 1; recoveryRevision.current += 1; };
  }, [load]));
  const unallocated = selection ? unallocatedServings(selection.meal) : 0;
  const activeAllocations = selection?.meal.allocations?.filter(row => row.status === "active") ?? [];
  const allocation = activeAllocations.find(row => row.id === allocationId);
  const needsAllocation = activeAllocations.length > 1 && !allocation && allocationId !== "unallocated";
  const servingLimit = allocation?.remainingServings ?? unallocated;
  const validServingFormat = /^\d*(?:\.\d{1,6})?$/.test(servings.trim());
  const entered = Number(servings);
  const isEating = selection?.type === "eat";
  const showCustomPortion = customPortion || (entered !== 0.5 && entered !== 1);
  const canPreviewEat = selection?.type === "eat" && !needsAllocation && validServingFormat && entered > 0 && entered <= servingLimit;
  const portions = [{ value: 0.5, label: "半份" }, { value: 1, label: "一份" }]
    .filter(option => option.value <= servingLimit);
  const submit = async (retry?: Pending) => {
    if (!isCurrent() || busy.current || recovering || pendingError || !userId || !key || (!retry && !selection) || (pending && retry !== pending)) return;
    busy.current = true; setSaving(true);
    setSubmitError(""); setSavedRecord(null); setNotice("");
    let submitted: Pending | undefined;
    // Compare inside the same serialized task as the write/removal, since a
    // different mounted screen may already have persisted a newer request.
    const matchesStorage = async (expected: Pending | null) => {
      if (!isCurrent()) return false;
      const raw = await AsyncStorage.getItem(key);
      if (!isCurrent()) return false;
      const stored = raw === null ? null : parsePending(raw);
      if (stored && expected ? samePending(stored, expected) : stored === expected) return true;
      setPending(stored);
      setSelection(null);
      setSubmitError("待确认记录已变化，请核对后再操作。");
      void refreshMeals();
      return false;
    };
    const clearSubmitted = (request: Pending) => withPendingStorage(userId, async () => {
      if (!await matchesStorage(request)) return;
      if (await removeUserPrivateStorage("prepared-meal-pending", userId, generation) && isCurrent()) setPending(null);
    });
    requestRevision.current += 1;
    recoveryRevision.current += 1;
    setLoading(false);
    try {
      if (!retry && selection?.editTime && !isValidCookingMinutes(reportedMinutes)) {
        throw new Error(cookingMinutesError);
      }
      if (!retry && !selection?.editTime && needsAllocation) throw new Error("请先选择要处理的餐次");
      if (!retry && selection && selection.type !== "reschedule") {
        if (!validServingFormat) throw new Error("请填写十进制数字，份量最多保留六位小数。");
        const limit = servingLimit;
        if (!Number.isFinite(entered) || entered <= 0 || entered > limit) {
          throw new Error(`请填写大于 0 且不超过 ${limit} 份的实际份量。`);
        }
      }
      const request = retry ?? { mealId: selection!.meal.id, input: preparedMealEventSchema.parse({
        ...(allocationId === "unallocated" && !selection!.editTime ? { allocation_id: null } : {}),
        ...(allocation && !selection!.editTime ? { allocation_id: allocation.id, allocation_version: allocation.version } : {}),
        idempotency_key: `prepared-meal:${Crypto.randomUUID()}`, version: selection!.meal.version, type: selection!.type,
        ...(selection!.editTime ? { reported_cooking_minutes: reportedMinutes.trim() ? Number(reportedMinutes) : null } : selection!.type === "reschedule" ? { planned_date: date } : { servings: entered, recorded_at: date }),
      }) };
      const ready = await withPendingStorage(userId, async () => {
        if (!await matchesStorage(pending)) return false;
        return pending !== null || writeUserPrivateStorage("prepared-meal-pending", userId, generation, JSON.stringify(request));
      });
      if (!ready || !isCurrent()) return;
      submitted = request;
      setPending(request);
      const result = await dietApi.mealEvent(authFetch, request.mealId, request.input);
      if (!isCurrent()) return;
      requestRevision.current += 1;
      await clearSubmitted(request);
      if (!isCurrent()) return;
      setSelection(null);
      // A replay can advance a known version, but cannot resurrect absent history.
      setMeals(items => result.repeated && !items.some(item => item.id === request.mealId)
        ? items : mergePreparedMeals(items, [result.prepared_meal]));
      void refreshMeals();
      if (result.diet_record) {
        setSavedRecord(result.diet_record);
        list.current?.scrollTo({ y: 0, animated: false });
      } else {
        const input = request.input;
        const message = input.type === "eat" ? "食用已保存"
          : input.type === "discard" ? `已丢弃 ${input.servings} 份，未记入饮食`
          : input.release_allocation ? "已取消安排，剩余份量不变"
          : input.reported_cooking_minutes !== undefined ? "已更新制作用时"
          : input.is_reserved === undefined ? "已调整计划日期，未记录食用"
          : input.is_reserved ? "已保留，暂不参与规划" : "已解除保留";
        setNotice(`${result.prepared_meal.food_name} · ${message}`);
        list.current?.scrollTo({ y: 0, animated: false });
      }
      setExpandedId(null);
    } catch (e) {
      if (!isCurrent()) return;
      // Once sent, only the saved payload may be retried. Keep that action reachable.
      if (e instanceof PendingRecoveryError) {
        setPendingError(e.message);
        setSelection(null);
        return;
      }
      if (submitted) {
        setSelection(null);
        list.current?.scrollTo({ y: 0, animated: false });
      }
      if (submitted && e instanceof ApiError && [400, 404, 409, 422].includes(e.status)) {
        try {
          await clearSubmitted(submitted);
          if (!isCurrent()) return;
          void refreshMeals();
          if (e.code === "PREPARED_MEAL_VERSION_CONFLICT") {
            setSubmitError("待吃餐已在另一端更新，本次操作未保存。请核对剩余份量。");
            return;
          }
        } catch {
          if (isCurrent()) setSubmitError("本地待确认记录未能清除，请重试原提交确认结果。");
          return;
        }
      }
      if (submitted && e instanceof Error && e.name === "ApiTransportError") {
        setSubmitError(e);
        return;
      }
      if (isCurrent()) setSubmitError(e instanceof Error && e.name !== "ZodError"
        ? e.message : "请核对日期和输入数值，份量最多保留六位小数。");
    }
    finally { busy.current = false; if (isCurrent()) setSaving(false); }
  };
  const mutationsBlocked = saving || recovering || Boolean(pendingError) || Boolean(pending);
  const open = useCallback((meal: PreparedMeal, type: PreparedMealEventInput["type"]) => {
    setSubmitError(""); setSavedRecord(null); setNotice(""); setCustomPortion(false); setEditingDate(false);
    const allocations = meal.allocations?.filter(row => row.status === "active") ?? [];
    setAllocationId(allocations.length === 1 ? allocations[0].id : null);
    setSelection({ meal, type }); setServings(String(Math.min(1, allocations.length === 1 ? allocations[0].remainingServings : meal.remaining_servings))); setDate(type === "reschedule" ? (allocations.length === 1 ? allocations[0].plannedDate : meal.planned_date) || toLocalDateKey() : toLocalDateKey());
  }, []);
  useFocusEffect(useCallback(() => {
    if (!requestedMeal.current || loading || recovering || error) return;
    const meal = meals.find(item => item.id === requestedMeal.current && item.remaining_servings > 0);
    requestedMeal.current = undefined;
    // Never replace a pending operation or submit anything from a navigation parameter.
    if (meal && !mutationsBlocked && !selection) open(meal, "eat");
  }, [loading, recovering, error, meals, mutationsBlocked, selection, open]));
  const available = meals.filter(meal => meal.remaining_servings > 0);
  const handled = meals.filter(meal => meal.remaining_servings <= 0);
  const mealCard = (meal: PreparedMeal) => {
    const expanded = expandedId === meal.id;
    const active = meal.remaining_servings > 0;
    const allocations = meal.allocations?.filter(row => row.status === "active" || row.status === "conflict") ?? [];
    const nutrition = meal.nutrition_per_serving;
    const nutrients = [
      nutrition.calories != null && `${nutrition.calories} kcal`,
      nutrition.protein != null && `蛋白质 ${nutrition.protein}g`,
      nutrition.carbs != null && `碳水 ${nutrition.carbs}g`,
      nutrition.fat != null && `脂肪 ${nutrition.fat}g`,
    ].filter(Boolean).join(" · ");
    return <View key={meal.id} className="rounded-2xl border border-line bg-surface px-4 pt-4 pb-3">
      <View className="flex-row items-start gap-2">
        <View className="flex-1">
          <Text className="text-base font-bold text-ink">{meal.food_name}</Text>
          <Text className="mt-1 text-xs text-copy-muted">
            共做 {meal.produced_servings} 份{meal.storage_location ? ` · ${meal.storage_location}` : ""}{active && meal.is_reserved ? " · 已保留" : ""}
          </Text>
        </View>
        {active ? <Text className="text-base font-bold text-brand">剩余 {meal.remaining_servings} 份</Text>
          : <Text className="text-sm text-copy-muted">已处理</Text>}
      </View>
      {active && !allocations.length && meal.planned_date && <Text className="mt-2 text-sm text-copy-muted">
        计划 {meal.planned_date}{meal.meal_type ? ` · ${mealLabel(meal.meal_type)}` : ""}
      </Text>}
      {allocations.map(row => <Text key={row.id} className={row.status === "conflict" ? "mt-2 text-danger text-sm" : "mt-2 text-copy-muted text-sm"}>
        {row.plannedDate} · {mealLabel(row.mealType)} · {row.remainingServings} 份{row.status === "conflict" ? " · 安排冲突，请核对餐单" : ""}
      </Text>)}
      <View className="mt-3 flex-row items-center justify-between gap-3">
        <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded }}
          onPress={() => setExpandedId(expanded ? null : meal.id)} className="min-h-11 justify-center pr-3">
          <Text className="text-sm text-brand">{expanded ? "收起详情" : "详情与更多"}</Text>
        </TouchableOpacity>
        {active && <TouchableOpacity accessibilityRole="button" disabled={mutationsBlocked}
          onPress={() => open(meal, "eat")} className="min-h-11 justify-center rounded-full bg-brand-fill px-6">
          <Text className="font-bold text-white">我吃了</Text>
        </TouchableOpacity>}
      </View>
      {expanded && <View className="mt-2 border-t border-line pt-3">
        <Text className="text-sm leading-5 text-copy-muted">每份 · {nutrients || "营养未记录"}</Text>
        <Text className="mt-1 text-sm text-copy-muted">
          {meal.reported_cooking_minutes == null ? "用时未记录" : `制作 ${meal.reported_cooking_minutes} 分钟`}{!meal.storage_location ? " · 存放条件未记录" : ""}
        </Text>
        {active && <View className="flex-row gap-2 mt-3">
          <TouchableOpacity disabled={mutationsBlocked} onPress={() => open(meal, "reschedule")} className="min-h-11 flex-1 rounded-xl bg-brand-soft items-center justify-center">
            <Text className="font-semibold text-brand">延期</Text>
          </TouchableOpacity>
          <TouchableOpacity disabled={mutationsBlocked} onPress={() => open(meal, "discard")} className="min-h-11 flex-1 rounded-xl border border-line items-center justify-center">
            <Text className="text-critical">丢弃</Text>
          </TouchableOpacity>
        </View>}
        <View className="flex-row flex-wrap gap-x-5">
          <TouchableOpacity className="min-h-11 justify-center" onPress={() => router.push("/post-create", { source: "meal:" + meal.id })}>
            <Text className="text-brand">用这次制作晒饭</Text>
          </TouchableOpacity>
          <TouchableOpacity className="min-h-11 justify-center" disabled={mutationsBlocked} onPress={() => {
            setSubmitError(""); setSavedRecord(null); setNotice("");
            setReportedMinutes(meal.reported_cooking_minutes == null ? "" : String(meal.reported_cooking_minutes));
            setSelection({ meal, type: "reschedule", editTime: true });
          }}><Text className="text-brand">纠正制作用时</Text></TouchableOpacity>
        </View>
        {active && <TouchableOpacity className="min-h-11 justify-center" disabled={mutationsBlocked} onPress={() => void submit({ mealId: meal.id, input: {
          idempotency_key: `prepared-reserve:${Crypto.randomUUID()}`, version: meal.version, type: "reschedule", is_reserved: !meal.is_reserved,
        } })}><Text className="text-brand">{meal.is_reserved ? "已保留 · 解除保留" : "这份留着，暂不参与规划"}</Text></TouchableOpacity>}
        {allocations.map(row => <TouchableOpacity key={row.id} className="min-h-11 justify-center" disabled={mutationsBlocked} onPress={() => void submit({
          mealId: meal.id, input: { idempotency_key: `prepared-release:${Crypto.randomUUID()}`, version: meal.version, type: "reschedule", allocation_id: row.id, allocation_version: row.version, release_allocation: true },
        })}><Text className="text-brand">取消 {row.plannedDate} {mealLabel(row.mealType)} 的这项安排</Text></TouchableOpacity>)}
      </View>}
    </View>;
  };

  return <Screen className="flex-1 bg-background">
    <View className="px-5 py-4 flex-row items-center justify-between"><TouchableOpacity onPress={() => router.back()}><Text className="text-brand">返回</Text></TouchableOpacity><Text className="text-xl font-bold text-ink">待吃餐</Text><TouchableOpacity disabled={saving} onPress={() => { setSubmitError(""); load(); }}><Text className="text-brand">刷新</Text></TouchableOpacity></View>
    <ScrollView ref={list} contentContainerClassName="px-4 pt-2 pb-6 gap-3">
      {savedRecord && <TouchableOpacity accessibilityRole="button"
        onPress={() => router.push("/recipes", { section: "records", view_date: savedRecord.recorded_at, view_record_id: savedRecord.id })}
        className="min-h-12 justify-center rounded-xl bg-brand-soft p-3 gap-1">
        <Text className="text-ink">{savedRecord.food_name} · {savedRecord.amount} 已记入 {savedRecord.recorded_at}</Text>
        <Text className="font-bold text-brand">查看饮食记录</Text>
      </TouchableOpacity>}
      {!selection && !!submitError && <Text accessibilityRole="alert" className="text-critical">{submitError}</Text>}
      {!!notice && <Text accessibilityLiveRegion="polite" className="rounded-xl bg-brand-soft p-3 text-sm text-brand-strong">{notice}</Text>}
      {!userId ? <TouchableOpacity onPress={() => router.push("/login")}><Text className="text-brand">登录后查看待吃餐</Text></TouchableOpacity> : null}
      {loading ? <ActivityIndicator /> : null}
      {error ? <Text className="text-danger">{error}</Text> : null}
      {recovering ? <Text className="text-copy-muted">正在恢复上次提交…</Text> : null}
      {pendingError ? <View className="rounded-2xl bg-warm-soft p-4 gap-3"><Text className="text-danger">{pendingError}</Text><TouchableOpacity onPress={() => router.push("/recipes", { section: "records" })}><Text className="font-bold text-brand">查看饮食记录</Text></TouchableOpacity></View> : null}
      {pending ? <View className="rounded-2xl bg-warm-soft p-4 gap-3"><Text className="text-ink">上次提交尚未确认结果，先重试以避免重复记录。</Text><TouchableOpacity disabled={saving || recovering || Boolean(pendingError)} onPress={() => void submit(pending)}><Text className="font-bold text-brand">重试原提交</Text></TouchableOpacity></View> : null}
      {userId && !loading && !recovering && !error && !pending && !pendingError && !available.length ? (
        <View className="items-center py-8 gap-2">
          <Text className="text-base font-semibold text-ink">暂无待吃餐</Text>
          <Text className="text-sm text-copy-muted">做饭时留出的份量会放在这里。</Text>
        </View>
      ) : null}
      {available.map(mealCard)}
      {handled.length > 0 && <>
        <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded: showHistory }}
          className="min-h-12 flex-row items-center justify-between border-t border-line"
          onPress={() => setShowHistory(value => !value)}>
          <Text className="text-sm font-semibold text-copy-muted">已处理 · {handled.length}</Text>
          <Text className="text-sm text-brand">{showHistory ? "收起记录" : "查看记录"}</Text>
        </TouchableOpacity>
        {showHistory && handled.map(mealCard)}
      </>}
    </ScrollView>
    <Modal visible={Boolean(selection)} transparent animationType="fade" onRequestClose={() => { if (!saving) { setSelection(null); setSubmitError(""); } }}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined}
        className={isEating ? "flex-1 justify-end bg-black/35" : "flex-1 justify-center bg-black/50 px-6"}>
      <ScrollView className={isEating ? "max-h-[88%] rounded-t-3xl border-t border-line bg-surface" : "max-h-[90%] rounded-3xl bg-surface"}
        style={{ flexGrow: 0 }} contentContainerClassName={isEating ? "gap-3 px-5 pt-3" : "gap-4 p-6"}
        contentContainerStyle={isEating ? { paddingBottom: Math.max(20, bottomInset + 12) } : undefined}
        keyboardShouldPersistTaps="handled">
      {isEating ? <>
        <View className="h-1 w-8 self-center rounded-full bg-line" />
        <View className="flex-row items-center gap-3">
          <View className="flex-1">
            <Text className="text-xl font-bold text-ink" accessibilityRole="header">{selection?.meal.food_name}</Text>
            <Text className="mt-0.5 text-sm text-copy-muted">当前剩 {selection?.meal.remaining_servings} 份</Text>
          </View>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="关闭份量卡片" disabled={saving}
            onPress={() => { setSelection(null); setSubmitError(""); }}
            className="h-11 w-11 items-center justify-center rounded-full bg-background">
            <Text className="text-xl text-copy-muted">×</Text>
          </TouchableOpacity>
        </View>
      </> : <>
        <Text className="text-xl font-bold text-ink">{selection?.editTime ? "纠正实际制作用时" : selection?.type === "discard" ? "记录丢弃" : "调整计划"}</Text>
        {selection && <Text className="text-ink">{selection.meal.food_name} · 剩余 {selection.meal.remaining_servings} 份</Text>}
      </>}
      {!selection?.editTime && selection?.meal.allocations?.some(row => row.status === "active") ? <View className="gap-2">
        <Text className="text-copy-muted">选择餐次安排</Text>
        {unallocated > 0 ? <TouchableOpacity accessibilityRole="radio" accessibilityState={{ checked: allocationId === "unallocated" }}
          onPress={() => { setAllocationId("unallocated"); setCustomPortion(false); setServings(String(Math.min(1, unallocated))); }}>
          <Text className="text-brand">未安排的份量</Text>
        </TouchableOpacity> : null}
        {selection.meal.allocations.filter(row => row.status === "active").map(row => <TouchableOpacity key={row.id} accessibilityRole="radio" accessibilityState={{ checked: allocationId === row.id }} accessibilityLabel={`选择餐次 ${row.plannedDate} ${mealLabel(row.mealType)}`} onPress={() => {
          setAllocationId(row.id); setCustomPortion(false); setServings(String(Math.min(1, row.remainingServings))); if (selection.type === "reschedule") setDate(row.plannedDate);
        }}><Text className={allocationId === row.id ? "text-brand font-bold" : "text-ink"}>{row.plannedDate} · {mealLabel(row.mealType)} · 剩余 {row.remainingServings} 份</Text></TouchableOpacity>)}
      </View> : null}
      {isEating && !needsAllocation ? <>
        <View className="flex-row gap-2">
          {portions.map(option => {
            const selected = !showCustomPortion && entered === option.value;
            return <TouchableOpacity key={option.value} accessibilityRole="button" accessibilityState={{ selected }}
              disabled={mutationsBlocked} onPress={() => { setCustomPortion(false); setServings(String(option.value)); setSubmitError(""); }}
              className={`min-h-11 flex-1 items-center justify-center rounded-xl border ${selected ? "border-brand bg-brand-soft" : "border-line bg-background"}`}>
              <Text className={selected ? "font-bold text-brand" : "text-ink"}>{option.label}</Text>
            </TouchableOpacity>;
          })}
          <TouchableOpacity accessibilityRole="button" accessibilityState={{ selected: showCustomPortion }}
            disabled={mutationsBlocked} onPress={() => setCustomPortion(true)}
            className={`min-h-11 flex-1 items-center justify-center rounded-xl border ${showCustomPortion ? "border-brand bg-brand-soft" : "border-line bg-background"}`}>
            <Text className={showCustomPortion ? "font-bold text-brand" : "text-ink"}>自定义</Text>
          </TouchableOpacity>
        </View>
        {showCustomPortion && <TextInput accessibilityLabel="食用或丢弃份量" value={servings} onChangeText={value => { setCustomPortion(true); setServings(value); setSubmitError(""); }}
          keyboardType="decimal-pad" className="min-h-11 rounded-xl border border-line px-3 text-ink" />}
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="修改食用日期" accessibilityState={{ expanded: editingDate }}
          disabled={mutationsBlocked} onPress={() => setEditingDate(value => !value)}
          className="min-h-11 flex-row items-center justify-between border-b border-line">
          <Text className="text-sm text-copy-muted">食用日期</Text>
          <Text className="text-sm font-semibold text-ink">{(date === toLocalDateKey() ? "今天" : date) + (editingDate ? "  ▴" : "  ▾")}</Text>
        </TouchableOpacity>
        {editingDate && <TextInput accessibilityLabel="日期" placeholder="YYYY-MM-DD" value={date} onChangeText={setDate}
          className="min-h-11 rounded-xl border border-line px-3 text-ink" />}
        {canPreviewEat && selection && <Text className="text-sm text-copy-muted">
          {`吃${entered === 0.5 ? "半份" : entered === 1 ? "一份" : " " + entered + " 份"} · 还剩 ${subtractQuantityValues(selection.meal.remaining_servings, entered)} 份`}
        </Text>}
      </> : null}
      {selection?.type === "discard" ? <><Text className="text-copy-muted">丢弃份量（不记入饮食）</Text>
        <TextInput accessibilityLabel="食用或丢弃份量" value={servings} onChangeText={value => { setServings(value); setSubmitError(""); }} keyboardType="decimal-pad" className="border border-line rounded-xl p-3 text-ink" />
      </> : null}
      {selection?.editTime ? <><Text className="text-copy-muted">用户报告分钟，留空清除误记</Text><TextInput accessibilityLabel="纠正实际制作分钟" value={reportedMinutes} onChangeText={setReportedMinutes} keyboardType="number-pad" className="border border-line rounded-xl p-3 text-ink" /></> : selection && !isEating ? <>
      <Text className="text-copy-muted">{selection.type === "reschedule" ? "计划日期" : "实际日期"}（YYYY-MM-DD）</Text><TextInput accessibilityLabel="日期" value={date} onChangeText={setDate} className="border border-line rounded-xl p-3 text-ink" /></> : null}
      {!!submitError && <Text accessibilityRole="alert" className="text-critical">{submitError}</Text>}
      <TouchableOpacity disabled={mutationsBlocked} onPress={() => void submit()} className="bg-brand-fill rounded-xl p-3 items-center"><Text className="font-bold text-white">{saving ? "保存中…" : "确认保存"}</Text></TouchableOpacity>
      {!isEating && <TouchableOpacity disabled={saving} onPress={() => { setSelection(null); setSubmitError(""); }}><Text className="text-copy-muted text-center">返回</Text></TouchableOpacity>}
    </ScrollView></KeyboardAvoidingView></Modal>
  </Screen>;
}
