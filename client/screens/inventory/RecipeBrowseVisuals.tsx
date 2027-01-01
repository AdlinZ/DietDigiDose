import { useState } from "react";
import { Text, TextInput, TouchableOpacity, useWindowDimensions, View, ScrollView } from "react-native";
import FontAwesome6 from "@/components/ThemedFontAwesome6";
import { Image } from "expo-image";
import Svg, { Circle, Ellipse, Path, Rect } from "react-native-svg";
import { useAppThemeColors } from "@/hooks/useAppThemeColors";
import type { Recipe } from "./types";

const categories = [["全部", "全部"], ["冰箱可做", "库存匹配"], ["减脂", "减脂"], ["增肌", "增肌"], ["快手菜", "快手菜"]];
const matchFilters = ["全部", "完全可做", "缺1-2样", "优先临期"];
type Scope = "official" | "personal";
type Props = {
  scope: Scope; onScope: (scope: Scope) => void; canViewPersonal: boolean;
  onLogin: () => void; onFavorites: () => void; favoriteCount?: number;
  search: string; onSearch: (value: string) => void;
  category: string; onCategory: (value: string) => void;
  time: number; onTime: (value: number) => void;
  match: string; onMatch: (value: string) => void;
};
function Chip({ label, selected, onPress }: {label: string; selected: boolean; onPress: () => void}) {
  const { width } = useWindowDimensions();
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} accessibilityState={{selected}} onPress={onPress}
    className={`min-h-10 justify-center rounded-full border ${width < 365 ? "px-2" : "px-3"} ${selected ? "border-brand-strong bg-brand-strong" : "border-line bg-kitchen-paper"}`}>
    <Text className={`text-xs font-semibold ${selected ? "text-white" : "text-ink"}`}>{label}</Text>
  </TouchableOpacity>;
}
export function RecipeBrowseControls(p: Props) {
  const [expanded, setExpanded] = useState(false);
  const {width} = useWindowDimensions();
  const count = Number(p.time > 0) + Number(p.match !== "全部");
  return <View className="mx-4 mb-2 mt-2 gap-2.5">
    <View className="flex-row flex-wrap items-center justify-between gap-2">
      <View className="min-h-10 flex-row items-center rounded-full border border-line bg-kitchen-sand p-1">
        {(["official", "personal"] as const).map(scope => <TouchableOpacity key={scope} accessibilityRole="button"
          accessibilityLabel={scope === "official" ? "官方库" : "我的食谱"} accessibilityState={{selected: p.scope === scope}}
          onPress={() => scope === "personal" && !p.canViewPersonal ? p.onLogin() : p.onScope(scope)}
          className={`min-h-8 flex-row items-center justify-center gap-1 rounded-full px-3 ${p.scope === scope ? "bg-kitchen-paper" : ""}`}>
          <Text className={`text-sm font-semibold ${p.scope === scope ? "text-brand-strong" : "text-copy-muted"}`}>{scope === "official" ? "官方库" : "我的食谱"}</Text>
          {scope === "personal" && !p.canViewPersonal && <FontAwesome6 name="lock" size={10} colorClassName="accent-copy-muted"/>}
        </TouchableOpacity>)}
      </View>
      <TouchableOpacity accessibilityLabel="收藏菜谱" accessibilityRole="button" onPress={p.onFavorites} className="min-h-10 flex-row items-center justify-center gap-1 rounded-full border border-line bg-kitchen-paper px-3">
        <FontAwesome6 name="heart" size={14} solid={false} colorClassName="accent-ink"/><Text className="text-sm font-semibold text-ink">收藏{p.favoriteCount == null ? "" : ` ${p.favoriteCount}`}</Text>
      </TouchableOpacity>
    </View>
    <View className="flex-row items-center gap-2">
      <View className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2 rounded-xl border border-line bg-kitchen-paper px-3">
        <FontAwesome6 name="magnifying-glass" size={14} colorClassName="accent-copy-muted"/>
        <TextInput accessibilityLabel="搜索菜谱" value={p.search} onChangeText={p.onSearch} placeholder="搜菜名、食材或目标" returnKeyType="search" placeholderTextColorClassName="accent-copy-muted" className="min-h-10 min-w-0 flex-1 py-0 text-sm text-ink"/>
        {!!p.search && <TouchableOpacity accessibilityLabel="清空搜索" onPress={() => p.onSearch("")} className="h-9 justify-center"><FontAwesome6 name="circle-xmark" size={15} colorClassName="accent-copy-muted"/></TouchableOpacity>}
      </View>
      <TouchableOpacity accessibilityLabel={count ? `筛选，已选 ${count} 项` : "筛选"} accessibilityRole="button" accessibilityState={{expanded, selected: count>0}}
        onPress={() => setExpanded(!expanded)} className={`min-h-11 flex-row items-center justify-center gap-1.5 rounded-xl border border-line px-3 ${expanded || count ? "bg-kitchen-sage" : "bg-kitchen-paper"}`}>
        <FontAwesome6 name="sliders" size={13} colorClassName="accent-ink"/><Text className="text-sm font-semibold text-ink">筛选{count ? ` ${count}` : ""}</Text>
      </TouchableOpacity>
    </View>
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:width < 365 ? 5 : 7}}>
        {categories.map(([key,label]) => <Chip key={key} label={label} selected={p.category === key} onPress={() => p.onCategory(key)}/>)}
      </ScrollView>
    </View>
    {expanded && <View className="gap-2 rounded-2xl border border-line bg-kitchen-paper p-3">
      <Text className="text-xs font-bold text-copy-muted">用时</Text>
      <View className="flex-row flex-wrap gap-2">{[0,15,30].map(limit => <Chip key={limit} label={limit ? `${limit} 分钟内` : "不限用时"} selected={p.time===limit} onPress={() => p.onTime(limit)}/>)}</View>
      <Text className="text-xs font-bold text-copy-muted">库存</Text>
      <View className="flex-row flex-wrap gap-2">{matchFilters.map(key => <Chip key={key} label={key==="全部" ? "不限库存" : key} selected={p.match===key} onPress={() => p.onMatch(key)}/>)}</View>
      <View className="flex-row justify-between border-t border-line pt-1">
        <TouchableOpacity accessibilityLabel="重置食谱筛选" className="min-h-10 justify-center px-2" onPress={() => {p.onTime(0);p.onMatch("全部");}}><Text className="text-sm text-copy-muted">重置</Text></TouchableOpacity>
        <TouchableOpacity accessibilityLabel="收起筛选" className="min-h-10 justify-center rounded-xl bg-brand-fill px-4" onPress={() => setExpanded(false)}><Text className="text-sm font-bold text-white">完成</Text></TouchableOpacity>
      </View>
    </View>}
  </View>;
}


