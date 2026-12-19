import { useState, useCallback } from "react";
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  Image,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { songti } from "@/utils/typography";
import { SectionTabs } from "@/components/SectionTabs";
import { Screen } from "@/components/Screen";
import { useFocusEffect } from "expo-router";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { useAuth, useAuthFetch } from "@/contexts/AuthContext";
import FontAwesome6 from "@/components/ThemedFontAwesome6";
import { getAvatarSource } from "@/utils/defaultAvatar";
import { addLocalDays, toLocalDateKey } from "@/utils/date";
import { communityApi, dietApi, healthApi, recipesApi } from "@/services/api";
import { ALLERGY_LABELS, hasSafetyProfile, type HealthProfile as SavedHealthProfile } from "@/utils/healthProfile";

const sections = [
  { key: "services", title: "常用服务" },
  { key: "health", title: "健康档案" },
] as const;

const shortcuts = [
  ["饮食记录", "book-open", "/diet-record"],
  ["我的餐单", "calendar-days", "/meal-plans"],
  ["共餐忌口", "users", "/household-dining"],
  ["库存周报", "chart-line", "/inventory-insights"],
  ["烹饪队列", "list-check", "/cooking-queue"],
] as const;

interface UserLevel { level: number; title: string; xp: number; nextXp: number | null; progress: number; }

export default function ProfileScreen() {
  const { user } = useAuth();
  return <ProfileContent key={user?.id ?? "guest"} />;
}

