import { useEffect, useRef, useState } from "react";
import { pickRecipePhoto } from "./pickRecipePhoto";
import { Image, ScrollView, Text, TextInput, TouchableOpacity, View } from "react-native";
import { Screen } from "@/components/Screen";
import { useAuth, useAuthFetch } from "@/contexts/AuthContext";
import { useSafeRouter } from "@/hooks/useSafeRouter";
import { requestJson } from "@/services/api/client";

type Draft = {
  title: string;
  ingredients: { name: string; amount: string }[];
  steps: string[];
  serving_size: number | null;
  cook_time: number | null;
  required_kitchenware: string[];
};
type Preview = { url?: string; draft: Draft; existingId?: number; receipt?: string; confidence?: "low" | "high"; revision?: number };
const aiLabel = process.env.EXPO_PUBLIC_RECIPE_IMPORT_DEMO === "1" ? "模拟 AI" : "AI";
const example = "番茄炒蛋\n食材：番茄 2个，鸡蛋 3个，盐 少许\n厨具：炒锅\n步骤：\n炒熟鸡蛋盛出\n番茄炒软，加入鸡蛋和盐翻匀";
const field = "rounded-xl border border-line bg-surface p-3 text-base text-ink";

export default function RecipeImport() {
  const router = useSafeRouter();
  const { isAuthenticated, user } = useAuth();
  const authFetch = useAuthFetch();
  const [link, setLink] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [rights, setRights] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const [text, setText] = useState("");
  const [draft, setDraft] = useState<Draft>();
  const [existing, setExisting] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    setLink(null); setPhoto(null); setRights(false); setPreview(undefined);
    setText(""); setDraft(undefined); setExisting(null); setBusy(false); setError("");
    return () => active.current?.abort();
  }, [user?.id]);

  function cancel() {
    active.current?.abort();
    active.current = null; setPreview(undefined);
    setBusy(false); setDraft(undefined); setExisting(null); setError("");
  }

  async function pick() {
    const controller = new AbortController();
    active.current = controller;
    setError("");
    try {
      const selected = await pickRecipePhoto();
      if (selected && !controller.signal.aborted) {
        setPhoto(selected); setRights(false); setExisting(null);
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "无法读取图片，请重选");
    }
  }

  async function submit(rules = false) {
    if (busy || !isAuthenticated || ((photo || link !== null) && (!rights || rules))) return;
    const controller = new AbortController();
    active.current = controller;
    setError(""); setBusy(true);
    try {
      const options = {
        method: "POST", signal: controller.signal, timeoutMs: 65000,
        body: JSON.stringify(draft
          ? { ...(preview?.receipt ? { receipt: preview.receipt } : { text }), draft, confirmed: true }
          : link !== null ? { link, rightsConfirmed: rights } : photo ? { image: photo, rightsConfirmed: rights } : { text }),
      };
      if (draft) {
        const result = await requestJson<{ id: number }>(authFetch, "/api/v1/recipes/imports/confirm", options);
        if (!controller.signal.aborted) router.replace("/recipe-detail", { id: result.id });
      } else {
        const result = await requestJson<Preview>(authFetch, rules ? "/api/v1/recipes/imports/preview" : "/api/v1/recipes/imports/recognize", options);
        if (!controller.signal.aborted) {
          if (result.existingId) setExisting(result.existingId);
          else { setPreview(result); setDraft(result.draft); }
        }
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError((cause instanceof Error ? cause.message : "请求失败") + " · 请检查后重试");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <Screen>
    <ScrollView keyboardShouldPersistTaps="handled" className="flex-1 bg-canvas">
      <View className="mx-auto w-full max-w-xl gap-4 px-5 py-6">
        <TouchableOpacity disabled={busy && !!draft} onPress={() => { cancel(); router.back(); }}>
          <Text className="font-bold text-brand">‹ 返回</Text>
        </TouchableOpacity>
        <Text className="text-3xl font-black text-ink">{draft ? "核对食谱" : "智能导入"}</Text>
        <Text className="leading-6 text-copy-muted">{draft ? preview?.url ? "公开菜谱 · 结构化原文" : preview?.receipt ? aiLabel + " 草稿 · 配置 v" + preview.revision : "文字规则 · 未调用 AI" : "仅在确认后保存到个人食谱库"}</Text>
        {!draft ? <>
          {link !== null ? <>
            <Text className="text-sm leading-6 text-copy-muted">仅支持管理员已批准的公开 HTTPS 菜谱 JSON。不会登录、跟随跳转或读取视频。其他平台请粘贴正文。</Text>
            <TextInput className={field} accessibilityLabel="公开菜谱链接" placeholder="https://…" keyboardType="url"
              autoCapitalize="none" autoCorrect={false} editable={!busy} value={link} maxLength={384}
              onChangeText={value => { setLink(value); setRights(false); setExisting(null); setError(""); }} />
            <TouchableOpacity accessibilityRole="checkbox" aria-checked={rights} accessibilityState={{ checked: rights }} disabled={busy}
              onPress={() => setRights(!rights)} className="rounded-xl bg-brand-soft p-4">
              <Text className="font-bold text-brand">{rights ? "已确认 ·" : "□"} 我有权导入这条公开菜谱</Text>
            </TouchableOpacity>
            <TouchableOpacity disabled={busy} onPress={() => { cancel(); setLink(null); setRights(false); }}>
              <Text className="text-brand">改为粘贴正文</Text>
            </TouchableOpacity>
          </> : <>
          <Text className="text-sm leading-6 text-copy-muted">只使用有权分享的素材。点击 AI 识别会将所选内容发送至配置的模型服务。</Text>
          {photo ? <>
            <Image source={{ uri: photo }} resizeMode="contain" className="h-52 w-full rounded-xl bg-surface" />
            <TouchableOpacity accessibilityRole="checkbox" aria-checked={rights} accessibilityState={{ checked: rights }} disabled={busy}
              onPress={() => setRights(!rights)} className="rounded-xl bg-brand-soft p-4">
              <Text className="font-bold text-brand">{rights ? "已确认 ·" : "□"} 我有权使用此图片并同意发送识别</Text>
            </TouchableOpacity>
            <TouchableOpacity disabled={busy} onPress={() => { cancel(); setPhoto(null); setRights(false); }}>
              <Text className="text-brand">移除图片，改用文字</Text>
            </TouchableOpacity>
          </> : <>
          <TouchableOpacity disabled={busy} onPress={() => { cancel(); setLink(""); setRights(false); }}
            className="items-center rounded-xl border border-line bg-surface p-4">
            <Text className="font-bold text-brand">导入公开菜谱链接</Text>
          </TouchableOpacity>
          <TouchableOpacity disabled={busy} onPress={pick} className="items-center rounded-xl border border-line bg-surface p-4">
            <Text className="font-bold text-brand">选择自有菜谱图片</Text>
          </TouchableOpacity>
          <Text className="font-bold text-ink">或粘贴菜谱文字</Text>
          <TextInput accessibilityLabel="菜谱正文" editable={!busy} multiline textAlignVertical="top" maxLength={8000}
            className={field + " min-h-56"} value={text} placeholder={example} onChangeText={value => { setText(value); setExisting(null); setError(""); }} />
          </>}
          </>}
          {existing && <TouchableOpacity onPress={() => router.replace("/recipe-detail", { id: existing })}>
            <Text className="font-bold text-brand">相同来源已保存，查看原食谱 ›</Text>
          </TouchableOpacity>}
        </> : <View pointerEvents={busy ? "none" : "auto"} className="gap-3">
          <Text className="text-sm text-copy-muted">来源 · {preview?.url || (photo ? "自有图片" : "粘贴文字")} ｜ 营养未知，未注明的数值请留空</Text>
          {preview?.confidence === "low" && <Text accessibilityRole="alert" className="rounded-xl bg-warm-soft p-3 text-warm">识别把握较低，请对照原文核实食材、用量和步骤。</Text>}
          {photo && <Image source={{ uri: photo }} resizeMode="contain" className="h-32 w-full rounded-xl bg-surface" />}
          <TextInput accessibilityLabel="菜名" className={field} value={draft.title} onChangeText={title => setDraft({ ...draft, title })} />
          <View className="flex-row gap-3">
            {(["serving_size", "cook_time"] as const).map(key => <View key={key} className="flex-1 gap-1">
              <Text className="text-ink">{key === "serving_size" ? "份数" : "用时（分钟）"}</Text>
              <TextInput className={field} keyboardType="number-pad" placeholder="未知" value={String(draft[key] ?? "")}
                onChangeText={value => { if (/^\d{0,4}$/.test(value)) setDraft({ ...draft, [key]: value ? Number(value) : null }); }} />
            </View>)}
          </View>
          <Text className="font-bold text-ink">食材与用量</Text>
          {draft.ingredients.map((item, index) => <View key={index} className="flex-row items-center gap-2">
            {(["name", "amount"] as const).map(key => <TextInput key={key} style={{ minWidth: 0, width: 0, flex: 1 }} className={field} value={item[key]}
              accessibilityLabel={(key === "name" ? "食材" : "用量") + (index + 1)} placeholder={key === "name" ? "食材" : "未知"}
              onChangeText={value => setDraft({ ...draft, ingredients: draft.ingredients.map((row, i) => i === index ? { ...row, [key]: value } : row) })} />)}
            <TouchableOpacity onPress={() => setDraft({ ...draft, ingredients: draft.ingredients.filter((_, i) => i !== index) })}><Text className="text-copy-muted">移除</Text></TouchableOpacity>
          </View>)}
          <TouchableOpacity onPress={() => setDraft({ ...draft, ingredients: [...draft.ingredients, { name: "", amount: "" }] })}><Text className="text-brand">＋ 添加食材</Text></TouchableOpacity>
          <Text className="font-bold text-ink">厨具（顿号分隔）</Text>
          <TextInput className={field} value={draft.required_kitchenware.join("、")} onChangeText={value => setDraft({ ...draft, required_kitchenware: value ? value.split(/[、，,]/) : [] })} />
          <Text className="font-bold text-ink">步骤（每行一条）</Text>
          <TextInput multiline className={field + " min-h-24"} value={draft.steps.join("\n")} onChangeText={value => setDraft({ ...draft, steps: value.split("\n") })} />
        </View>}
        {!!error && <Text accessibilityRole="alert" className="text-warm">{error}</Text>}
        {!existing && <TouchableOpacity disabled={busy || (link !== null ? !rights || !link.trim() : photo ? !rights : !text.trim()) || !isAuthenticated} className="items-center rounded-2xl bg-brand py-4" onPress={() => submit()}>
          <Text className="font-bold text-white">{!isAuthenticated ? "请先登录" : busy ? (draft ? "正在保存…" : "整理中…") : draft ? "确认保存到我的食谱" : link !== null ? "读取公开菜谱" : aiLabel + " 识别并生成草稿"}</Text>
        </TouchableOpacity>}
        {!draft && link === null && !photo && !busy && !existing && <TouchableOpacity disabled={!text.trim() || !isAuthenticated} onPress={() => submit(true)}>
          <Text className="text-center font-bold text-brand">按示例格式整理文字（不调用 AI）</Text>
        </TouchableOpacity>}
        {(draft || busy) && !(busy && draft) && <TouchableOpacity onPress={cancel}><Text className="text-center text-brand">取消，返回素材</Text></TouchableOpacity>}
      </View>
    </ScrollView>
  </Screen>;
}
