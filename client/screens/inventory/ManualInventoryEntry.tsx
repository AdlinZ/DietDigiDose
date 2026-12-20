import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Text, TouchableOpacity, View } from "react-native";
import * as Crypto from "expo-crypto";
import type { InventoryBulkIntakeInput } from "@dietdigidose/contracts";
import { useAuth } from "@/contexts/AuthContext";
import { getPrivateStorageGeneration } from "@/utils/userStorage";
import { inferIngredientDefaults, searchCommonIngredients } from "@/utils/ingredientRules";
import { InventoryEntryForm } from "./InventoryEntryForm";
import { blankIntakeEntry, buildIntake, changeManualEntry, type IntakeDraft, type IntakeEntry } from "./intakeEntry";
import { useIntakeDraft } from "./useIntakeDraft";

type Props = { saveIntake: (input: InventoryBulkIntakeInput) => Promise<unknown>; onSaved: () => void; onPhoto: (source: "camera" | "library") => void; photoUrl: string; bottomInset: number };
export function ManualInventoryEntry(props: Props) {
  const { user } = useAuth();
  return user ? <AccountEntry key={user.id} {...props} userId={user.id} /> : null;
}
function AccountEntry({ userId, saveIntake, onSaved, onPhoto, photoUrl, bottomInset }: Props & { userId: number }) {
  const initial: IntakeDraft = { entries: [{ ...blankIntakeEntry }], pending: null };
  const draft = useIntakeDraft("@inventory_manual_draft_v1", userId, initial);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [categoryMenuOpen, setCategoryMenuOpen] = useState(false);
  const sending = useRef(false); const photo = useRef(photoUrl);
  const [activeIndex, setActiveIndex] = useState(0);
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
  return <>
    {(draft.value.pending || error || draft.error) && <View className="px-5 pt-3">{draft.value.pending && <Text className="text-copy-muted">上次保存结果待确认。再次保存会核验同一请求，不会重复添加。</Text>}{error || draft.error ? <Text accessibilityRole="alert" className="mt-2 text-critical">{error || draft.error}</Text> : null}</View>}
    <InventoryEntryForm key={index} compact editingItem={null}
      saveLabel={draft.value.pending ? "重试保存" : draft.value.entries.filter(item => item.foodName.trim()).length > 1 ? "全部入库" : undefined}
      secondaryAction={!draft.value.pending ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="再加一项"
        disabled={!canAdd} accessibilityState={{ disabled: !canAdd }} onPress={addAnother}
        className="min-h-12 justify-center rounded-xl border border-line px-3 disabled:opacity-45"><Text className="text-sm font-semibold text-brand">再加一项</Text></TouchableOpacity> : undefined}
      evidencePanel={count > 1 ? <View className="mb-2 min-h-11 flex-row items-center gap-3">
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
      onStorageLocationChange={storageLocation => change({ storageLocation })} onExpirationDateChange={expirationDate => change({ expirationDate })} onEstimatedExpirationDateChange={expirationDate => change({ expirationDate }, "rule")} onSelectPhoto={onPhoto} onRemovePhoto={() => change({ imageUrl: "" })} onRequestAiRecipe={() => undefined} onDelete={() => undefined} onSave={() => void save()} />
  </>;
}
