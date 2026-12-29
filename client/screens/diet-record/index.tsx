import { songti } from "@/utils/typography";
import { useActionAlert } from "@/components/useActionAlert";
import { useRefreshOnResume } from "@/hooks/useRefreshOnResume";
import { MEAL_PHOTO_UNCLEAR, readMealPhotoEstimate } from "@/utils/mealPhotoEstimate";
import { useState, useCallback, useEffect, useMemo, useRef } from "react";
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Image,
  ActivityIndicator,
  Modal,
  TextInput,
  Alert,
} from "react-native";
import { Screen } from "@/components/Screen";
import { useHealthSummary } from "@/hooks/useHealthSummary";
import { usePendingDietSave } from "@/hooks/usePendingDietSave";
import { useFocusEffect } from "expo-router";
import { useAuth, useAuthFetch } from "@/contexts/AuthContext";
import { useSafeRouter, useSafeSearchParams } from "@/hooks/useSafeRouter";
import FontAwesome6 from "@/components/ThemedFontAwesome6";
import { addLocalDays, parseDateKey, toLocalDateKey } from "@/utils/date";
import { formatNutritionSummary, summarizeNutrition } from "@/utils/nutritionSummary";
import { WeeklyTrend, type WeekDayMeals } from "./WeeklyTrend";
import TodayWaterCard from "./TodayWaterCard";
import RecordHistoryTotals from "./RecordHistoryTotals";
import { aiApi, ApiError, dietApi, waitForAgentRun, type DietRecord } from "@/services/api";

import * as ImagePicker from "expo-image-picker";

interface PresetFood {
  name: string;
  amount: string;
  calories: string;
  protein: string;
  carbs: string;
  fat: string;
}

const QUICK_PRESETS: PresetFood[] = [
  { name: "水煮蛋", amount: "1个 (约50g)", calories: "70", protein: "6.5", carbs: "0.6", fat: "5" },
  { name: "煎鸡胸肉", amount: "150g", calories: "240", protein: "35", carbs: "0", fat: "4" },
  { name: "全麦面包", amount: "2片 (约70g)", calories: "160", protein: "6", carbs: "28", fat: "2" },
  { name: "无糖黑咖啡", amount: "1杯 (350ml)", calories: "10", protein: "0.5", carbs: "1", fat: "0" },
  { name: "鸡肉鲜蔬沙拉", amount: "1份 (300g)", calories: "320", protein: "25", carbs: "15", fat: "12" },
  { name: "牛奶燕麦粥", amount: "1碗 (250ml)", calories: "220", protein: "10", carbs: "30", fat: "6" },
  { name: "红富士苹果", amount: "1个 (约200g)", calories: "95", protein: "0.4", carbs: "25", fat: "0.3" },
  { name: "低脂无糖酸奶", amount: "1杯 (150g)", calories: "90", protein: "7.5", carbs: "9", fat: "1.5" },
];

const DAY_TIMELINE_HEIGHT = 264;

function currentTimeValue() {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
}