function ProfileContent() {
  const [section, setSection] = useState<typeof sections[number]["key"]>("services");
  const router = useSafeRouter();
  const insets = useSafeAreaInsets();
  const { user, isAuthenticated, isLoading: authLoading, logout } = useAuth();
  const authFetch = useAuthFetch();

  const [healthProfile, setHealthProfile] = useState<SavedHealthProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [logoutModalOpen, setLogoutModalOpen] = useState(false);
  const [favoriteCount, setFavoriteCount] = useState(0);
  const [dietRecordCount, setDietRecordCount] = useState(0);
  const [streakDays, setStreakDays] = useState(0);
  const [followingCount, setFollowingCount] = useState(0);
  const [userLevel, setUserLevel] = useState<UserLevel | null>(null);
  const [loadWarning, setLoadWarning] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    if (!isAuthenticated) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setLoadWarning(null);
    const results = await Promise.allSettled([
      healthApi.profile<SavedHealthProfile>(authFetch),
      dietApi.list(authFetch),
      recipesApi.favoriteCount(authFetch),
      communityApi.following<{ id: number }>(authFetch),
      communityApi.level<UserLevel>(authFetch),
    ]);
    const [healthProfileResult, dietResult, favoriteResult, followingResult, levelResult] = results;
    const failedSections: string[] = [];

    if (favoriteResult.status === "fulfilled") setFavoriteCount(Number(favoriteResult.value?.count || 0));
    else failedSections.push("收藏");
    if (followingResult.status === "fulfilled") setFollowingCount(Array.isArray(followingResult.value) ? followingResult.value.length : 0);
    else failedSections.push("关注");
    if (levelResult.status === "fulfilled") setUserLevel(levelResult.value);
    else failedSections.push("等级");

    if (healthProfileResult.status === "fulfilled") setHealthProfile(healthProfileResult.value);
    else failedSections.push("健康档案");

    if (dietResult.status === "fulfilled") {
      const dietList = Array.isArray(dietResult.value) ? dietResult.value : [];
      setDietRecordCount(dietList.length);
      const recordedDays = new Set(dietList.map(record => record.recorded_at));
      let streak = 0;
      for (let dayOffset = 0; recordedDays.has(toLocalDateKey(addLocalDays(-dayOffset))); dayOffset += 1) streak += 1;
      setStreakDays(streak);
    } else failedSections.push("饮食记录");

    if (failedSections.length > 0) {
      console.warn("Profile partial fetch failure", failedSections);
      setLoadWarning(`${failedSections.join("、")}暂时无法加载，其他资料仍可使用`);
    }
    setLoading(false);
  }, [isAuthenticated, authFetch]);

  useFocusEffect(
    useCallback(() => {
      fetchData();
    }, [fetchData])
  );

  const handleLogout = () => {
    setLogoutModalOpen(true);
  };

  const confirmLogout = async () => {
    setLogoutModalOpen(false);
    await logout();
    router.replace("/login");
  };

  if (!authLoading && !isAuthenticated) {
    return (
      <Screen>
        <View className="flex-1 items-center justify-center px-8">
          <View className="w-20 h-20 rounded-full bg-brand/10 items-center justify-center mb-6 border border-brand/20">
            <FontAwesome6 name="user" size={36} colorClassName="accent-brand" />
          </View>
          <Text style={songti} className="text-2xl font-black text-ink mb-2">
            我的食光
          </Text>
          <Text className="text-sm text-copy-muted text-center mb-8 leading-6 px-4">
            登录后，在这里查看个人资料、收藏菜谱和健康档案。
          </Text>
          <TouchableOpacity
            className="bg-brand-fill px-10 py-4 rounded-2xl w-full items-center shadow-md active:opacity-90"
            onPress={() => router.push("/login")}
          >
            <Text className="text-white text-base font-bold">登录 / 注册</Text>
          </TouchableOpacity>
        </View>
      </Screen>
    );
  }

  if (loading) {
    return (
      <Screen>
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" colorClassName="accent-brand" />
          <Text className="text-xs text-copy-muted mt-2">载入个人档案中...</Text>
        </View>
      </Screen>
    );
  }

  const heightVal = healthProfile?.currentMeasurements?.height_cm?.value ?? null;
  const weightVal = healthProfile?.currentMeasurements?.weight?.value ?? null;
  const bodyFatVal = healthProfile?.currentMeasurements?.body_fat?.value ?? null;
  const calculatedBmi = weightVal != null && heightVal != null
    ? weightVal / Math.pow(heightVal / 100, 2)
    : null;
  const bmi = calculatedBmi;

  const bmiStatus =
    bmi === null
      ? "未设置"
      : bmi < 18.5
      ? "偏瘦"
      : bmi < 24
      ? "正常"
      : bmi < 28
      ? "偏胖"
      : "肥胖";
  const bmiColorClass =
    bmi === null
      ? "text-copy-muted"
      : bmi < 18.5
      ? "text-highlight"
      : bmi < 24
      ? "text-brand"
      : bmi < 28
      ? "text-highlight"
      : "text-critical";

  const safetyProfileSaved = hasSafetyProfile(healthProfile);
  const safetyHighlights = [
    ...(healthProfile?.allergies || []).map((item) => ({
      key: `allergy-${item.name}`,
      label: `${item.name} · ${ALLERGY_LABELS[item.severity]}`,
      danger: item.severity === "severe",
    })),
    ...(healthProfile?.medical_conditions || []).map((item) => ({ key: `condition-${item}`, label: item, danger: true })),
    ...(healthProfile?.medications?.trim() ? [{ key: "medications", label: "用药已记录", danger: true }] : []),
    ...(healthProfile?.dietary_restrictions || []).map((item) => ({ key: `restriction-${item}`, label: item, danger: false })),
  ];
  const visibleSafetyHighlights = safetyHighlights.slice(0, 5);

  const stats = [
    ["连续打卡", streakDays, "/diet-record", "查看连续打卡记录"],
    ["记录餐数", dietRecordCount, "/diet-record", "查看饮食记录"],
    ["收藏菜谱", favoriteCount, "/favorites", "查看收藏菜谱"],
    ["关注好友", followingCount, "/following", "查看关注好友"],
  ] as const;

  return (
    <Screen safeAreaEdges={["top", "left", "right"]}>
      <ScrollView className="bg-canvas" showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: insets.bottom + 106 }}>
        <View className="mx-auto w-full max-w-[600px] px-4 pt-4">
          {loadWarning && (
            <TouchableOpacity accessibilityRole="button" onPress={() => void fetchData()} className="mb-3 rounded-2xl bg-warm-soft p-3">
              <Text className="text-sm font-bold text-ink">{loadWarning} · 点击重试</Text>
            </TouchableOpacity>
          )}
          <View className="pt-3">
            <View className="flex-row items-center">
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="查看我的个人主页"
                onPress={() => user?.id && router.push("/user-profile", { userId: user.id })}
                className="flex-1 flex-row items-center gap-3">
                <Image source={getAvatarSource(user?.avatar_url, user?.id ?? user?.username)}
                  className="h-16 w-16 rounded-full" />
                <View className="flex-1 gap-1">
                  <Text style={songti} numberOfLines={1} className="text-2xl font-black text-ink">{user?.username}</Text>
                  {userLevel?.level != null && (
                    <Text className="text-xs text-copy-muted">
                      Lv.{userLevel.level} · {userLevel.title}
                      {userLevel.xp != null && `   ${userLevel.xp}${userLevel.nextXp ? `/${userLevel.nextXp} XP` : " XP · 已满级"}`}
                    </Text>
                  )}
                </View>
              </TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="编辑个人资料" onPress={() => router.push("/profile-edit")}
                className="h-11 w-11 items-center justify-center">
                <FontAwesome6 name="pen-to-square" size={17} colorClassName="accent-ink" />
              </TouchableOpacity>
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="打开设置" onPress={() => router.push("/settings")}
                className="h-11 w-11 items-center justify-center">
                <FontAwesome6 name="gear" size={17} colorClassName="accent-ink" />
              </TouchableOpacity>
            </View>
            {!!user?.bio?.trim() && <Text numberOfLines={2} className="mt-4 text-sm leading-5 text-copy-muted">{user.bio}</Text>}
            <View className="my-5 flex-row">
              {stats.map(([label, value, path, accessibilityLabel]) => (
                <TouchableOpacity key={label} accessibilityRole="button" accessibilityLabel={accessibilityLabel}
                  accessibilityValue={{ text: String(value) }} onPress={() => router.push(path)}
                  className="min-h-12 flex-1 items-center justify-center gap-1">
                  <Text style={songti} className="text-[22px] font-black text-ink">{value}</Text>
                  <Text className="text-center text-xs text-copy-muted">{label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          <View className="-mx-4">
            <SectionTabs sections={sections} active={section} onSelect={setSection} />
          </View>
          {section === "health" && (
            <View className="pt-5">
              <TouchableOpacity accessibilityRole="button" accessibilityLabel="我的资料与偏好"
                className="min-h-11 flex-row items-center justify-between" onPress={() => router.push("/profile-settings")}>
                <Text style={songti} className="text-lg font-black text-ink">资料与偏好</Text>
                <FontAwesome6 name="chevron-right" size={12} colorClassName="accent-brand" />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => router.push("/health-profile", { section: "safety" })}
                className="mt-4 border-y border-line py-3 active:opacity-85"
                accessibilityRole="button"
                accessibilityLabel={safetyProfileSaved ? "查看饮食安全信息" : "完善饮食安全信息"}
              >
                <View className="flex-row items-center justify-between">
                  <View className="flex-row items-center gap-2.5">
                    <View className={`h-8 w-8 items-center justify-center rounded-xl ${safetyProfileSaved ? "bg-danger-soft" : "bg-brand/10"}`}>
                      <FontAwesome6 name="shield-halved" size={13} colorClassName={safetyProfileSaved ? "accent-critical" : "accent-brand"} />
                    </View>
                    <View>
                      <Text className={`text-xs font-black ${safetyProfileSaved ? "text-critical" : "text-brand"}`}>
                        {safetyProfileSaved ? "饮食安全提醒" : "完善饮食安全信息"}
                      </Text>
                      <Text className="mt-0.5 text-xs text-copy-muted">
                        {safetyProfileSaved ? "推荐时将优先避开以下风险" : "补充过敏、疾病或用药信息"}
                      </Text>
                    </View>
                  </View>
                  <FontAwesome6 name="chevron-right" size={11} colorClassName={safetyProfileSaved ? "accent-critical" : "accent-brand"} />
                </View>
                {safetyProfileSaved ? (
                  <View className="mt-2.5 flex-row flex-wrap gap-1.5 pl-10">
                    {visibleSafetyHighlights.map((item) => (
                      <View key={item.key} className={`rounded-full px-2.5 py-1 ${item.danger ? "bg-danger-soft" : "bg-canvas"}`}>
                        <Text className={`text-xs font-bold ${item.danger ? "text-critical" : "text-copy-muted"}`}>{item.label}</Text>
                      </View>
                    ))}
                    {safetyHighlights.length > visibleSafetyHighlights.length ? (
                      <View className="rounded-full bg-canvas px-2.5 py-1"><Text className="text-xs font-bold text-copy-muted">+{safetyHighlights.length - visibleSafetyHighlights.length} 项</Text></View>
                    ) : null}
                  </View>
                ) : null}
              </TouchableOpacity>

              <View className="mt-4 flex-row items-center justify-between px-0.5">
                <Text className="text-sm font-bold text-ink">身体数据</Text>
                <TouchableOpacity onPress={() => router.push("/health-data")} className="flex-row items-center gap-1" accessibilityRole="button" accessibilityLabel="更新身体数据">
                  <Text className="text-xs font-bold text-brand">更新</Text>
                  <FontAwesome6 name="chevron-right" size={8} colorClassName="accent-brand" />
                </TouchableOpacity>
              </View>

              <TouchableOpacity onPress={() => router.push("/health-data")} className="mt-2.5 flex-row flex-wrap active:opacity-80">
                <HealthStat className="border-b border-r border-line/70" label="身高" value={heightVal == null ? "待完善" : `${heightVal}`} unit={heightVal == null ? "" : "cm"} colorClass={heightVal == null ? "text-copy-muted" : "text-ink"} />
                <HealthStat className="border-b border-line/70" label="体重" value={weightVal == null ? "待完善" : `${weightVal}`} unit={weightVal == null ? "" : "kg"} colorClass={weightVal == null ? "text-copy-muted" : "text-ink"} />
                <HealthStat className="border-r border-line/70" label="体脂率" value={bodyFatVal == null ? "待完善" : `${bodyFatVal}`} unit={bodyFatVal == null ? "" : "%"} colorClass={bodyFatVal == null ? "text-copy-muted" : "text-ink"} />
                <HealthStat
                  className=""
                  label="BMI"
                  value={bmi == null ? "待完善" : bmi.toFixed(1)}
                  unit={bmi == null ? "" : bmiStatus}
                  colorClass={bmi == null ? "text-copy-muted" : bmiColorClass}
                />
              </TouchableOpacity>
            </View>
          )}
          {section === "services" && (
            <>
              <View className="mb-4 pt-2">
                {([
                  ...shortcuts,
                  ["创作中心", "pen-to-square", "/creator-center"],
                  ["健康数据记录", "heart-pulse", "/health-data"],
                  ["帮助与反馈", "comment-dots", "/feedback"],
                  ["系统与隐私设置", "gear", "/settings"],
                ] as const).map(([title, icon, path]) => (
                  <TouchableOpacity key={path} accessibilityRole="button" accessibilityLabel={`打开${title}`} onPress={() => router.push(path)}
                    className="min-h-14 flex-row items-center gap-4 border-b border-line px-1 active:bg-kitchen-sage">
                    <FontAwesome6 name={icon} size={16} colorClassName="accent-brand" />
                    <Text className="flex-1 text-base text-ink">{title}</Text>
                    <FontAwesome6 name="chevron-right" size={11} colorClassName="accent-copy-muted" />
                  </TouchableOpacity>
                ))}
              </View>
              <TouchableOpacity accessibilityRole="button" onPress={handleLogout} className="min-h-12 items-center justify-center">
                <Text className="text-sm font-bold text-critical">退出登录</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </ScrollView>
      {/* 退出登录确认 Modal */}
      <Modal visible={logoutModalOpen} animationType="fade" transparent onRequestClose={() => setLogoutModalOpen(false)}>
        <View className="flex-1 bg-black/50 items-center justify-center p-6">
          <View className="bg-surface rounded-[28px] p-6 w-full max-w-sm items-center shadow-lg">
            <View className="w-14 h-14 rounded-full bg-danger-soft items-center justify-center mb-3">
              <FontAwesome6 name="arrow-right-from-bracket" size={22} colorClassName="accent-critical" />
            </View>
            <Text className="text-lg font-black text-ink">确认退出登录</Text>
            <Text className="text-xs text-copy-muted text-center mt-1 mb-6 leading-5">
              退出后需要重新登录才能继续管理您的食材与饮食记录。确定要退出吗？
            </Text>

            <View className="flex-row gap-3 w-full">
              <TouchableOpacity
                onPress={() => setLogoutModalOpen(false)}
                className="flex-1 bg-background-secondary py-3 rounded-2xl items-center"
              >
                <Text className="text-xs font-bold text-copy-muted">取消</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={confirmLogout}
                className="flex-1 bg-critical-fill py-3 rounded-2xl items-center shadow-xs active:opacity-90"
              >
                <Text className="text-xs font-bold text-white">确认退出</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

function HealthStat({
  className,
  label,
  value,
  unit,
  colorClass,
}: {
  className: string;
  label: string;
  value: string;
  unit: string;
  colorClass: string;
}) {
  return (
    <View className={`w-1/2 px-3 py-3 ${className}`}>
      <Text className="text-xs font-medium text-copy-muted">{label}</Text>
      <Text className={`mt-1 text-lg font-black ${colorClass}`} numberOfLines={1}>
        {value}
      </Text>
      {!!unit && <Text className="mt-0.5 text-xs text-copy-muted">{unit}</Text>}
    </View>
  );
}
