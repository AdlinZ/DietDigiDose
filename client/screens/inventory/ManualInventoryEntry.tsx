import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Image, ScrollView, Text, TouchableOpacity, View } from "react-native";
import FontAwesome6 from "@/components/ThemedFontAwesome6";
import { IntakeCatalog } from "./IntakeCatalog";
import { QuantityWheel } from "./QuantityWheel";
import { SwipeIntakeRow } from "./SwipeIntakeRow";
import { ReviewStepper, StorageText } from "./IntakeVisuals";
import { catalogKey, chooseCatalogFood, splitIntakeQuantity, type CatalogFood } from "./catalogSelection";
import type { InventoryItem } from "./types";
import * as Crypto from "expo-crypto";
import type { InventoryBulkIntakeInput } from "@dietdigidose/contracts";
import { useAuth } from "@/contexts/AuthContext";
import { getPrivateStorageGeneration } from "@/utils/userStorage";
import { inferIngredientDefaults, searchCommonIngredients } from "@/utils/ingredientRules";
import { InventoryEntryForm } from "./InventoryEntryForm";
import { blankIntakeEntry, buildIntake, changeManualEntry, type IntakeDraft, type IntakeEntry } from "./intakeEntry";
import { useIntakeDraft } from "./useIntakeDraft";

