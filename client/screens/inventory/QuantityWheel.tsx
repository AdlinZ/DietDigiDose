import { useEffect, useRef, useState } from "react";
import { ScrollView, Text, TextInput, TouchableOpacity, View, type NativeSyntheticEvent, type NativeScrollEvent } from "react-native";
import { quantityUnits, splitIntakeQuantity } from "./catalogSelection";
import { LinearGradient } from "expo-linear-gradient";
import { useCSSVariable } from "uniwind";

const ROW = 44;
const PRESETS = [0.1,0.25,0.5,0.75,1,1.5,2,2.5,3,4,5,6,7,8,9,10,12,15,20,25,30,50,75,100,125,150,200,250,300,400,500,600,750,1000,1500,2000,3000,5000];
export function quantityPresets(amount: number | null) {
  return [...new Set([...PRESETS, ...(amount && Number.isFinite(amount) && amount > 0 ? [amount] : [])])].sort((a,b)=>a-b);
}
function Wheel<T extends string | number>({ values, value, label, onChange, flex = 1, dimmed = false }: { values: readonly T[]; value: T; label: string; onChange: (value: T) => void;flex?:number;dimmed?:boolean }) {
  const scroll = useRef<ScrollView>(null);
  const index = Math.max(0, values.indexOf(value));
  const [initial] = useState(index);
  const current = useRef(index);
  useEffect(() => {
    if (current.current === index) return;
    current.current = index;
    scroll.current?.scrollTo({ y: index * ROW, animated: false });
  }, [index]);
  const select = (i: number) => {
    const at = Math.max(0,Math.min(values.length - 1, i));
    current.current = at;
    onChange(values[at]);
  };
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => { const next = Math.round(event.nativeEvent.contentOffset.y / ROW); if (next !== current.current) select(next); };
  return <ScrollView ref={scroll} accessibilityLabel={label}
    style={{ height: ROW * 5, flex, opacity:dimmed?0.45:1 }} contentOffset={{ x: 0, y: initial * ROW }}
    contentContainerStyle={{ paddingVertical: ROW * 2 }} onLayout={() => scroll.current?.scrollTo({ y: current.current * ROW, animated: false })}
    showsVerticalScrollIndicator={false} snapToInterval={ROW} decelerationRate="fast" scrollEventThrottle={32}
    onScroll={onScroll} onMomentumScrollEnd={onScroll} onScrollEndDrag={onScroll} keyboardShouldPersistTaps="handled">
    {values.map((v,i) => <TouchableOpacity key={String(v)} accessibilityRole="button" accessibilityState={{ selected: i === index }}
      onPress={() => { select(i); scroll.current?.scrollTo({ y: i * ROW, animated: false }); }} style={{ height: ROW }} className="items-center justify-center">
      <Text className={i === index ? "text-[20px] font-bold text-brand-strong" : Math.abs(i-index) === 1 ? "text-[17px] font-medium text-copy-muted" : "text-base text-copy-muted opacity-50"}>{v}</Text>
    </TouchableOpacity>)}
  </ScrollView>;
}
export function QuantityWheel({ name, value, onCancel, onSave, bottomInset = 0 }: {name:string;value:string;onCancel:()=>void;onSave:(value:string)=>void;bottomInset?:number}) {
  const [paper]=useCSSVariable(["--color-kitchen-paper"]) as string[];
  const initial=splitIntakeQuantity(value);
  const [amount,setAmount]=useState(initial.amount ?? 1);
  const [unknown,setUnknown]=useState(initial.amount === null);
  const [unit,setUnit]=useState(initial.unit);
  const [exact,setExact]=useState(false);
  const [raw,setRaw]=useState(initial.amount === null ? "" : String(initial.amount));
  const [error,setError]=useState("");
  const [presets,setPresets]=useState(()=>quantityPresets(initial.amount));
  const units=quantityUnits.includes(unit as typeof quantityUnits[number]) ? quantityUnits : [...quantityUnits, unit];
  const apply=() => { const v=Number(raw.trim()); if (!raw.trim() || !Number.isFinite(v) || v<=0 || !/^\d+(?:\.\d+)?$/.test(raw.trim())) { setError("请输入大于 0 的数量"); return false; } setAmount(v);setPresets(quantityPresets(v));setUnknown(false);setExact(false);setError("");return true; };
  const complete=()=>{if(exact){const v=Number(raw.trim());if(!raw.trim()||!Number.isFinite(v)||v<=0||!/^\d+(?:\.\d+)?$/.test(raw.trim())){setError("请输入大于 0 的数量");return;}onSave(String(v)+unit);return;}onSave(unknown?"":String(amount)+unit);};
  return <View className="absolute inset-0 z-50 justify-end bg-black/40" accessibilityViewIsModal>
    <View className="rounded-t-[28px] bg-kitchen-paper px-4 pt-3" style={{paddingBottom:Math.max(bottomInset,14)}}>
      <View className="mb-3 h-1 w-10 self-center rounded-full bg-line"/>
      <View className="flex-row items-center justify-between border-b border-line pb-3"><Text className="flex-1 text-lg font-bold text-ink">{name}</Text><TouchableOpacity onPress={onCancel} accessibilityLabel="关闭数量选择器" className="h-11 w-11 items-center justify-center"><View className="h-[30px] w-[30px] items-center justify-center rounded-full bg-canvas"><Text className="text-lg text-copy-muted">×</Text></View></TouchableOpacity></View>
      <View className="my-3 flex-row flex-wrap items-center gap-2">
        <Text className="flex-1 text-base font-bold text-brand">{unknown?"未知数量":amount+" "+unit}</Text>
        <TouchableOpacity onPress={()=>{setRaw(unknown?"":String(amount));setExact(!exact);setError("");}} className="rounded-full border border-line bg-surface px-3 py-2"><Text className="text-sm text-ink">精确输入</Text></TouchableOpacity>
        <TouchableOpacity onPress={()=>{setUnknown(!unknown);setExact(false);setError("");}} accessibilityRole="checkbox" accessibilityState={{checked:unknown}} className={unknown?"rounded-full bg-brand-fill px-3 py-2":"rounded-full border border-line bg-surface px-3 py-2"}><Text className={unknown?"text-sm text-white":"text-sm text-ink"}>未知数量</Text></TouchableOpacity>
      </View>
      {exact && <View className="mb-2 flex-row items-center gap-2"><TextInput value={raw} onChangeText={setRaw} keyboardType="decimal-pad" placeholder="输入任意正数" accessibilityLabel="精确数量" className="h-11 flex-1 rounded-xl border border-line bg-surface px-3 text-ink"/><TouchableOpacity onPress={apply} className="rounded-xl bg-brand-soft p-3"><Text className="font-bold text-brand">应用</Text></TouchableOpacity></View>}
      {error?<Text accessibilityRole="alert" className="mb-2 text-critical">{error}</Text>:null}
      <View className="relative flex-row overflow-hidden rounded-[18px] border border-line bg-kitchen-paper">
        <View pointerEvents="none" className="absolute left-2.5 right-2.5 rounded-[11px] border border-brand/30 bg-brand-soft" style={{top:ROW*2,height:ROW}}/>
        <Wheel key={presets.join(",")} values={presets} value={amount} label="数量滚轮" flex={1.35} dimmed={unknown} onChange={(v)=>{setAmount(v);setUnknown(false);setExact(false);setError("");}}/>
        <Wheel values={units} value={unit} label="单位滚轮" onChange={setUnit}/>
        <LinearGradient pointerEvents="none" colors={[paper||"#FFFCF6","transparent"]} style={{position:"absolute",top:0,left:0,right:0,height:64}}/>
        <LinearGradient pointerEvents="none" colors={["transparent",paper||"#FFFCF6"]} style={{position:"absolute",bottom:0,left:0,right:0,height:64}}/>
      </View>
      <View className="mt-4 flex-row gap-3"><TouchableOpacity onPress={onCancel} className="min-h-12 flex-1 items-center justify-center rounded-2xl border border-line bg-surface"><Text className="font-bold text-ink">取消</Text></TouchableOpacity><TouchableOpacity onPress={complete} className="min-h-12 flex-[2] items-center justify-center rounded-[13px] bg-brand-strong dark:bg-brand-fill"><Text className="text-base font-bold text-white">完成</Text></TouchableOpacity></View>
    </View>
  </View>;
}
