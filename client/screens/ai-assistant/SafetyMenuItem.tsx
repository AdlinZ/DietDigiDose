import { Text, TouchableOpacity, View } from "react-native";
import FontAwesome6 from "@/components/ThemedFontAwesome6";
import { ALLERGY_LABELS, type AllergySeverity, type HealthProfile } from "@/utils/healthProfile";

const priority = { severe: 0, moderate: 1, mild: 2 };
type NoticeItem = { label: string; severity?: AllergySeverity };

function noticeItems(profile: HealthProfile): NoticeItem[] {
  const items: NoticeItem[] = [...(profile.allergies ?? [])]
    .sort((a, b) => priority[a.severity] - priority[b.severity])
    .map(({ name, type, severity }) => ({
      label: name + (type === "intolerance" ? "不耐受" : "过敏"),
      severity,
    }));
  for (const label of profile.dietary_restrictions ?? []) items.push({ label });
  if (profile.medical_conditions?.length) items.push({ label: "已记录健康状况" });
  if (profile.medications?.trim()) items.push({ label: "已记录用药信息" });
  return items;
}

export function SafetyMenuItem({ profile, onPress }: { profile: HealthProfile | null; onPress: () => void }) {
  if (!profile) return null;
  const items = noticeItems(profile);
  if (!items.length) return null;
  const visible = items.slice(0, 2);
  const remaining = items.length - visible.length;

  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel="查看当前安全与饮食限制"
      accessibilityValue={{ text: items.map(({ label, severity }) =>
        severity ? `${label}（${ALLERGY_LABELS[severity]}）` : label
      ).join("、") }}
      onPress={onPress}
      className="gap-1 rounded-xl px-3 py-3 active:bg-background-secondary"
    >
      <View className="flex-row items-center gap-3">
        <FontAwesome6 name="shield-halved" size={14} colorClassName="accent-brand" />
        <Text className="flex-1 text-sm font-bold text-ink">饮食限制</Text>
        {remaining > 0 && <Text className="text-xs text-copy-muted">+{remaining}</Text>}
      </View>
      {visible.map(({ label, severity }) => (
        <View key={label} className="ml-[26px] flex-row items-center gap-1">
          <Text numberOfLines={1} className="min-w-0 shrink text-xs text-copy-muted">{label}</Text>
          {severity && (
            <Text className={severity === "severe"
              ? "text-xs font-bold text-critical-fill dark:text-critical"
              : "text-xs text-copy-muted"}>
              {ALLERGY_LABELS[severity]}
            </Text>
          )}
        </View>
      ))}
    </TouchableOpacity>
  );
}