type Props = { saveIntake: (input: InventoryBulkIntakeInput) => Promise<unknown>; onSaved: () => void; onPhoto: (source: "camera" | "library") => void; photoUrl: string; bottomInset: number; catalogMode?: boolean; inventory?: InventoryItem[]; onRecognize?: () => void; onClose?: () => void; onMore?: () => void };
export function ManualInventoryEntry(props: Props) {
  const { user } = useAuth();
  return user ? <AccountEntry key={user.id} {...props} userId={user.id} /> : null;
}
function AccountEntry({ userId, saveIntake, onSaved, onPhoto, photoUrl, bottomInset, catalogMode = false, inventory = [], onRecognize, onClose, onMore }: Props & { userId: number }) {
  const initial: IntakeDraft = { entries: [{ ...blankIntakeEntry }], pending: null };
  const draft = useIntakeDraft("@inventory_manual_draft_v1", userId, initial);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
  const sending = useRef(false); const photo = useRef(photoUrl);
  const [activeIndex, setActiveIndex] = useState(0);
  const [stage,setStage] = useState<"picker"|"review"|"detail">("picker");
  const [wheelIndex,setWheelIndex] = useState<number|null>(null);
  const [undo,setUndo] = useState<{entry:IntakeEntry;index:number}|null>(null);
  const [discard,setDiscard] = useState(false);
  const editable = () => draft.ready && !sending.current && !draft.valueRef.current.pending;
  const put = (entries:IntakeEntry[]) => { if(editable()) void draft.save({entries:entries.length?entries:[{...blankIntakeEntry}],pending:null}).catch(()=>undefined); };
  const changeAt = (i:number,fields:Partial<IntakeEntry>)=>{const entries=[...draft.valueRef.current.entries];if(!entries[i])return;entries[i]=changeManualEntry(entries[i],fields);put(entries);};
  const append = (entry:IntakeEntry)=>{const entries=[...draft.valueRef.current.entries];if(!editable()||entries.filter(e=>e.foodName.trim()).length>=100)return;const empty=entries.findIndex(e=>!e.foodName.trim()&&!e.quantity&&!e.expirationDate&&!e.imageUrl&&!Object.keys(e.fieldEvidence??{}).length);
    if(empty>=0){entries[empty]=entry;put(entries);return;}if(entries.length<100)put([...entries,entry]);
  };
  const removeAt=(i:number)=>{const entries=[...draft.valueRef.current.entries];if(!editable()||!entries[i])return;setUndo({entry:entries[i],index:i});put(entries.filter((_,j)=>j!==i));};
  const step=(i:number,dir:number)=>{const e=draft.valueRef.current.entries[i];if(!editable()||!e)return;const q=splitIntakeQuantity(e.quantity);if(!q.amount){if(dir<0)removeAt(i);else setWheelIndex(i);return;}
    const delta=q.unit==="克"?50:1;const next=Math.round((q.amount+dir*delta)*1000)/1000;
    if(next<=0)removeAt(i);else changeAt(i,{quantity:String(next)+q.unit});
  };
  const pick=(f:CatalogFood)=>{const i=draft.valueRef.current.entries.findIndex(e=>catalogKey(e.foodName)===f.key);if(i>=0)step(i,1);else append(chooseCatalogFood(f));};
  const reduce=(name:string)=>{const i=draft.valueRef.current.entries.findIndex(e=>catalogKey(e.foodName)===catalogKey(name));if(i>=0)step(i,-1);};
  const count = draft.value.entries.length;
  const index = Math.max(0, Math.min(activeIndex, count - 1));
  const entry = draft.value.entries[index] ?? blankIntakeEntry;
  const canAdd = !busy && !draft.value.pending && count < 100 && Boolean(entry.foodName.trim());
  const addAnother = () => {
    const entries = draft.valueRef.current.entries;
    if (sending.current || draft.valueRef.current.pending || entries.length >= 100 || !entries[index]?.foodName.trim()) return;
    void draft.save({ entries: [...entries, { ...blankIntakeEntry }], pending: null }).catch(() => undefined);
    setActiveIndex(entries.length);
  };
  const removeCurrent = () => {
    const entries = draft.valueRef.current.entries;
    if (sending.current || draft.valueRef.current.pending || entries.length < 2) return;
    void draft.save({ entries: entries.filter((_, i) => i !== index), pending: null }).catch(() => undefined);
    setActiveIndex(Math.max(0, index - 1));
  };
  const change = (fields: Partial<IntakeEntry>, source: "user" | "rule" = "user") => {
    if (!draft.ready || draft.valueRef.current.pending) return;
    const entries = [...draft.valueRef.current.entries];
    entries[index] = changeManualEntry(entries[index] ?? blankIntakeEntry, fields, source);
    void draft.save({ entries, pending: null }).catch(() => undefined);
  };
  useEffect(() => { if (photoUrl !== photo.current && draft.ready) { photo.current = photoUrl; change({ imageUrl: photoUrl }); } }, [photoUrl, draft.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    if (sending.current || !draft.ready) return;
    sending.current = true; setBusy(true); setError("");
    const generation = getPrivateStorageGeneration(userId);
    const current = () => draft.mounted.current && generation === getPrivateStorageGeneration(userId);
    try {
      const entries = draft.valueRef.current.entries;
      const hasDetails = (item: IntakeEntry) => Boolean(item.quantity.trim() || item.expirationDate || item.imageUrl || item.category !== blankIntakeEntry.category || item.storageLocation !== blankIntakeEntry.storageLocation || Object.keys(item.fieldEvidence ?? {}).length);
      if (!draft.valueRef.current.pending) {
        const incomplete = entries.findIndex(item => !item.foodName.trim() && hasDetails(item));
        if (incomplete !== -1) { setActiveIndex(incomplete); throw new Error("请补全这项的食材名称，或移除这项"); }
      }
      const named = entries.filter(item => item.foodName.trim());
      if (!draft.valueRef.current.pending && !named.length) throw new Error("请填写食材名称");
      const pending = draft.valueRef.current.pending ?? buildIntake(named, Crypto.randomUUID());
      await draft.save({ ...draft.valueRef.current, pending });
      if (!current()) return;
      await saveIntake(pending);
      if (!current()) return;
      await draft.clear();
      if (current()) onSaved();
    } catch (reason) {
      if (current()) {
        if (reason && typeof reason === "object" && "status" in reason && [400, 422].includes(Number(reason.status))) await draft.save({ ...draft.valueRef.current, pending: null }).catch(() => undefined);
        setError(reason instanceof Error ? reason.message : "保存结果尚未确认，请重试；不会重复入库");
      }
    } finally { sending.current = false; if (current()) setBusy(false); }
  };
  if (!draft.ready) return <View className="p-5">{draft.error ? <Text className="text-critical">{draft.error}</Text> : <ActivityIndicator />}</View>;
  const named = draft.value.entries.map((e,i)=>({e,i})).filter(({e})=>e.foodName.trim());
  const locked = Boolean(draft.value.pending);
  const effectiveStage = locked ? "review" : stage;
  const wheel = wheelIndex!==null && draft.value.entries[wheelIndex] && !locked
    ? <QuantityWheel key={wheelIndex} name={draft.value.entries[wheelIndex].foodName} value={draft.value.entries[wheelIndex].quantity} bottomInset={bottomInset}
        onCancel={()=>setWheelIndex(null)} onSave={quantity=>{changeAt(wheelIndex,{quantity});setWheelIndex(null);}}/> : null;
  const notice = (locked || error || draft.error) ? <View className="px-4 pt-3">{locked&&<Text className="text-copy-muted">上次入库结果尚未确认，重试沿用原请求。</Text>}{error||draft.error?<Text accessibilityRole="alert" className="text-critical">{error||draft.error}</Text>:null}</View> : null;
  if(catalogMode && effectiveStage==="picker") return <View className="flex-1">
    {notice}
    <View className="h-12 flex-row items-center bg-canvas px-4"><TouchableOpacity onPress={onClose} accessibilityLabel="返回厨房" className="w-[84px]"><Text className="font-bold text-brand">‹ 厨房</Text></TouchableOpacity><View className="flex-1 flex-row items-center justify-center gap-1"><Image source={require("@/assets/logo.png")} style={{width:22,height:22}}/><Text accessibilityRole="header" className="text-base font-bold text-ink">添加食材</Text></View><TouchableOpacity onPress={onMore} accessibilityLabel="更多录入方式" className="w-[84px] items-end"><FontAwesome6 name="ellipsis" size={18} colorClassName="accent-brand"/></TouchableOpacity></View>
    <IntakeCatalog entries={draft.value.entries} inventory={inventory} onPick={pick} onRemove={reduce} onReview={()=>setStage("review")}
      onCustom={name=>{ if(name){const defaults=inferIngredientDefaults(name);append(changeManualEntry(blankIntakeEntry,{foodName:name,category:defaults.category,storageLocation:defaults.storageLocation},"rule"));setStage("review");}}} onPhoto={()=>onRecognize?.()} bottomInset={bottomInset}/>
    {wheel}
  </View>;
  if(catalogMode && effectiveStage==="review") return <View className="flex-1">
    <View className="h-12 flex-row items-center justify-between border-b border-line bg-kitchen-paper px-4">
      <TouchableOpacity onPress={()=>setStage("picker")} disabled={locked||busy} className="min-h-11 justify-center"><Text className="font-bold text-brand">‹ 继续选</Text></TouchableOpacity>
      <View className="flex-row items-center gap-1"><Image source={require("@/assets/logo.png")} style={{width:22,height:22}}/><Text className="text-base font-bold text-ink">待添加清单</Text></View><View className="w-[72px]"/>
    </View>
    {notice}
    <View className="flex-row items-center gap-3 border-b border-line bg-canvas px-3.5"><Text className="flex-1 text-xs text-copy-muted">共 {named.length} 项 · 左滑可删</Text><TouchableOpacity className="min-h-11 justify-center" disabled={locked||busy} onPress={()=>{const entries=draft.valueRef.current.entries;const empty=entries.findIndex(e=>!e.foodName.trim());if(empty>=0){setActiveIndex(empty);setStage("detail");}else if(entries.length<100){put([...entries,{...blankIntakeEntry}]);setActiveIndex(entries.length);setStage("detail");}}}><Text className="text-xs font-bold text-brand">+ 补录</Text></TouchableOpacity><TouchableOpacity onPress={()=>onRecognize?.()} disabled={locked||busy} className="min-h-11 flex-row items-center gap-1"><FontAwesome6 name="camera" size={13} colorClassName="accent-brand"/><Text className="text-xs font-bold text-brand">拍照追加</Text></TouchableOpacity></View>
    <ScrollView className="flex-1 bg-kitchen-paper" keyboardShouldPersistTaps="handled">
      {named.map(({e,i})=><SwipeIntakeRow key={i} disabled={locked||busy} onRemove={()=>removeAt(i)}><View className="min-h-[102px] flex-row items-center gap-2.5 border-b border-line bg-kitchen-paper px-3.5 py-2.5">
        {e.imageUrl?<Image source={{uri:e.imageUrl}} className="h-16 w-16 rounded-xl border border-line bg-canvas"/>:null}
        <View className="min-w-0 flex-1">
          <View className="flex-row items-start justify-between">
            <TouchableOpacity className="min-w-0 flex-1" onPress={()=>{setActiveIndex(i);setStage("detail");}} disabled={locked||busy} accessibilityLabel={"编辑"+e.foodName}><Text className="text-[15px] font-bold text-ink">{e.foodName}</Text><Text className="mt-1 text-xs text-copy-muted"><StorageText location={e.storageLocation}/> · {e.expirationDate||"未设到期日"}</Text></TouchableOpacity>
            <TouchableOpacity accessibilityLabel={"移除"+e.foodName} disabled={locked||busy} onPress={()=>removeAt(i)} hitSlop={6} className="h-7 w-7 items-center justify-center"><FontAwesome6 name="xmark" size={12} colorClassName="accent-copy-muted"/></TouchableOpacity>
          </View>
          <View className="mt-2 flex-row justify-end"><ReviewStepper name={e.foodName} quantity={e.quantity} onReduce={()=>step(i,-1)} onIncrease={()=>step(i,1)} onEdit={()=>setWheelIndex(i)} disabled={locked||busy}/></View>
        </View>
      </View></SwipeIntakeRow>)}
      {!named.length&&<Text className="p-5 text-center text-copy-muted">还未添加食材</Text>}
    </ScrollView>
    {undo && !locked && <View className="flex-row items-center justify-between bg-brand-soft px-4 py-2"><Text className="text-sm text-brand">已移除 {undo.entry.foodName}</Text><TouchableOpacity onPress={()=>{const es=draft.valueRef.current.entries.filter(e=>e.foodName.trim()||e.quantity||e.expirationDate||e.imageUrl||Object.keys(e.fieldEvidence??{}).length||e.category!==blankIntakeEntry.category||e.storageLocation!==blankIntakeEntry.storageLocation);if(es.length<100){es.splice(Math.min(undo.index,es.length),0,undo.entry);put(es);}setUndo(null);}}><Text className="font-bold text-brand">撤销</Text></TouchableOpacity></View>}
    {discard && !locked && <View className="border-t border-line bg-surface p-4"><Text className="mb-2 text-ink">放弃本次添加？不会写入库存。</Text><View className="flex-row gap-3"><TouchableOpacity onPress={()=>setDiscard(false)} className="flex-1 rounded-xl border border-line p-3"><Text className="text-center text-ink">继续编辑</Text></TouchableOpacity><TouchableOpacity onPress={()=>{setDiscard(false);setUndo(null);void draft.clear().then(()=>{setStage("picker");onClose?.();}).catch(()=>setError("草稿未清除，请重试"));}} className="flex-1 rounded-xl bg-danger-soft p-3"><Text className="text-center text-critical">放弃</Text></TouchableOpacity></View></View>}
    <View className="flex-row gap-3 border-t border-line bg-kitchen-paper px-4 pt-2.5" style={{paddingBottom:Math.max(bottomInset,12)}}>
      {!locked&&<TouchableOpacity onPress={()=>setDiscard(true)} disabled={busy} className="min-h-12 items-center justify-center rounded-xl border border-line px-4"><Text className="font-bold text-ink">取消</Text></TouchableOpacity>}
      <TouchableOpacity accessibilityLabel={"确认添加 "+named.length+" 项"} onPress={()=>void save()} disabled={busy||!named.length&&!locked} className="min-h-11 flex-1 items-center justify-center rounded-[13px] bg-brand-strong dark:bg-brand-fill disabled:opacity-50">{busy?<ActivityIndicator/>:<Text className="text-base font-bold text-white">{locked?"重试保存":"确认添加 "+named.length+" 项"}</Text>}</TouchableOpacity>
    </View>
    {wheel}
  </View>;
  return <>
    {catalogMode && <View className="h-14 flex-row items-center border-b border-line bg-surface px-4"><TouchableOpacity onPress={()=>setStage("review")} className="w-[84px]"><Text className="font-bold text-brand">‹ 清单</Text></TouchableOpacity><Text className="flex-1 text-center text-base font-bold text-ink">编辑食材</Text><View className="w-[84px]"/></View>}
    {(draft.value.pending || error || draft.error) && <View className="px-5 pt-3">{draft.value.pending && <Text className="text-copy-muted">上次保存结果待确认。再次保存会核验同一请求，不会重复添加。</Text>}{error || draft.error ? <Text accessibilityRole="alert" className="mt-2 text-critical">{error || draft.error}</Text> : null}</View>}
    <InventoryEntryForm key={index} compact editingItem={null}
      saveLabel={catalogMode ? "返回清单" : draft.value.pending ? "重试保存" : draft.value.entries.filter(item => item.foodName.trim()).length > 1 ? "全部入库" : undefined}
      secondaryAction={!catalogMode && !draft.value.pending ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="再加一项"
        disabled={!canAdd} accessibilityState={{ disabled: !canAdd }} onPress={addAnother}
        className="min-h-12 justify-center rounded-xl border border-line px-3 disabled:opacity-45"><Text className="text-sm font-semibold text-brand">再加一项</Text></TouchableOpacity> : undefined}
      evidencePanel={!catalogMode && count > 1 ? <View className="mb-2 min-h-11 flex-row items-center gap-3">
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="上一项" disabled={index === 0 || busy}
          onPress={() => setActiveIndex(index - 1)} className="min-h-11 justify-center disabled:opacity-35"><Text className="text-sm text-brand">上一项</Text></TouchableOpacity>
        <Text accessibilityLiveRegion="polite" className="flex-1 text-center text-xs text-copy-muted">第 {index + 1} 项 / 共 {count} 项</Text>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel="下一项" disabled={index === count - 1 || busy}
          onPress={() => setActiveIndex(index + 1)} className="min-h-11 justify-center disabled:opacity-35"><Text className="text-sm text-brand">下一项</Text></TouchableOpacity>
        {!draft.value.pending && <TouchableOpacity accessibilityRole="button" accessibilityLabel="移除这一项"
          disabled={busy} onPress={removeCurrent} className="min-h-11 justify-center"><Text className="text-xs text-copy-muted">移除</Text></TouchableOpacity>}
      </View> : undefined} {...entry} categoryMenuOpen={categoryMenuOpen} suggestions={draft.value.pending ? [] : searchCommonIngredients(entry.foodName).map(item => ({ name: item.name, category: item.category }))} saving={busy} locked={!!draft.value.pending} bottomInset={bottomInset}
      onFoodNameChange={foodName => change({ foodName })} onApplySuggestion={foodName => { const defaults = inferIngredientDefaults(foodName); change({ foodName, category: defaults.category, storageLocation: defaults.storageLocation }, "rule"); }}
      onToggleCategoryMenu={() => setCategoryMenuOpen(value => !value)} onCategoryChange={category => { change({ category }); setCategoryMenuOpen(false); }} onQuantityChange={quantity => change({ quantity })}
      onStorageLocationChange={storageLocation => change({ storageLocation })} onExpirationDateChange={expirationDate => change({ expirationDate })} onEstimatedExpirationDateChange={expirationDate => change({ expirationDate }, "rule")} onSelectPhoto={onPhoto} onRemovePhoto={() => change({ imageUrl: "" })} onRequestAiRecipe={() => undefined} onDelete={() => undefined} onSave={() => { if(catalogMode) { if(!entry.foodName.trim() && (entry.quantity||entry.expirationDate||entry.imageUrl)) {setError("请填写食材名称");return;}setError("");setStage("review"); } else void save(); }} />
  </>;
}