function normalizeRecordedTime(value: string) {
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function weekOffsetForDate(date: Date, today: Date) {
  const daysAgo = Math.max(0, Math.round((today.getTime() - date.getTime()) / 86400000));
  return -Math.floor(daysAgo / 7);
}

type HistoryTarget = { view_date?: unknown; view_record_id?: unknown };
function readServings(value: string) {
  const clean = value.trim().replace(/\s*份$/, "");
  if (!/^\d+(?:\.\d{1,6})?$/.test(clean)) return null;
  const servings = Number(clean);
  return servings > 0 && servings <= 1000 ? servings : null;
}
export default function DietRecordScreen({ embedded = false, historyTarget, panel = "records" }: { embedded?: boolean; historyTarget?: HistoryTarget; panel?: "records" | "stats" }) {
  const router = useSafeRouter();
  const params = useSafeSearchParams<any>();
  const { isAuthenticated, user, sessionGeneration } = useAuth();
  const authFetch = useAuthFetch();
  const pendingSave = usePendingDietSave(user?.id, authFetch);
  const { targetCalories: targetCal, targetLabel } = useHealthSummary();

  const isStats = embedded && panel === "stats";
  const [todayStr, setTodayStr] = useState(() => toLocalDateKey());
  const target = historyTarget ?? params;
  const viewDate = typeof target.view_date === "string" && target.view_date <= todayStr && parseDateKey(target.view_date)
    ? target.view_date : null;
  const rawRecordId = Number(target.view_record_id);
  const viewRecordId = Number.isSafeInteger(rawRecordId) && rawRecordId > 0 ? rawRecordId : null;
  const [selectedDate, setSelectedDate] = useState(viewDate ?? todayStr);
  const followsToday = useRef(!viewDate);
  const selectDay = (date: string, follow = false) => {
    followsToday.current = follow;
    setSelectedDate(date);
  };
  const [weekOffset, setWeekOffset] = useState(() => viewDate
    ? weekOffsetForDate(parseDateKey(viewDate)!, parseDateKey(todayStr)!) : 0);
  const accountScope = useMemo(() => ({ userId: user?.id, isAuthenticated, authFetch, sessionGeneration }), [user?.id, isAuthenticated, authFetch, sessionGeneration]);
  const recordScope = useMemo(() => ({ accountScope, selectedDate }), [accountScope, selectedDate]);
  const actionAlert = useActionAlert(recordScope);
  const weekScope = useMemo(() => ({ accountScope, weekOffset, todayStr }), [accountScope, weekOffset, todayStr]);
  const currentAccountScope = useRef(accountScope);
  const currentRecordScope = useRef(recordScope);
  const currentWeekScope = useRef(weekScope);
  currentAccountScope.current = accountScope;
  currentRecordScope.current = recordScope;
  currentWeekScope.current = weekScope;
  const recordRequest = useRef(0);
  const weekRequest = useRef(0);
  const mounted = useRef(true);
  const formRevision = useRef(0);
  const [recordState, setRecordState] = useState({ scope: recordScope, records: [] as DietRecord[], loading: true, error: false });
  const [weekState, setWeekState] = useState({ scope: weekScope, days: [] as WeekDayMeals[] });
  // Scope the rendered data too: a date/account change must hide old rows before effects run.
  const records = recordState.scope === recordScope ? recordState.records : [];
  const weeklyMeals = weekState.scope === weekScope ? weekState.days : [];
  const loading = recordState.scope !== recordScope || recordState.loading;
  const recordError = recordState.scope === recordScope && recordState.error;
  const [modalVisible, setModalVisible] = useState(false);
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [originalPortion, setOriginalPortion] = useState<string | null>(null);
  const [formAccountScope, setFormAccountScope] = useState(accountScope);
  const [calendarVisible, setCalendarVisible] = useState(false);
  const [timelineExpanded, setTimelineExpanded] = useState(false);
  const [trendExpanded, setTrendExpanded] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  // Form
  const [mealType, setMealType] = useState("");
  const [recordedTime, setRecordedTime] = useState(currentTimeValue);
  const [foodName, setFoodName] = useState("");
  const [amount, setAmount] = useState("1份");
  const [calories, setCalories] = useState("");
  const [protein, setProtein] = useState("");
  const [carbs, setCarbs] = useState("");
  const [fat, setFat] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [aiAnalyzing, setAiAnalyzing] = useState(false);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    formRevision.current += 1;
    setSaving(false);
    setAiAnalyzing(false);
  }, [recordScope]);

  useEffect(() => {
    setModalVisible(false);
    setDetailsExpanded(false);
    setEditingId(null);
    setOriginalPortion(null);
    setMealType("");
    setFoodName("");
    setAmount("1份");
    setCalories("");
    setProtein("");
    setCarbs("");
    setFat("");
    setImageUrl("");
  }, [accountScope]);

  // Receipt links select a saved day without starting a new-entry form.
  useEffect(() => {
    if (!viewDate) return;
    followsToday.current = false;
    setSelectedDate(viewDate);
    setWeekOffset(weekOffsetForDate(parseDateKey(viewDate)!, addLocalDays(0)));
  }, [viewDate, viewRecordId]);

  // 监听路由预填参数
  useEffect(() => {
    if (params.action === "add" && isAuthenticated) {
      const day = toLocalDateKey();
      setTodayStr(day);
      setWeekOffset(0);
      selectDay(day, true);
      openAddModal();
      router.setParams({}, ["action"]);
      return;
    }
    if (params.prefill_food) {
      setEditingId(null);
    setOriginalPortion(null);
      setFormAccountScope(accountScope);
      setFoodName(String(params.prefill_food));
      if (params.prefill_calories !== undefined) setCalories(String(params.prefill_calories));
      if (params.prefill_protein !== undefined) setProtein(String(params.prefill_protein));
      if (params.prefill_carbs !== undefined) setCarbs(String(params.prefill_carbs));
      if (params.prefill_fat !== undefined) setFat(String(params.prefill_fat));
      if (params.prefill_amount) setAmount(String(params.prefill_amount));
      if (params.prefill_meal_type) setMealType(String(params.prefill_meal_type));
      if (params.recorded_at) {
        followsToday.current = false;
        setSelectedDate(String(params.recorded_at));
      }
      setDetailsExpanded(false);
      setModalVisible(true);
      // 预填数据已经进入本地表单状态，立即消费掉一次性路由参数。
      router.setParams({});
    }
  }, [accountScope, isAuthenticated, params, router]);

  // 生成当前浏览周期的 7 天日期数组；weekOffset 为负数时查看更早周期。
  const pastSevenDays = Array.from({ length: 7 }).map((_, i) => {
    const d = addLocalDays(weekOffset * 7 - (6 - i));
    const dateStr = toLocalDateKey(d);
    const dayName = ["日", "一", "二", "三", "四", "五", "六"][d.getDay()];
    const isToday = dateStr === todayStr;
    return { date: d, dateStr, dayNum: d.getDate(), dayName, isToday };
  });

  const calendarMonthStartOffset = (calendarMonth.getDay() + 6) % 7;
  const calendarDays = Array.from({ length: 42 }, (_, index) => {
    const date = addLocalDays(index - calendarMonthStartOffset, calendarMonth);
    const dateStr = toLocalDateKey(date);
    return {
      date,
      dateStr,
      isCurrentMonth: date.getMonth() === calendarMonth.getMonth(),
      isFuture: dateStr > todayStr,
      isToday: dateStr === todayStr,
      isSelected: dateStr === selectedDate,
    };
  });
  const now = new Date();
  const isCalendarCurrentMonth =
    calendarMonth.getFullYear() === now.getFullYear() && calendarMonth.getMonth() === now.getMonth();

  const changeWeek = (delta: -1 | 1) => {
    const nextOffset = Math.min(0, weekOffset + delta);
    setWeekOffset(nextOffset);
    selectDay(toLocalDateKey(addLocalDays(nextOffset * 7)), nextOffset === 0);
  };

  const goToToday = () => {
    setWeekOffset(0);
    selectDay(todayStr, true);
  };

  const openCalendar = () => {
    const selected = parseDateKey(selectedDate) || new Date();
    setCalendarMonth(new Date(selected.getFullYear(), selected.getMonth(), 1));
    setCalendarVisible(true);
  };

  const changeCalendarMonth = (delta: -1 | 1) => {
    setCalendarMonth((current) => {
      const next = new Date(current.getFullYear(), current.getMonth() + delta, 1);
      const currentMonth = new Date(now.getFullYear(), now.getMonth(), 1);
      return next > currentMonth ? current : next;
    });
  };

  const selectCalendarDate = (date: Date) => {
    const today = new Date();
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const selectedStart = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    if (selectedStart > todayStart) return;

    setWeekOffset(weekOffsetForDate(selectedStart, todayStart));
    selectDay(toLocalDateKey(selectedStart), toLocalDateKey(selectedStart) === todayStr);
    setCalendarVisible(false);
  };

  const fetchRecords = useCallback(async () => {
    if (!mounted.current || currentRecordScope.current !== recordScope) return;
    const request = ++recordRequest.current;
    const isCurrent = () => mounted.current && currentRecordScope.current === recordScope && recordRequest.current === request;
    if (!accountScope.isAuthenticated || !accountScope.userId) {
      setRecordState({ scope: recordScope, records: [], loading: false, error: false });
      return;
    }
    try {
      setRecordState(current => ({ scope: recordScope, records: current.scope === recordScope ? current.records : [], loading: true, error: false }));
      const data = await dietApi.list(authFetch, selectedDate);
      if (isCurrent()) setRecordState({ scope: recordScope, records: Array.isArray(data) ? data : [], loading: false, error: false });
    } catch {
      if (isCurrent()) setRecordState(current => ({ ...current, error: true }));
    } finally {
      if (isCurrent()) setRecordState(current => ({ ...current, loading: false }));
    }
  }, [accountScope, authFetch, recordScope, selectedDate]);

  const fetchWeeklyRecordCounts = useCallback(async () => {
    if (!mounted.current || currentWeekScope.current !== weekScope) return;
    const request = ++weekRequest.current;
    if (!accountScope.isAuthenticated || !accountScope.userId) {
      setWeekState({ scope: weekScope, days: [] });
      return;
    }

    const days = Array.from(
      { length: 7 },
      (_, index) => toLocalDateKey(addLocalDays(weekOffset * 7 + index - 6))
    );
    const results = await Promise.allSettled(days.map((date) => dietApi.list(authFetch, date)));
    if (!mounted.current || currentWeekScope.current !== weekScope || weekRequest.current !== request) return;
    setWeekState({ scope: weekScope, days: results.map((result, index) => ({
      key: days[index],
      records: result.status === "fulfilled" && Array.isArray(result.value) ? result.value : null,
    })) });
  }, [accountScope, authFetch, weekOffset, weekScope]);

  useFocusEffect(
    useCallback(() => {
      void fetchRecords();
      return () => { recordRequest.current += 1; };
    }, [fetchRecords])
  );

  useFocusEffect(
    useCallback(() => {
      void fetchWeeklyRecordCounts();
      return () => { weekRequest.current += 1; };
    }, [fetchWeeklyRecordCounts])
  );

  // Let the default embedded journal follow the calendar, never retarget an
  // explicitly opened day, visible form or pending write.
  useEffect(() => {
    if (!embedded || !followsToday.current || selectedDate === todayStr
      || modalVisible || calendarVisible || saving || pendingSave.pending) return;
    setWeekOffset(0);
    setSelectedDate(todayStr);
  }, [embedded, selectedDate, todayStr, modalVisible, calendarVisible, saving, pendingSave.pending]);

  useRefreshOnResume(useCallback(() => {
    setTodayStr(toLocalDateKey());
    if (!accountScope.isAuthenticated || !accountScope.userId) return;
    dietApi.invalidateLists(authFetch);
    void fetchRecords();
    void fetchWeeklyRecordCounts();
  }, [accountScope, authFetch, fetchRecords, fetchWeeklyRecordCounts]));

  const currentRefresh = useRef({ selectedDate, fetchRecords, fetchWeeklyRecordCounts });
  currentRefresh.current = { selectedDate, fetchRecords, fetchWeeklyRecordCounts };
  const refreshAfterMutation = () => {
    if (!mounted.current || currentAccountScope.current !== accountScope) return;
    // A mutation can finish after leaving and returning to its date. Refresh the
    // current queries without letting its old callback alter a newer meal form.
    if (currentRefresh.current.selectedDate === selectedDate) void currentRefresh.current.fetchRecords();
    void currentRefresh.current.fetchWeeklyRecordCounts();
  };

  const openAddModal = (meal = "", time = currentTimeValue()) => {
    setEditingId(null);
    setOriginalPortion(null);
    formRevision.current += 1;
    setFormAccountScope(accountScope);
    setDetailsExpanded(false);
    setSaving(false);
    setAiAnalyzing(false);
    setMealType(meal);
    setRecordedTime(time);
    setFoodName("");
    setAmount("1份");
    setCalories("");
    setProtein("");
    setCarbs("");
    setFat("");
    setImageUrl("");
    setModalVisible(true);
  };

  const openEditModal = (record: DietRecord) => {
    openAddModal(record.meal_type, record.recorded_time?.slice(0, 5) ?? "");
    setEditingId(record.id);
    setFoodName(record.food_name);
    const linked = Boolean(record.prepared_meal_id || record.household_meal_id);
    setOriginalPortion(linked ? record.amount : null);
    setAmount(linked ? record.amount.replace(/\s*份$/, "") : record.amount);
    setCalories(record.calories == null ? "" : String(record.calories));
    setProtein(record.protein == null ? "" : String(record.protein));
    setCarbs(record.carbs == null ? "" : String(record.carbs));
    setFat(record.fat == null ? "" : String(record.fat));
    setImageUrl(record.image_url ?? "");
  };

  const handleBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/profile");
  };

  const applyPreset = (preset: PresetFood) => {
    setFoodName(preset.name);
    setAmount(preset.amount);
    setCalories(preset.calories);
    setProtein(preset.protein);
    setCarbs(preset.carbs);
    setFat(preset.fat);
  };

  const handlePickImageAndRecognize = async () => {
    const revision = formRevision.current;
    const isCurrent = () => mounted.current && currentRecordScope.current === recordScope && formRevision.current === revision;
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        quality: 0.6,
        base64: true,
      });

      if (!isCurrent() || result.canceled || !result.assets?.[0]) return;

      const asset = result.assets[0];
      if (asset.uri) setImageUrl(asset.uri);

      if (!asset.base64) {
        Alert.alert("提示", "图片编码失败，请重试");
        return;
      }

      setAiAnalyzing(true);
      const json = await aiApi.visionFood<{ data?: unknown; run: { id: string; status: string; artifacts?: Array<{ type: string; data: unknown }>; reply?: string; error?: { message?: string } } }>(authFetch, asset.base64);
      if (!isCurrent()) return;
      const run = await waitForAgentRun(authFetch, json.run);
      if (!isCurrent()) return;
      const estimate = run.status === "completed"
        ? readMealPhotoEstimate(run.artifacts?.find((artifact) => artifact.type === "vision")?.data ?? json.data)
        : null;
      if (estimate) setDetailsExpanded(true);
      if (!estimate) {
        Alert.alert("未能识别餐食", MEAL_PHOTO_UNCLEAR);
        return;
      }
      setFoodName(estimate.foodName);
      setAmount(estimate.estimatedWeightGrams === null ? "" : `${estimate.estimatedWeightGrams}g`);
      setCalories(estimate.calories === null ? "" : String(estimate.calories));
      setProtein(estimate.proteinGrams === null ? "" : String(estimate.proteinGrams));
      setCarbs(estimate.carbsGrams === null ? "" : String(estimate.carbsGrams));
      setFat(estimate.fatGrams === null ? "" : String(estimate.fatGrams));
      Alert.alert("请核对识别结果", estimate.nameOnly ? "本次只识别菜名，份量和营养可手动补充。" : "照片只能估算；没有识别的数值留空，不会自动保存。");
    } catch (e: any) {
      if (isCurrent()) Alert.alert("错误", e.message || "识图出现异常");
    } finally {
      if (isCurrent()) setAiAnalyzing(false);
    }
  };

  const openPhotoRecord = () => {
    openAddModal();
    void handlePickImageAndRecognize();
  };

  const handleSave = async () => {
    const revision = formRevision.current;
    const isCurrent = () => mounted.current && currentRecordScope.current === recordScope;
    const isCurrentForm = () => isCurrent() && formRevision.current === revision;
    if (!isCurrent() || !accountScope.isAuthenticated || !accountScope.userId || saving) return;
    if (editingId !== null && originalPortion !== null) {
      const next = readServings(amount), previous = readServings(originalPortion);
      if (!next || !previous) { actionAlert.show("份量无效", "请填写大于 0 的有效份量，例如 0.5"); return; }
      try {
        setSaving(true);
        await dietApi.correctPortion(authFetch, editingId, next, previous);
        if (isCurrentForm()) setModalVisible(false);
        refreshAfterMutation();
      } catch (e) {
        if (isCurrentForm()) actionAlert.show("未能更正食用份量", e instanceof ApiError ? e.message : "网络异常，可用相同份量再试一次");
      } finally {
        if (isCurrentForm()) setSaving(false);
      }
      return;
    }
    if (!foodName.trim()) {
      actionAlert.show("提示", "请输入食物名称");
      return;
    }
    const normalizedTime = normalizeRecordedTime(recordedTime);
    if (!normalizedTime && (editingId === null || recordedTime.trim())) {
      actionAlert.show("提示", "请填写有效时间，例如 08:30");
      return;
    }
    const parseNullableNumber = (value: string): number | null | "invalid" => {
      if (!value.trim()) return null;
      const parsed = Number(value);
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : "invalid";
    };
    const parsedCalories = parseNullableNumber(calories);
    const parsedProtein = parseNullableNumber(protein);
    const parsedCarbs = parseNullableNumber(carbs);
    const parsedFat = parseNullableNumber(fat);
    if (parsedCalories === "invalid" || parsedProtein === "invalid" || parsedCarbs === "invalid" || parsedFat === "invalid") {
      actionAlert.show("提示", "热量和营养素数值必须为大于等于 0 的有效数字");
      return;
    }
    try {
      setSaving(true);
      const payload = {
        meal_type: mealType.trim(),
        food_name: foodName,
        amount,
        calories: parsedCalories,
        protein: parsedProtein,
        carbs: parsedCarbs,
        fat: parsedFat,
        recorded_at: selectedDate,
        recorded_time: normalizedTime,
        image_url: imageUrl.trim() || null,
      };

      if (editingId !== null) await dietApi.update(authFetch, editingId, payload);
      else await pendingSave.save(payload);
      if (isCurrentForm()) setModalVisible(false);
      refreshAfterMutation();
    } catch (e) {
      if (isCurrentForm()) actionAlert.show("错误", e instanceof ApiError ? e.message : "网络异常");
    } finally {
      if (isCurrentForm()) setSaving(false);
    }
  };

  const handleDelete = (id: number) => {
    const record = records.find(item => item.id === id);
    const isCurrent = () => mounted.current && currentRecordScope.current === recordScope;
    const remove = async (mode?: "undo_eating" | "delete_intake") => {
      if (!isCurrent()) return;
      try {
        await dietApi.remove(authFetch, id, mode);
        refreshAfterMutation();
      } catch (error) {
        if (isCurrent()) actionAlert.show("未能处理记录", error instanceof Error ? error.message : "请稍后重试");
      }
    };
    if (record?.prepared_meal_id || record?.household_meal_id) {
      actionAlert.show("处理关联食用记录", "撤销误记：恢复待吃份量并删除摄入，制作时消耗的原料不返还。仅删除摄入：仍保留食用事实，待吃份量不变。", [
        { text: "取消", style: "cancel" },
        { text: "仅删除摄入", style: "destructive", onPress: () => void remove("delete_intake") },
        { text: "撤销误记食用", onPress: () => void remove("undo_eating") },
      ]);
    } else {
      actionAlert.show("确认删除", "要删除此打卡记录吗？", [
        { text: "取消", style: "cancel" },
        { text: "删除", style: "destructive", onPress: () => void remove() },
      ]);
    }
  };

  const dayCalories = summarizeNutrition(records.map(r => r.calories));
  const dayProtein = summarizeNutrition(records.map(r => r.protein));
  const dayCarbs = summarizeNutrition(records.map(r => r.carbs));
  const dayFat = summarizeNutrition(records.map(r => r.fat));
  const sortedRecords = [...records].sort((a, b) => {
    if (!a.recorded_time) return b.recorded_time ? 1 : 0;
    if (!b.recorded_time) return -1;
    return a.recorded_time.localeCompare(b.recorded_time);
  });
  const timePosition = (time?: string | null) => {
    if (!time) return 0;
    const [hours, minutes] = time.split(":").map(Number);
    return Math.min(DAY_TIMELINE_HEIGHT - 12, Math.max(0, ((hours * 60 + minutes) / (24 * 60)) * DAY_TIMELINE_HEIGHT));
  };

  const completeCalories = !dayCalories.incomplete && dayCalories.total != null;
  const progressPercent = completeCalories ? Math.min(Math.round((dayCalories.total! / targetCal) * 100), 100) : null;
  const remainingCal = completeCalories ? Math.max(0, targetCal - dayCalories.total!) : null;
  const isSelectedToday = selectedDate === todayStr;
  const relativeDay = isSelectedToday ? "今天" : selectedDate === toLocalDateKey(addLocalDays(-1,parseDateKey(todayStr)!)) ? "昨天" : selectedDate === toLocalDateKey(addLocalDays(-2,parseDateKey(todayStr)!)) ? "前天" : "这天";
  const incompleteNutritionCount = sortedRecords.filter(r => [r.calories,r.protein,r.carbs,r.fat].some(v => v == null)).length;
  const optionalFilled = Boolean(mealType || calories || protein || carbs || fat || imageUrl);
  const selectedMonth = parseDateKey(selectedDate) || new Date();

  const handleCloseModal = () => {
    formRevision.current += 1;
    setModalVisible(false);
    setDetailsExpanded(false);
    router.setParams({});
  };

  const formattedSelectedDateText = () => {
    const d = parseDateKey(selectedDate) || new Date();
    const m = d.getMonth() + 1;
    const dateNum = d.getDate();
    const dayName = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"][d.getDay()];
    return `${m}月${dateNum}日 ${dayName}`;
  };

  if (!isAuthenticated) {
    return (
      <Screen safeAreaEdges={embedded ? ["left", "right"] : undefined}>
        <View className="flex-1 items-center justify-center p-6">
          <View className="w-16 h-16 rounded-full bg-brand/10 items-center justify-center mb-4">
            <FontAwesome6 name="utensils" size={28} colorClassName="accent-brand" />
          </View>
          <Text className="text-xl font-bold text-ink">饮食打卡日志</Text>
          <Text className="text-sm text-copy-muted text-center mt-2 mb-6 px-4 leading-5">
            登录后精准管理每日卡路里、记录三餐摄入与三大营养素分配。
          </Text>
          <TouchableOpacity
            onPress={() => router.push("/login", { returnTo: embedded ? { pathname: "/recipes", params: { section: panel } } : { pathname: "/diet-record", ...(params.action === "add" ? { params: { action: "add" } } : {}) } })}
            className="bg-brand-fill px-8 py-3.5 rounded-2xl active:opacity-90 shadow-sm"
          >
            <Text className="text-sm font-bold text-white">立即登录</Text>
          </TouchableOpacity>
        </View>
      </Screen>
    );
  }

  return (
    <Screen safeAreaEdges={embedded ? ["left", "right"] : undefined}>
      <View className="flex-1">
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: embedded ? 130 : 32, width: "100%", maxWidth: 780, alignSelf: "center" }}>
          {pendingSave.pending ? <View className="mx-5 mb-4 gap-3 rounded-2xl bg-warm-soft p-4"><Text className="font-bold text-ink">上次记录尚未确认保存</Text><Text className="text-copy-muted">{pendingSave.pending.recorded_at} · {pendingSave.pending.food_name} · {pendingSave.pending.amount}</Text><TouchableOpacity accessibilityRole="button" disabled={saving} onPress={() => {
            const scope = accountScope; setSaving(true);
            void pendingSave.save().then(record => { if (mounted.current && currentAccountScope.current === scope) { selectDay(record.recorded_at, record.recorded_at === todayStr); refreshAfterMutation(); } }).catch(reason => { if (mounted.current && currentAccountScope.current === scope) actionAlert.show("保存失败", reason instanceof Error ? reason.message : "请重试"); }).finally(() => { if (mounted.current && currentAccountScope.current === scope) setSaving(false); });
          }}><Text className="font-bold text-brand">重试保存上次记录</Text></TouchableOpacity></View> : null}
          {pendingSave.error ? <Text accessibilityRole="alert" className="mx-5 mb-3 text-critical">{pendingSave.error}</Text> : null}
          {(!embedded || isStats) && <View className="flex-row items-center px-4 pb-1 pt-2">
            {!embedded && <TouchableOpacity onPress={handleBack} accessibilityRole="button" accessibilityLabel="返回" className="h-11 w-11 items-center justify-center rounded-full border border-line bg-surface"><FontAwesome6 name="chevron-left" size={13} colorClassName="accent-ink" /></TouchableOpacity>}
            <View className={!embedded ? "ml-2 flex-1" : "flex-1"}><Text className="text-base font-bold text-ink">{isStats ? formattedSelectedDateText() : "饮食记录"}</Text></View>
          </View>}
          <View className="mx-4 border-b border-line pb-2 pt-1">
            <View className="flex-row items-center justify-between">
              <TouchableOpacity onPress={openCalendar} accessibilityRole="button" accessibilityLabel="打开月历选择日期" className="min-h-11 flex-row items-center gap-2 pr-2">
                <Text className="text-base font-bold text-ink">{selectedMonth.getFullYear()}年{selectedMonth.getMonth()+1}月</Text><FontAwesome6 name="chevron-down" size={10} colorClassName="accent-ink" />
              </TouchableOpacity>
              <View className="flex-row items-center">
                {!isSelectedToday && <TouchableOpacity onPress={goToToday} accessibilityRole="button" accessibilityLabel="回今天" className="min-h-11 justify-center px-1"><Text className="rounded-full bg-brand-soft px-2 py-1.5 text-xs font-semibold text-brand">回今天</Text></TouchableOpacity>}
                <TouchableOpacity onPress={() => changeWeek(-1)} accessibilityRole="button" accessibilityLabel="查看更早七天" className="h-11 w-11 items-center justify-center"><FontAwesome6 name="chevron-left" size={12} colorClassName="accent-ink" /></TouchableOpacity>
                <TouchableOpacity onPress={() => changeWeek(1)} disabled={weekOffset === 0} accessibilityRole="button" accessibilityLabel="查看较新七天" accessibilityState={{ disabled: weekOffset === 0 }} className={"h-11 w-11 items-center justify-center " + (weekOffset === 0 ? "opacity-35" : "")}><FontAwesome6 name="chevron-right" size={12} colorClassName="accent-ink" /></TouchableOpacity>
              </View>
            </View>
            <View className="flex-row">
              {pastSevenDays.map(item => {
                const isSelected = item.dateStr === selectedDate;
                const hasRecord = (weeklyMeals.find(day => day.key === item.dateStr)?.records?.length ?? 0)>0;
                return <TouchableOpacity key={item.dateStr} onPress={() => selectDay(item.dateStr,item.dateStr === todayStr)} accessibilityRole="button" accessibilityState={{selected:isSelected}} accessibilityLabel={(item.isToday ? "今天" : "周"+item.dayName)+" "+item.dayNum+"日"} className={"min-h-[60px] flex-1 items-center justify-center gap-1 rounded-2xl pb-2 "+(isSelected ? "bg-surface":"")}>
                  <Text className={"text-xs " + (isSelected||item.isToday ? "font-semibold text-brand" : "text-copy-muted")}>{item.dayName}</Text>
                  <View className={"h-7 w-7 items-center justify-center rounded-full "+(isSelected?"bg-brand-fill":item.isToday?"border border-brand":"")}><Text className={"text-sm "+(isSelected?"font-bold text-white":item.isToday?"font-bold text-brand":"text-ink")}>{item.dayNum}</Text></View>
                  <View className={"absolute bottom-1 h-1 w-1 rounded-full "+(hasRecord?"bg-brand-fill":"bg-transparent")} />
                </TouchableOpacity>;
              })}
            </View>
          </View>
          {!isStats && <View className="mx-4 border-b border-line pb-3 pt-4">
            <View className="flex-row flex-wrap items-baseline gap-x-2 gap-y-1">
              <Text style={songti} className="text-xl font-bold text-brand-strong">{relativeDay}</Text>
              <Text className="text-xs text-copy-muted">{formattedSelectedDateText()}{!loading && !recordError ? " · 共 " + sortedRecords.length + " 条" : ""}</Text>
            </View>
            <View className="mt-1 flex-row flex-wrap items-center gap-x-2">
              <TouchableOpacity onPress={() => openAddModal()} accessibilityRole="button" accessibilityLabel="记录一餐" className="min-h-11 flex-row items-center">
                <View className="flex-row items-center gap-1.5 rounded-full border border-line bg-kitchen-sand px-3 py-2"><FontAwesome6 name="plus" size={12} colorClassName="accent-ink" /><Text className="text-xs font-medium text-ink">{isSelectedToday ? "记一餐" : "补记一餐"}</Text></View>
              </TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel={sortedRecords.length ? "拍照记餐" : "拍照识别第一餐"} onPress={openPhotoRecord} className="min-h-11 flex-row items-center">
                <View className="flex-row items-center gap-1.5 rounded-full border border-line px-3 py-2"><FontAwesome6 name="camera" size={12} colorClassName="accent-brand" /><Text className="text-xs font-medium text-brand">{isSelectedToday ? "拍照记餐" : "拍照"}</Text></View>
              </TouchableOpacity>
              {isSelectedToday && <TouchableOpacity accessibilityRole="button" accessibilityLabel="查看待吃餐" onPress={() => router.push("/prepared-meals")} className="min-h-11 flex-row items-center gap-1 px-1"><Text className="text-xs font-medium text-brand">待吃餐</Text><FontAwesome6 name="arrow-up-right-from-square" size={10} colorClassName="accent-brand" /></TouchableOpacity>}
            </View>
            {!loading && !recordError && sortedRecords.length > 0 && <View className="mt-2 gap-1.5">
              <View className="flex-row flex-wrap items-end justify-between gap-x-2 gap-y-2">
                <View className="flex-row items-baseline gap-1"><Text style={songti} className="text-3xl font-semibold text-ink">{formatNutritionSummary(dayCalories, "")}</Text>{dayCalories.total != null && <Text className="text-xs text-copy-muted">kcal</Text>}</View>
                <View className="flex-row gap-3">
                  {[{label:"蛋白质",summary:dayProtein},{label:"碳水",summary:dayCarbs},{label:"脂肪",summary:dayFat}].map(metric =>
                    <View key={metric.label} className="items-start"><Text className="text-[11px] text-copy-muted">{metric.label}</Text><Text className="mt-0.5 text-sm font-bold text-ink">{formatNutritionSummary(metric.summary, " g")}</Text></View>)}
                </View>
              </View>
              {remainingCal != null && <Text className="text-xs text-copy-muted">{remainingCal > 0 ? targetLabel + " · 剩余可摄入 " + formatNutritionSummary({total:remainingCal,incomplete:false}," kcal") : targetLabel + " · 目标已达成"}</Text>}
              {incompleteNutritionCount > 0 && <View className="self-start rounded-xl bg-warm-soft px-2.5 py-1.5"><Text className="text-[11px] leading-4 text-warm">{remainingCal == null ? "热量数据不全 · 暂不计算剩余额度 · " : ""}{incompleteNutritionCount} 条营养未完整填写，仅汇总已知项</Text></View>}
            </View>}
          </View>}
          {isStats && !loading && !recordError && sortedRecords.length > 0 ? (
            <View className="mx-5 mt-3 rounded-xl bg-brand-soft px-3.5 py-3">
              <View className="flex-row flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <Text className="text-xs font-bold text-brand">{isSelectedToday ? "今日营养汇总" : "当日营养汇总"}</Text>
                <Text className="text-sm font-bold text-ink"><Text>{formatNutritionSummary(dayCalories, "")}</Text> / {targetCal} kcal</Text>
              </View>
              <View className="mt-1.5 flex-row flex-wrap justify-between gap-x-3 gap-y-1">
                {[
                  { label: "蛋白质", summary: dayProtein },
                  { label: "碳水", summary: dayCarbs },
                  { label: "脂肪", summary: dayFat },
                ].map(metric => (
                  <Text key={metric.label} className="text-xs text-copy-muted">{metric.label} <Text className="font-bold text-ink">{formatNutritionSummary(metric.summary, " g")}</Text></Text>
                ))}
              </View>
              {progressPercent != null ? (
                <View className="mt-2 h-1 overflow-hidden rounded-full bg-brand/10">
                  <View className="h-full rounded-full bg-brand-fill" style={{ width: `${progressPercent}%` }} />
                </View>
              ) : null}
              <Text className="mt-1.5 text-[10px] text-copy-muted">
                {remainingCal == null ? "热量数据不全 · 暂不计算剩余额度" : remainingCal > 0 ? `${targetLabel} · 剩余可摄入 ${formatNutritionSummary({ total: remainingCal, incomplete: false }, " kcal")}` : `${targetLabel} · 目标已达成`}
              </Text>
            </View>
          ) : null}

          {recordError && <View className="mx-4 mt-3 gap-1 rounded-xl bg-warm-soft p-3">
            <Text accessibilityRole="alert" className="text-sm font-bold text-ink">未能读取当日食记</Text><Text className="text-xs text-copy-muted">连接暂时中断，此处不显示可能过时的记录。</Text>
            <TouchableOpacity accessibilityRole="button" onPress={() => {dietApi.invalidateLists(authFetch);void fetchRecords();void fetchWeeklyRecordCounts();}} className="min-h-11 self-start justify-center"><Text className="font-bold text-brand">重新加载</Text></TouchableOpacity>
          </View>}
          {!isStats && !recordError && <View className="mx-4" accessibilityLabel={isSelectedToday ? "今天吃了什么" : "这天吃了什么"}>
            {loading ? <View className="items-center py-9"><ActivityIndicator size="large" colorClassName="accent-brand" /><Text className="mt-2 text-xs text-copy-muted">读取饮食记录中...</Text></View>
              : sortedRecords.length ? sortedRecords.map((record,index) => {
                const linked=Boolean(record.prepared_meal_id || record.household_meal_id);
                const nutrition=[record.calories==null?null:record.calories+" kcal",record.protein==null?null:"蛋白 "+record.protein+"g",record.carbs==null?null:"碳水 "+record.carbs+"g",record.fat==null?null:"脂肪 "+record.fat+"g"].filter(Boolean).join(" · ");
                return <View key={record.id} className={"flex-row items-start border-line py-3.5 "+(index?"border-t ":"")+(selectedDate===viewDate&&record.id===viewRecordId?"border-l-2 border-brand bg-brand/10 pl-1":"")}>
                  <View className="w-[54px] shrink-0 pr-1.5 pt-0.5"><Text className={record.recorded_time?"text-sm font-bold text-ink":"text-xs text-copy-muted"}>{record.recorded_time?.slice(0,5)||"时间未记"}</Text>{Boolean(record.meal_type)&&<Text className="mt-0.5 text-[11px] text-copy-muted">{record.meal_type}</Text>}</View>
                  <TouchableOpacity onPress={()=>openEditModal(record)} accessibilityRole="button" accessibilityLabel={(linked?"更正份量":"编辑")+record.food_name} className="min-w-0 flex-1 flex-row items-start gap-2">
                    <View className="min-w-0 flex-1 gap-1"><View className="flex-row flex-wrap items-baseline gap-x-2 gap-y-1"><Text className="text-[15px] font-bold text-ink">{record.food_name}</Text>{Boolean(record.amount)&&<Text className="text-xs text-copy-muted">{record.amount}</Text>}</View>
                      {linked&&<View className="self-start flex-row items-center gap-1 rounded-full bg-brand-soft px-2 py-1"><FontAwesome6 name="link" size={9} colorClassName="accent-brand" /><Text className="text-[10px] text-brand">{record.prepared_meal_id?"来自待吃餐":"来自家庭餐"}</Text></View>}
                      <Text className="text-xs leading-5 text-copy-muted">{nutrition||"未记录营养"}</Text>
                    </View>{record.image_url?<Image source={{uri:record.image_url}} className="h-11 w-11 rounded-xl bg-kitchen-sand"/>:null}
                  </TouchableOpacity>
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel={"用这条食记晒饭 "+record.food_name} onPress={() => router.push("/post-create", { source: "diet:" + record.id })} className="min-h-11 justify-center"><Text className="text-xs font-bold text-brand">晒饭</Text></TouchableOpacity>
                  <TouchableOpacity onPress={()=>openEditModal(record)} accessibilityRole="button" accessibilityLabel={"操作"+record.food_name} className="h-11 w-9 shrink-0 items-center justify-center"><FontAwesome6 name="ellipsis-vertical" size={14} colorClassName="accent-copy-muted" /></TouchableOpacity>
                </View>;
              }) : <View className="items-center gap-2 py-10"><FontAwesome6 name="utensils" size={24} colorClassName="accent-copy-muted"/><Text className="text-sm font-bold text-ink">还没有饮食记录</Text><Text className="text-xs text-copy-muted">{isSelectedToday?"记录今天的第一餐":"为这一天补记一餐"}</Text><TouchableOpacity accessibilityRole="button" accessibilityLabel="手动记录第一餐" onPress={()=>openAddModal()} className="min-h-11 justify-center"><Text className="text-sm font-bold text-brand">手动记录</Text></TouchableOpacity></View>}
          </View>}
          {isStats && <TodayWaterCard key={`${user?.id}:${sessionGeneration}:${todayStr}`} date={todayStr} />}
          {isStats && <RecordHistoryTotals key={`${user?.id}:${sessionGeneration}`} today={todayStr} recordCount={sortedRecords.length} />}

          {(!embedded || isStats) && <>
          <View className="mx-5 mt-3 overflow-hidden rounded-xl border border-line bg-surface">
            {isStats ? <Text className="px-4 pb-2 pt-3 text-xs font-bold text-ink">7 日热量趋势</Text>
            : <TouchableOpacity accessibilityRole="button" accessibilityLabel="7 日热量趋势"
              accessibilityState={{ expanded: trendExpanded }} onPress={() => setTrendExpanded(value => !value)}
              className="min-h-11 flex-row items-center justify-between px-3.5">
              <Text className="text-xs font-bold text-ink">7 日热量趋势</Text>
              <FontAwesome6 name={trendExpanded ? "chevron-up" : "chevron-down"} size={10} colorClassName="accent-copy-muted" />
            </TouchableOpacity>}
            {isStats || trendExpanded ? weeklyMeals.length ? <WeeklyTrend days={weeklyMeals} />
              : <Text className="px-4 pb-4 text-xs text-copy-muted">正在读取这 7 天的记录…</Text> : null}
          </View>

          <View className="mx-5 mt-3 overflow-hidden rounded-xl border border-line bg-surface">
            <TouchableOpacity accessibilityRole="button" accessibilityState={{ expanded: timelineExpanded }} onPress={() => setTimelineExpanded(value => !value)} className="min-h-11 flex-row items-center justify-between px-3.5">
              <Text className="text-xs font-bold text-ink">24 小时饮食时间图</Text>
              <FontAwesome6 name={timelineExpanded ? "chevron-up" : "chevron-down"} size={10} colorClassName="accent-copy-muted" />
            </TouchableOpacity>
            {timelineExpanded ? (
            <View className="border-t border-line/70 px-4 pb-4 pt-3">
              <View className="flex-row items-start justify-between">
                <View>
                  <Text className="text-sm font-black text-ink">进食时刻</Text>
                  <Text className="mt-0.5 text-[10px] text-copy-muted">
                    {sortedRecords.length > 0 ? "餐点已按实际进食时间落位" : "记录后，餐点会出现在对应时间"}
                  </Text>
                </View>
                <View className="rounded-full bg-canvas px-2.5 py-1">
                  <Text className="text-[10px] font-bold text-copy-muted">00:00—24:00</Text>
                </View>
              </View>

              <View className="relative mt-4" style={{ height: DAY_TIMELINE_HEIGHT }}>
                {[
                  { label: "早餐", start: 6, end: 10 },
                  { label: "午餐", start: 11, end: 14 },
                  { label: "晚餐", start: 17, end: 21 },
                ].map((period) => (
                  <View
                    key={period.label}
                    className="absolute left-12 right-0 rounded-xl bg-background-secondary px-2 py-1"
                    style={{
                      top: (period.start / 24) * DAY_TIMELINE_HEIGHT,
                      height: ((period.end - period.start) / 24) * DAY_TIMELINE_HEIGHT,
                    }}
                  >
                    <Text className="text-right text-[9px] font-bold text-brand/35">{period.label}</Text>
                  </View>
                ))}

                {[0, 4, 8, 12, 16, 20, 24].map((hour) => {
                  const top = Math.min(DAY_TIMELINE_HEIGHT - 12, Math.max(0, (hour / 24) * DAY_TIMELINE_HEIGHT - 6));
                  return (
                    <View key={hour} className="absolute left-0 right-0 flex-row items-center" style={{ top }}>
                      <Text className="w-10 text-[9px] font-bold text-copy-muted/60">{String(hour).padStart(2, "0")}:00</Text>
                      <View className="ml-2 h-px flex-1 bg-line/70" />
                    </View>
                  );
                })}

                {isSelectedToday ? (
                  <View
                    className="absolute left-12 right-0 flex-row items-center"
                    style={{ top: timePosition(currentTimeValue()) }}
                  >
                    <View className="h-2 w-2 rounded-full bg-highlight" />
                    <View className="h-px flex-1 bg-highlight/70" />
                    <Text className="ml-1 text-[9px] font-black text-warm">现在</Text>
                  </View>
                ) : null}

                {sortedRecords.filter((record) => record.recorded_time).map((record) => (
                  <View
                    key={`timeline-${record.id}`}
                    className="absolute left-12 right-0 flex-row items-center"
                    style={{ top: timePosition(record.recorded_time) }}
                  >
                    <View className="h-2.5 w-2.5 rounded-full border-2 border-white bg-brand-fill" />
                    <View className="h-px w-3 bg-brand/40" />
                    <View className="min-w-0 flex-1 rounded-full bg-brand-fill px-2.5 py-1.5">
                      <Text className="text-[9px] font-bold text-white" numberOfLines={1}>
                        {record.recorded_time} · {record.food_name}
                      </Text>
                    </View>
                  </View>
                ))}
              </View>
            </View>
            ) : null}
          </View>
          </>}
        </ScrollView>

        {/* 月历日期选择器 */}
        <Modal
          visible={calendarVisible}
          animationType="fade"
          transparent
          onRequestClose={() => setCalendarVisible(false)}
        >
          <View className="flex-1 bg-black/40 justify-center px-5">
            <View className="bg-surface rounded-[28px] p-5 shadow-xl">
              <View className="flex-row items-center justify-between mb-4">
                <View>
                  <Text className="text-lg font-black text-ink">选择日期</Text>
                  <Text className="text-[11px] text-copy-muted mt-0.5">可以直接跳转到任意历史记录</Text>
                </View>
                <TouchableOpacity
                  onPress={() => setCalendarVisible(false)}
                  accessibilityRole="button"
                  accessibilityLabel="关闭月历"
                  className="w-9 h-9 rounded-full bg-background-secondary items-center justify-center"
                >
                  <FontAwesome6 name="xmark" size={15} colorClassName="accent-copy-muted" />
                </TouchableOpacity>
              </View>

              <View className="flex-row items-center justify-between mb-3">
                <TouchableOpacity
                  onPress={() => changeCalendarMonth(-1)}
                  accessibilityRole="button"
                  accessibilityLabel="上一个月"
                  className="w-10 h-10 rounded-xl bg-background-secondary items-center justify-center active:opacity-70"
                >
                  <FontAwesome6 name="chevron-left" size={12} colorClassName="accent-ink" />
                </TouchableOpacity>
                <Text className="text-base font-black text-ink">
                  {calendarMonth.getFullYear()}年{calendarMonth.getMonth() + 1}月
                </Text>
                <TouchableOpacity
                  onPress={() => changeCalendarMonth(1)}
                  disabled={isCalendarCurrentMonth}
                  accessibilityRole="button"
                  accessibilityLabel="下一个月"
                  accessibilityState={{ disabled: isCalendarCurrentMonth }}
                  className={`w-10 h-10 rounded-xl bg-background-secondary items-center justify-center ${
                    isCalendarCurrentMonth ? "opacity-35" : "active:opacity-70"
                  }`}
                >
                  <FontAwesome6 name="chevron-right" size={12} colorClassName="accent-ink" />
                </TouchableOpacity>
              </View>

              <View className="flex-row mb-1">
                {["一", "二", "三", "四", "五", "六", "日"].map((day) => (
                  <View key={day} className="items-center py-1" style={{ width: "14.2857%" }}>
                    <Text className="text-[10px] font-bold text-copy-muted">{day}</Text>
                  </View>
                ))}
              </View>

              <View className="flex-row flex-wrap">
                {calendarDays.map((item) => (
                  <TouchableOpacity
                    key={item.dateStr}
                    onPress={() => selectCalendarDate(item.date)}
                    disabled={item.isFuture}
                    accessibilityRole="button"
                    accessibilityLabel={`${item.date.getMonth() + 1}月${item.date.getDate()}日${item.isToday ? "，今天" : ""}`}
                    accessibilityState={{ selected: item.isSelected, disabled: item.isFuture }}
                    className="h-11 items-center justify-center"
                    style={{ width: "14.2857%" }}
                  >
                    <View
                      className={`w-9 h-9 rounded-full items-center justify-center ${
                        item.isSelected
                          ? "bg-brand-fill"
                          : item.isToday
                          ? "bg-brand/10 border border-brand"
                          : "bg-transparent"
                      }`}
                    >
                      <Text
                        className={`text-xs font-bold ${
                          item.isSelected
                            ? "text-white"
                            : item.isFuture
                            ? "text-copy-muted/25"
                            : item.isCurrentMonth
                            ? item.isToday
                              ? "text-brand"
                              : "text-ink"
                            : "text-copy-muted/45"
                        }`}
                      >
                        {item.date.getDate()}
                      </Text>
                    </View>
                  </TouchableOpacity>
                ))}
              </View>

              <TouchableOpacity
                onPress={() => selectCalendarDate(new Date())}
                accessibilityRole="button"
                accessibilityLabel="选择今天"
                className="mt-4 py-3 rounded-2xl bg-brand/10 items-center active:opacity-70"
              >
                <Text className="text-sm font-black text-brand">回到今天</Text>
              </TouchableOpacity>
            </View>
          </View>
        </Modal>

        {/* 打卡 Bottom Sheet Modal */}
        <Modal visible={modalVisible && formAccountScope === accountScope} animationType="slide" transparent onRequestClose={handleCloseModal}>
          <View className="flex-1 bg-black/40 justify-end">
            <View className="max-h-[90%] rounded-t-[32px] bg-surface px-5 pb-6 pt-5 shadow-xl">
              <View className="mb-3 flex-row items-center justify-between border-b border-line pb-2">
                <Text className="text-xl font-bold text-brand-strong">{originalPortion!==null?"更正食用份量":editingId===null?(isSelectedToday?"记一餐":"补记历史餐次"):"编辑饮食记录"}</Text>
                <TouchableOpacity onPress={handleCloseModal} accessibilityRole="button" accessibilityLabel="关闭记餐弹层" className="h-11 w-11 items-center justify-center rounded-full bg-canvas"><FontAwesome6 name="xmark" size={16} colorClassName="accent-copy-muted" /></TouchableOpacity>
              </View>
              <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{gap:12,paddingBottom:12}}>
                <View className="rounded-xl bg-brand-soft px-3 py-2.5"><Text className="text-sm font-bold text-brand-strong">{isSelectedToday?"记入今天":"记录日期"} · {selectedMonth.getFullYear()}年{formattedSelectedDateText()}</Text><Text className="mt-0.5 text-[11px] text-brand">{isSelectedToday?"仅写入今日":"仅修改所选日期"}</Text></View>
                {originalPortion!==null?<View className="gap-3"><Text className="text-base font-bold text-ink">{foodName}</Text><Text className="text-sm text-copy-muted">原来记了 {originalPortion}。更正后会同步更新待吃份量和营养，不会再扣一次原料。</Text><TextInput value={amount} onChangeText={setAmount} accessibilityLabel="实际食用份量" keyboardType="decimal-pad" className="rounded-xl border border-line bg-canvas px-4 py-3 text-ink"/></View>:<>
                  <View><Text className="mb-1 text-xs font-semibold text-copy-muted">菜名 *</Text><TextInput value={foodName} onChangeText={setFoodName} accessibilityLabel="食物名称" placeholder="如：牛肉面、番茄炒蛋" className="rounded-xl border border-line bg-canvas px-4 py-3 text-sm text-ink"/></View>
                  <View className="flex-row gap-3">
                    <View className="min-w-0 flex-1"><Text className="mb-1 text-xs font-semibold text-copy-muted">份量</Text><TextInput value={amount} onChangeText={setAmount} accessibilityLabel="份量" placeholder="1份 / 200g" className="rounded-xl border border-line bg-canvas px-3 py-3 text-sm text-ink"/></View>
                    <View className="min-w-0 flex-1"><Text className="mb-1 text-xs font-semibold text-copy-muted">{editingId===null?"进食时间 *":"进食时间（可空）"}</Text><TextInput value={recordedTime} onChangeText={setRecordedTime} accessibilityLabel="进食时间" placeholder="08:30" keyboardType="numbers-and-punctuation" className="rounded-xl border border-line bg-canvas px-3 py-3 text-sm text-ink"/></View>
                  </View>
                  <TouchableOpacity accessibilityRole="button" accessibilityLabel="餐别、营养及其他详情" accessibilityState={{expanded:detailsExpanded}} onPress={()=>setDetailsExpanded(value=>!value)} className="min-h-11 flex-row items-center justify-between border-t border-line pt-2"><View className="min-w-0 flex-1"><Text className="text-sm font-semibold text-brand">餐别、营养及其他详情</Text><Text className="mt-0.5 text-[11px] text-copy-muted">{optionalFilled?"已填写部分详情，可展开查看":"选填 · 可添加照片或填写营养"}</Text></View><FontAwesome6 name={detailsExpanded?"chevron-up":"chevron-down"} size={12} colorClassName="accent-brand" /></TouchableOpacity>
                  {detailsExpanded&&<>
                    <View className="gap-1.5"><Text className="text-xs font-semibold text-copy-muted">餐别（可选）</Text><TextInput value={mealType} onChangeText={setMealType} accessibilityLabel="餐别" placeholder="早餐 / 午餐 / 晚餐" className="rounded-xl border border-line bg-canvas px-3 py-3 text-sm text-ink"/>
                    <View className="flex-row flex-wrap gap-2">{["","早餐","午餐","晚餐","加餐"].map(option=><TouchableOpacity key={option} onPress={()=>setMealType(option)} className={"min-h-11 items-center justify-center rounded-full border px-3 "+(mealType===option?"border-brand bg-brand-soft":"border-line")}><Text className={"text-xs "+(mealType===option?"font-bold text-brand":"text-copy-muted")}>{option||"不指定"}</Text></TouchableOpacity>)}</View></View>
                    <View className="gap-2"><Text className="text-xs font-semibold text-copy-muted">营养信息（选填，未知请留空）</Text>
                      <View className="flex-row gap-2"><View className="min-w-0 flex-1"><Text className="mb-1 text-[11px] text-copy-muted">热量 (kcal)</Text><TextInput value={calories} onChangeText={setCalories} accessibilityLabel="卡路里" keyboardType="numeric" className="rounded-xl border border-line bg-canvas px-3 py-3 text-sm text-ink"/></View><View className="min-w-0 flex-1"><Text className="mb-1 text-[11px] text-copy-muted">蛋白质 (g)</Text><TextInput value={protein} onChangeText={setProtein} accessibilityLabel="蛋白质" keyboardType="numeric" className="rounded-xl border border-line bg-canvas px-3 py-3 text-sm text-ink"/></View></View>
                      <View className="flex-row gap-2"><View className="min-w-0 flex-1"><Text className="mb-1 text-[11px] text-copy-muted">碳水化合物 (g)</Text><TextInput value={carbs} onChangeText={setCarbs} accessibilityLabel="碳水化合物" keyboardType="numeric" className="rounded-xl border border-line bg-canvas px-3 py-3 text-sm text-ink"/></View><View className="min-w-0 flex-1"><Text className="mb-1 text-[11px] text-copy-muted">脂肪 (g)</Text><TextInput value={fat} onChangeText={setFat} accessibilityLabel="脂肪" keyboardType="numeric" className="rounded-xl border border-line bg-canvas px-3 py-3 text-sm text-ink"/></View></View>
                    </View>
                    <TouchableOpacity onPress={handlePickImageAndRecognize} disabled={aiAnalyzing} accessibilityRole="button" accessibilityLabel="AI 智能拍照识菜" className="min-h-11 flex-row items-center justify-between gap-3 rounded-xl border border-line bg-brand-soft px-3 py-2">{imageUrl?<Image source={{uri:imageUrl}} className="h-10 w-10 rounded-lg"/>:<FontAwesome6 name="camera" size={16} colorClassName="accent-brand"/>}<View className="min-w-0 flex-1"><Text className="text-xs font-bold text-brand">AI 智能拍照识菜</Text><Text className="text-[11px] text-copy-muted">选择图片后识别菜名及营养</Text></View>{aiAnalyzing?<ActivityIndicator size="small" colorClassName="accent-brand"/>:<FontAwesome6 name="chevron-right" size={10} colorClassName="accent-brand"/>}</TouchableOpacity>
                    <View className="gap-1.5"><Text className="text-xs font-semibold text-copy-muted">常用健康食物快捷填表</Text><View><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:8}}>{QUICK_PRESETS.map(preset=><TouchableOpacity key={preset.name} onPress={()=>applyPreset(preset)} className="min-h-11 justify-center rounded-xl border border-line bg-canvas px-3"><Text className="text-xs font-bold text-ink">{preset.name}</Text><Text className="text-[10px] text-copy-muted">{preset.calories} kcal</Text></TouchableOpacity>)}</ScrollView></View></View>
                  </>}
                </>}
              </ScrollView>
              <View className="flex-row flex-wrap items-center gap-2 border-t border-line pt-3">
                {editingId!==null&&<TouchableOpacity accessibilityRole="button" accessibilityLabel={"删除"+foodName} onPress={()=>{const id=editingId;handleCloseModal();handleDelete(id);}} className="min-h-11 items-center justify-center rounded-xl border border-line px-3"><Text className="text-xs font-bold text-critical">删除记录</Text></TouchableOpacity>}
                <View className="flex-1"/>
                <TouchableOpacity accessibilityRole="button" onPress={handleCloseModal} className="min-h-11 items-center justify-center rounded-xl border border-line px-4"><Text className="text-sm font-semibold text-ink">取消</Text></TouchableOpacity>
                <TouchableOpacity accessibilityRole="button" onPress={handleSave} disabled={saving} className="min-h-11 min-w-[104px] items-center justify-center rounded-xl bg-brand-fill px-4">{saving?<ActivityIndicator colorClassName="accent-on-brand"/>:<Text className="text-sm font-bold text-white">{editingId===null?"保存这餐":"保存修改"}</Text>}</TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
        {actionAlert.dialog}
      </View>
    </Screen>
  );
}
