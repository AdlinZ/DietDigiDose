import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, ScrollView, Text, TextInput, TouchableOpacity, View } from "react-native";
import FontAwesome6 from "@/components/ThemedFontAwesome6";
import { foodsApi } from "@/services/api";
import { COMMON_INGREDIENTS } from "@/utils/ingredientRules";
import { catalogGroups, kind, mergeCatalog, inventoryCatalog, catalogKey, type CatalogGroup, type CatalogFood, type RemoteFood } from "./catalogSelection";
import type { IntakeEntry } from "./intakeEntry";
import type { InventoryItem } from "./types";
import { FoodThumbnail, StorageBadge, CatalogIcon } from "./IntakeVisuals";

export function IntakeCatalog({ entries, inventory, onPick, onRemove, onCustom, onReview, onPhoto, bottomInset }: {entries: IntakeEntry[];inventory:InventoryItem[];onPick:(f:CatalogFood)=>void;onRemove:(name:string)=>void;onCustom:(name:string)=>void;onReview:()=>void;onPhoto:()=>void;bottomInset:number}) {
  const [group,setGroup]=useState<CatalogGroup>("常用"),[sub,setSub]=useState("全部"),[expanded,setExpanded]=useState(false);
  const [query,setQuery]=useState(""),[remote,setRemote]=useState<RemoteFood[]>([]),[loading,setLoading]=useState(false),[error,setError]=useState("");
  const generation=useRef(0);
  const local=useMemo(()=>inventoryCatalog(inventory),[inventory]);
  const rows=useMemo(()=>mergeCatalog(local,remote),[local,remote]);
  const term=query.trim().toLocaleLowerCase();
  useEffect(()=>{generation.current++;setRemote([]);setLoading(false);setError("");},[query]);
  useEffect(()=>()=>{generation.current++;},[]);
  const find=async()=>{if(!term)return;const current=++generation.current;setLoading(true);setError("");try{const result=await foodsApi.search<RemoteFood>(query.trim());if(current===generation.current)setRemote(Array.isArray(result)?result:[]);}catch{if(current===generation.current)setError("食材库暂时无法搜索，可先使用本机常用食材或手动补录");}finally{if(current===generation.current)setLoading(false);}};
  const grouped=group==="常用"?rows:rows.filter(f=>kind(f)[0]===group);
  const subs=group==="常用"?["全部","常用","厨房已有"]:["全部",...new Set(grouped.map(f=>kind(f)[1]))];
  const commonKeys=new Set(COMMON_INGREDIENTS.map(f=>catalogKey(f.name)));
  const stockKeys=new Set(inventory.map(f=>catalogKey(f.food_name)));
  const visible=term?rows.filter(f=>f.name.toLocaleLowerCase().includes(term)||f.category.toLocaleLowerCase().includes(term)||remote.some(r=>catalogKey(r.name)===f.key)):grouped.filter(f=>sub==="全部"||(group==="常用"?(sub==="厨房已有"?stockKeys.has(f.key):commonKeys.has(f.key)):kind(f)[1]===sub));
  const selected=entries.filter(e=>e.foodName.trim());
  const pickGroup=(g:CatalogGroup)=>{setGroup(g);setSub("全部");setExpanded(false);};
  const categoryTile = (g:CatalogGroup,i:number,grid=false) => <TouchableOpacity key={g} accessibilityRole="button" accessibilityState={{selected:group===g}} onPress={()=>pickGroup(g)} style={grid?{width:"25%"}:{minWidth:66}} className="items-center px-1 py-1.5">
    <View className={group===g?"h-[38px] w-[38px] items-center justify-center rounded-[13px] border border-brand bg-brand-soft":"h-[38px] w-[38px] items-center justify-center rounded-[13px] border border-line bg-kitchen-paper"}><CatalogIcon index={i} active={group===g}/></View>
    <View className={group===g?"mt-1 rounded-full bg-brand-strong dark:bg-brand-fill px-1.5 py-0.5":"mt-1 px-1.5 py-0.5"}><Text numberOfLines={1} className={group===g?"text-[11px] font-bold text-white":"text-[11px] font-semibold text-copy-muted"}>{g}</Text></View>
  </TouchableOpacity>;
  return <View className="flex-1 bg-canvas">
    <View className="flex-row items-center gap-2 px-3 pb-2 pt-1">
      <View className="h-10 flex-1 flex-row items-center gap-2 rounded-xl border border-line bg-kitchen-paper px-3"><FontAwesome6 name="magnifying-glass" size={15} colorClassName="accent-copy-muted"/><TextInput value={query} onChangeText={setQuery} onSubmitEditing={()=>void find()} placeholder="搜索食材或输入名称" returnKeyType="search" className="flex-1 text-sm text-ink" accessibilityLabel="搜索食材"/>{term&&<TouchableOpacity accessibilityLabel="搜索食材库" onPress={()=>void find()}><Text className="font-bold text-brand">搜索</Text></TouchableOpacity>}</View>
      <TouchableOpacity onPress={onPhoto} accessibilityLabel="拍照识别" hitSlop={4} className="h-10 flex-row items-center gap-1.5 rounded-xl bg-brand-strong dark:bg-brand-fill px-3"><FontAwesome6 name="camera" size={16} colorClassName="accent-on-brand"/><Text className="text-sm font-bold text-white">拍照</Text></TouchableOpacity>
    </View>
    {!term&&<View className="flex-row items-center border-b border-line bg-canvas pb-1">
      <View className="flex-1"><ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">{catalogGroups.map((g,i)=>categoryTile(g,i))}</ScrollView></View>
      <TouchableOpacity onPress={()=>setExpanded(!expanded)} accessibilityLabel="全部分类" accessibilityState={{expanded}} className="w-11 items-center justify-center border-l border-line py-2"><FontAwesome6 name="bars" size={14} colorClassName="accent-copy-muted"/><Text className="mt-1 text-center text-[10px] font-semibold text-copy-muted">全部{"\n"}分类</Text></TouchableOpacity>
    </View>}
    {expanded&&!term&&<View className="flex-row flex-wrap border-b border-line bg-kitchen-paper px-3 py-2">{catalogGroups.map((g,i)=>categoryTile(g,i,true))}</View>}
    <View className="flex-1 flex-row">
      {!term&&<ScrollView style={{flexGrow:0,width:"22.4%"}} className="bg-kitchen-sand/55" showsVerticalScrollIndicator={false}>{subs.map(s=><TouchableOpacity key={s} onPress={()=>setSub(s)} accessibilityState={{selected:sub===s}} className={sub===s?"min-h-12 items-center justify-center bg-kitchen-paper px-1":"min-h-12 items-center justify-center px-1"}>{sub===s&&<View pointerEvents="none" className="absolute bottom-3 left-0 top-3 w-[3px] rounded-r-full bg-brand-strong dark:bg-brand-fill"/>}<Text className={sub===s?"text-[12px] font-bold text-brand-strong":"text-[12px] font-semibold text-copy-muted"}>{s}</Text></TouchableOpacity>)}</ScrollView>}
      <ScrollView key={term ? "search" : group + sub} className="flex-1 bg-kitchen-paper" keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{paddingHorizontal:12}}>
        {!term&&<View className="flex-row items-center justify-between pt-2 pb-1"><Text className="text-xs font-bold text-copy-muted">{sub==="全部"?group:sub}</Text><Text className="text-xs font-bold text-copy-muted">{visible.length} 种</Text></View>}
        {!!error&&<Text className="py-3 text-xs text-copy-muted">{error}</Text>}{loading&&<ActivityIndicator className="my-2"/>}
        {visible.map(food=>{const item=selected.find(e=>catalogKey(e.foodName)===food.key);return <View key={food.key} className="flex-row gap-2.5 border-b border-line py-2.5">
          <FoodThumbnail food={food}/>
          <View className="min-w-0 flex-1 justify-between"><View><Text className="text-[15px] font-bold leading-5 text-ink">{food.name}</Text>{!!food.label&&<Text className="mt-0.5 text-xs text-copy-muted" numberOfLines={2}>{food.label}</Text>}</View>
            <View className="mt-1 flex-row flex-wrap items-center justify-between gap-1"><StorageBadge location={food.storage}/><View className="ml-auto flex-row items-center">{item?<View className="h-9 flex-row items-center rounded-full border border-line bg-canvas px-0.5"><TouchableOpacity accessibilityLabel={"减少"+food.name} onPress={()=>onRemove(food.name)} className="h-9 w-8 items-center justify-center" hitSlop={{top:4,bottom:4,left:0,right:0}}><View className="h-[26px] w-[26px] items-center justify-center rounded-full border border-line bg-kitchen-paper"><Text className="text-base font-bold text-ink">−</Text></View></TouchableOpacity><Text className="min-w-6 px-1 text-center text-[12px] font-bold text-ink" style={{fontVariant:["tabular-nums"]}}>{item.quantity||"已选"}</Text><TouchableOpacity accessibilityLabel={"添加"+food.name} onPress={()=>onPick(food)} className="h-9 w-8 items-center justify-center" hitSlop={{top:4,bottom:4,left:0,right:0}}><View className="h-[26px] w-[26px] items-center justify-center rounded-full bg-brand-strong dark:bg-brand-fill"><Text className="text-base font-bold text-white">+</Text></View></TouchableOpacity></View>:<TouchableOpacity accessibilityLabel={"添加"+food.name} onPress={()=>onPick(food)} className="h-10 w-10 items-center justify-center"><View className="h-[30px] w-[30px] items-center justify-center rounded-full bg-brand-strong dark:bg-brand-fill"><Text className="text-lg font-bold text-white">+</Text></View></TouchableOpacity>}</View></View>
          </View></View>;})}
        {term&&!visible.length&&!loading&&<Text className="py-4 text-sm text-copy-muted">没有匹配食材，可以查询食材库。</Text>}
        {term&&<TouchableOpacity onPress={()=>onCustom(query.trim())} className="my-3 rounded-xl border border-line p-3"><Text className="font-bold text-brand">手动添加「{query.trim()}」</Text></TouchableOpacity>}
        {!term&&!visible.length&&<Text className="py-4 text-sm text-copy-muted">暂无食材，试试搜索</Text>}
      </ScrollView>
    </View>
    <View className="flex-row items-center gap-2.5 border-t border-line bg-kitchen-paper px-3.5 pt-2.5" style={{paddingBottom:Math.max(bottomInset,12)}}><View className="h-10 w-10 items-center justify-center rounded-[13px] bg-brand-soft"><FontAwesome6 name="bag-shopping" size={20} colorClassName="accent-brand-strong"/><View className="absolute -right-1 -top-1 min-w-[18px] items-center justify-center rounded-full border-2 border-kitchen-paper bg-brand-strong dark:bg-brand-fill px-1"><Text className="text-[10px] font-bold text-white">{selected.length}</Text></View></View><View className="min-w-0 flex-1"><Text className="text-sm font-bold text-ink">本次已选 {selected.length} 项</Text><Text numberOfLines={1} className="text-[11px] text-copy-muted">查看清单，核对后入库</Text></View><TouchableOpacity onPress={onReview} disabled={!selected.length} className="min-h-11 items-center justify-center rounded-[13px] bg-brand-strong dark:bg-brand-fill px-5 disabled:opacity-50"><Text className="text-sm font-bold text-white">查看清单</Text></TouchableOpacity></View>
  </View>;
}