export function RecipeBrowseArt({recipe, featured}: {recipe: Recipe; featured:boolean}) {
  const {width} = useWindowDimensions();
  const colors = useAppThemeColors();
  const [failedUri,setFailedUri]=useState<string|null>(null);
  const height = featured ? (width < 365 ? 118 : 163) : 89;
  // Category-neutral graphic; it does not depict the actual recipe or imply that a photo exists.
  return <View style={{height, width:featured?"100%":89}} className={`relative overflow-hidden ${featured?"bg-kitchen-sand":"rounded-xl bg-kitchen-sage"}`}>
    <View className="absolute -right-5 -top-7 h-28 w-28 rounded-full bg-kitchen-sage"/>
    <View className="absolute -bottom-5 -left-5 h-24 w-24 rounded-full bg-brand-soft"/>
    <View className="flex-1 items-center justify-center" accessible={false}>
      <Svg width={featured?196:83} height={featured?132:68} viewBox="0 0 180 120">
        <Ellipse cx="90" cy="80" rx="68" ry="24" fill={colors.surface} stroke={colors.ink} strokeWidth="2"/>
        <Path d="M22 80 Q37 118 90 115 Q143 118 158 80" fill={colors.surface} stroke={colors.ink} strokeWidth="2"/>
        <Ellipse cx="90" cy="75" rx="68" ry="25" fill={colors.canvas} stroke={colors.ink} strokeWidth="2"/>
        <Rect x="53" y="62" width="27" height="23" rx="6" fill={colors.surface} stroke={colors["copy-muted"]} strokeWidth="1.5"/>
        <Rect x="84" y="65" width="24" height="20" rx="6" fill={colors.surface} stroke={colors["copy-muted"]} strokeWidth="1.5"/>
        <Circle cx="111" cy="70" r="13" fill={colors.warm} opacity=".65"/>
        <Circle cx="73" cy="62" r="10" fill={colors.highlight} opacity=".65"/>
        <Path d="M95 52 Q109 39 124 47 Q111 59 95 52" fill={colors.brand}/>
        {featured && <Path d="M67 41 Q60 31 69 20 M90 35 Q84 25 94 14 M117 44 Q113 34 119 24" fill="none" stroke={colors["copy-muted"]} strokeWidth="1.5" strokeLinecap="round"/>}
      </Svg>
    </View>
    {!!recipe.image_url && failedUri !== recipe.image_url && <Image source={{uri:recipe.image_url}} style={{position:"absolute",top:0,right:0,bottom:0,left:0}} contentFit="cover" cachePolicy="memory-disk" onError={()=>setFailedUri(recipe.image_url)}/>}
  </View>;
}
