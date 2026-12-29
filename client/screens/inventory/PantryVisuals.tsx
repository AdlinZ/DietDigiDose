import { Text, TouchableOpacity, View } from "react-native";
import FontAwesome6 from "@/components/ThemedFontAwesome6";
import { formatInventoryQuantity, getInventoryStorageDisplay, getExpirationBadgeConfig, getInventoryStatus } from "@/utils/inventory";
import type { InventoryItem } from "./types";
import { FoodThumbnail } from "./IntakeVisuals";
import { pantryCounts, pantryFreshness, pantryExpiryLabel, type PantryFreshness } from "./pantryDisplay";
const tiles = [
  {key:"expired",label:"已过期",bg:"bg-danger-soft",text:"text-critical"},
  {key:"soon",label:"临期 ≤3天",bg:"bg-warm-soft",text:"text-warm"},
  {key:"fresh",label:"剩余 >3天",bg:"bg-brand-soft",text:"text-brand"},
  {key:"unknown",label:"日期未知",bg:"bg-canvas",text:"text-copy-muted"},
] as const;
export function PantryOverview({items,filter,onFilter,onRecipe,hasRecipe,onClear,clearing}:{items:InventoryItem[];filter:PantryFreshness|"all";onFilter:(v:PantryFreshness|"all")=>void;onRecipe:()=>void;hasRecipe:boolean;onClear:()=>void;clearing:boolean}) {
 const stats=pantryCounts(items);const active=items.length-stats.used;
 return <View className="mx-4 mb-2.5 gap-2 rounded-[22px] border border-line bg-kitchen-paper p-3">
   <View className="flex-row items-center gap-2"><FontAwesome6 name="clock" size={16} colorClassName="accent-brand"/><Text className="text-[15px] font-bold text-ink">保鲜时钟</Text><Text className="text-xs text-copy-muted">共 {active} 项在库</Text>{filter!=="all"?<TouchableOpacity onPress={()=>onFilter("all")} className="ml-auto min-h-8 justify-center"><Text className="text-xs font-bold text-brand">清除筛选</Text></TouchableOpacity>:stats.expired>0?<TouchableOpacity accessibilityLabel="查看并清理过期食材" disabled={clearing} onPress={onClear} hitSlop={5} className="ml-auto min-h-8 justify-center"><Text className="text-[11px] font-bold text-critical">{clearing?"清理中…":"清理过期 ›"}</Text></TouchableOpacity>:null}</View>
   <View className="flex-row gap-1.5">{tiles.map(tile=><TouchableOpacity key={tile.key} accessibilityRole="button" accessibilityLabel={tile.label} accessibilityState={{selected:filter===tile.key}} onPress={()=>onFilter(filter===tile.key?"all":tile.key)} className={"min-w-0 flex-1 items-center justify-center rounded-xl border py-2 "+tile.bg+" "+(filter===tile.key?"border-brand":"border-transparent")}><Text className={"text-xl font-bold "+tile.text} style={{fontVariant:["tabular-nums"]}}>{stats[tile.key]}</Text><Text className="mt-1 text-center text-[10px] font-semibold text-ink" numberOfLines={1}>{tile.label}</Text></TouchableOpacity>)}</View>
   {stats.used>0&&<TouchableOpacity onPress={()=>onFilter(filter==="used"?"all":"used")}><Text className="text-xs text-copy-muted">已用完 {stats.used} 项</Text></TouchableOpacity>}
   {hasRecipe&&<TouchableOpacity onPress={onRecipe} accessibilityRole="button" className="min-h-[48px] flex-row items-center gap-2 rounded-xl bg-brand-strong px-3 py-2 dark:bg-brand-fill"><View className="h-8 w-8 items-center justify-center rounded-lg bg-white/15"><FontAwesome6 name="wand-magic-sparkles" size={15} colorClassName="accent-on-brand"/></View><View className="min-w-0 flex-1"><Text className="text-sm font-bold text-white">食语</Text><Text numberOfLines={1} className="text-[11px] text-white/80">{stats.soon>0?stats.soon+" 项即将到期，优先搭配":"看看现有食材能做什么"}</Text></View><View className="rounded-full bg-kitchen-paper px-3 py-1.5"><Text className="text-xs font-bold text-brand-strong">帮我搭配 ›</Text></View></TouchableOpacity>}

 </View>;
}
export function PantryCard({item,onEdit,onLongPress,onOutcome,highlight=false}:{item:InventoryItem;onEdit:()=>void;onLongPress?:()=>void;onOutcome:()=>void;highlight?:boolean}) {
 const status=pantryFreshness(item);const badge=pantryExpiryLabel(item);const oldBadge=getExpirationBadgeConfig(getInventoryStatus(item));
 const accent=status==="expired"?"bg-critical":status==="soon"?"bg-warm":status==="fresh"?"bg-brand":"bg-line";
 const bg=status==="expired"?"bg-danger-soft":status==="soon"?"bg-warm-soft":status==="fresh"?"bg-brand-soft":"bg-canvas";
 const color=status==="expired"?"text-critical":status==="soon"?"text-warm":status==="fresh"?"text-brand":"text-copy-muted";
 const loc=getInventoryStorageDisplay(item.storage_location);
 return <View className={"relative mb-2.5 overflow-hidden rounded-[17px] border bg-kitchen-paper px-3 py-2.5 "+(highlight?"border-warm":"border-line")}>
   <View pointerEvents="none" className={"absolute bottom-0 left-0 top-0 w-[3px] "+accent}/>
   <View className="flex-row items-center gap-2.5">
     <TouchableOpacity onPress={onEdit} onLongPress={onLongPress} delayLongPress={250} accessibilityRole="button" accessibilityLabel={item.food_name+"，"+formatInventoryQuantity(item.quantity)+"，"+oldBadge.label} className="flex-row items-center gap-2.5"><FoodThumbnail size={50} food={{key:String(item.id),name:item.food_name,category:item.category,storage:item.storage_location,imageUrl:item.image_url??undefined}}/></TouchableOpacity>
     <View className="min-w-0 flex-1"><TouchableOpacity onPress={onEdit} onLongPress={onLongPress} delayLongPress={250} className="flex-row items-start justify-between gap-1.5"><Text className="min-w-0 flex-1 text-[15px] font-bold leading-5 text-ink">{item.food_name}</Text><View className={"rounded-full px-2 py-1 "+bg}><Text className={"text-[11px] font-bold "+color}>{badge}</Text></View></TouchableOpacity>
       <View className="mt-1 flex-row flex-wrap items-center gap-1.5"><View className="rounded-md bg-canvas px-1.5 py-0.5"><Text className="text-[11px] text-copy-muted">{loc}</Text></View>{item.scope==="shared"&&<View className="rounded-md bg-brand-soft px-1.5 py-0.5"><Text className="text-[11px] text-brand">家庭共享</Text></View>}{status!=="used"&&<TouchableOpacity onPress={onOutcome} accessibilityLabel={"记录"+item.food_name+"库存结果"} hitSlop={5} className="min-h-8 justify-center"><Text className="text-[10px] font-semibold text-copy-muted">记录结果</Text></TouchableOpacity>}<TouchableOpacity onPress={onEdit} accessibilityLabel={"编辑"+item.food_name+"数量"} hitSlop={4} className="ml-auto min-h-[34px] flex-row items-center gap-1 rounded-full border border-line bg-canvas px-2.5"><Text className="text-xs font-bold text-ink">{formatInventoryQuantity(item.quantity)}</Text><FontAwesome6 name="pen" size={10} colorClassName="accent-copy-muted"/></TouchableOpacity></View>
     </View>
   </View>
 </View>;
}
