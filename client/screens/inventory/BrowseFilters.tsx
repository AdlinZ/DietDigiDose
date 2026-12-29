import { useState } from "react";
import { Text, TextInput, TouchableOpacity, useWindowDimensions, View } from "react-native";
import FontAwesome6 from "@/components/ThemedFontAwesome6";

function Choice({ label, selected, disabled = false, onPress }: { label: string; selected: boolean; disabled?: boolean; onPress: () => void }) {
  const { width } = useWindowDimensions();
  return (
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress} className="min-h-11 min-w-11 justify-center disabled:opacity-50">
      <View className={`items-center rounded-full py-1.5 ${width < 365 ? "px-1.5" : "px-3"} ${selected ? "bg-brand-fill" : ""}`}>
        <Text className={selected ? "text-sm font-bold text-on-brand" : "text-sm font-medium text-ink/80"}>{label}</Text>
      </View>
    </TouchableOpacity>
  );
}

const locations = [
  ["全部", "全部"], ["冷藏库", "冷藏"], ["冷冻库", "冷冻"], ["常温库", "常温"],
];
const otherFilters = ["蔬菜", "肉食", "水果", "乳制品", "粮油干货", "位置待确认"];

export function InventoryFilters({ category, onChange }: { category: string; onChange: (key: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const other = otherFilters.includes(category);
  function select(key: string) {
    onChange(key);
    setExpanded(false);
  }
  return (
    <View className="mx-4 mb-2">
      <View className="flex-row flex-wrap items-center justify-between">
        {locations.map(([key, label]) => (
          <Choice key={key} label={label} selected={category === key} onPress={() => select(key)} />
        ))}
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="更多食材筛选"
          accessibilityState={{ expanded, selected: other }} onPress={() => setExpanded(!expanded)}
          className="min-h-11 justify-center">
          <View className={`flex-row items-center gap-1.5 rounded-full px-2.5 py-1.5 ${other ? "bg-kitchen-sage" : ""}`}>
            <Text className="text-sm font-semibold text-brand-strong">{other ? category : "更多"}</Text>
            <FontAwesome6 name={expanded ? "chevron-up" : "chevron-down"} size={10} colorClassName="accent-brand" />
          </View>
        </TouchableOpacity>
      </View>
      {expanded && (
        <View className="flex-row flex-wrap border-t border-line pt-1">
          {otherFilters.map(key => (
            <View key={key} className="w-1/3 items-center">
              <Choice label={key} selected={key === category} onPress={() => select(key)} />
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const categories = [
  ["全部", "全部"], ["冰箱可做", "库存匹配"], ["减脂", "减脂"], ["增肌", "增肌"], ["快手菜", "快手菜"],
];
const matchFilters = ["全部", "完全可做", "缺1-2样", "优先临期"];

type RecipeScope = "official" | "personal";

export function RecipeFilters({ search, onSearch, category, onCategory, time, onTime, match, onMatch, scope, onScope, canViewPersonal, onFavorites }: {
  scope: RecipeScope;
  onScope: (scope: RecipeScope) => void;
  canViewPersonal: boolean;
  onFavorites?: () => void;
  search: string;
  onSearch: (value: string) => void;
  category: string;
  onCategory: (value: string) => void;
  time: number;
  onTime: (value: number) => void;
  match: string;
  onMatch: (value: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const personal = scope === "personal";
  const count = Number(time > 0) + Number(match !== "全部");
  const filterLabel = personal ? "我的食谱" : "筛选";
  return (
    <View className="mx-4 mb-1.5 mt-2">
      <View className="mb-1.5 flex-row items-center gap-3">
        <View className="min-h-11 flex-1 flex-row items-center gap-2 rounded-2xl border border-line bg-kitchen-paper px-3">
          <FontAwesome6 name="magnifying-glass" size={14} colorClassName="accent-copy-muted" />
          <TextInput accessibilityLabel="搜索菜谱" value={search} onChangeText={onSearch}
            placeholder="搜菜名、食材或目标" returnKeyType="search"
            placeholderTextColorClassName="accent-copy-muted" className="min-h-10 min-w-0 flex-1 py-0 text-sm text-ink" />
          {search.length > 0 && (
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="清空搜索" onPress={() => onSearch("")}
              className="min-h-10 min-w-6 items-center justify-center">
              <FontAwesome6 name="circle-xmark" size={16} colorClassName="accent-copy-muted" />
            </TouchableOpacity>
          )}
        </View>
        {onFavorites && <TouchableOpacity accessibilityRole="button" accessibilityLabel="收藏菜谱"
          onPress={onFavorites} className="min-h-11 min-w-11 items-center justify-center rounded-xl">
          <FontAwesome6 name="bookmark" size={16} colorClassName="accent-brand-strong" />
        </TouchableOpacity>}
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={personal ? `筛选，当前为我的食谱${count ? `，已选 ${count} 项` : ""}` : count ? `筛选，已选 ${count} 项` : "筛选"}
          accessibilityState={{ expanded, selected: personal || count > 0 }} onPress={() => setExpanded(!expanded)}
          className={`min-h-11 flex-row items-center gap-1.5 rounded-xl px-2 ${expanded || personal || count ? "bg-kitchen-sage" : ""}`}>
          <FontAwesome6 name="sliders" size={14} colorClassName="accent-brand-strong" />
          <Text className="text-sm font-semibold text-brand-strong">{filterLabel}{count ? ` ${count}` : ""}</Text>
        </TouchableOpacity>
      </View>
      <View className="flex-row flex-wrap justify-between">
        {categories.map(([key, label]) => (
          <Choice key={key} label={label} selected={category === key} onPress={() => onCategory(key)} />
        ))}
      </View>
      {expanded && (
        <View className="mt-1 border-t border-line pt-1">
          <View className="flex-row flex-wrap items-center">
            <Text className="mr-2 text-xs text-copy-muted">范围</Text>
            <Choice label="官方库" selected={!personal} onPress={() => onScope("official")} />
            <Choice label={canViewPersonal ? "我的食谱" : "我的食谱（登录后）"} selected={personal}
              disabled={!canViewPersonal} onPress={() => onScope("personal")} />
          </View>
          <View className="flex-row flex-wrap items-center">
            <Text className="mr-2 text-xs text-copy-muted">用时</Text>
            {[0, 15, 30].map(limit => (
              <Choice key={limit} label={limit ? `${limit} 分钟内` : "不限"} selected={time === limit} onPress={() => onTime(limit)} />
            ))}
          </View>
          <View className="flex-row flex-wrap items-center">
            <Text className="mr-2 text-xs text-copy-muted">库存</Text>
            {matchFilters.map(key => (
              <Choice key={key} label={key === "全部" ? "不限" : key} selected={match === key} onPress={() => onMatch(key)} />
            ))}
          </View>
          <View className="flex-row items-center justify-end gap-6">
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="重置食谱筛选" onPress={() => { onScope("official"); onTime(0); onMatch("全部"); }}
              className="min-h-11 justify-center px-2">
              <Text className="text-sm text-ink">重置</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="收起筛选" onPress={() => setExpanded(false)} className="min-h-11 justify-center px-2">
              <Text className="text-sm font-bold text-brand">收起筛选</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
}
