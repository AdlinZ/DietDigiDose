import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Platform, Image, Modal, ScrollView, Text, TextInput, TouchableOpacity, View } from "react-native";
import type { DraftSource, MealDraft } from "@/services/api/community";
import FontAwesome6 from "@/components/ThemedFontAwesome6";
import * as Crypto from "expo-crypto";
import { ApiError } from "@/services/api/client";
import * as ImagePicker from "expo-image-picker";
import { Screen } from "@/components/Screen";
import { useAuth, useAuthFetch } from "@/contexts/AuthContext";
import { useSafeRouter, useSafeSearchParams } from "@/hooks/useSafeRouter";
import { SmartDateInput } from "@/components/SmartDateInput";
import { communityApi, mediaApi, recipesApi, type Recipe } from "@/services/api";
import { RecipeCover } from "@/components/RecipeCover";

const CATEGORIES = ["寻味", "榜单", "活动", "问答"];

export default function PostCreateScreen() {
  const { user } = useAuth();
  return <Composer key={user?.id ?? "guest"} />;
}

function Composer() {
  const router = useSafeRouter();
  const params = useSafeSearchParams<{ category?: string; source?: string }>();
  const { isAuthenticated } = useAuth();
  const authFetch = useAuthFetch();
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [category, setCategory] = useState(
    CATEGORIES.includes(params.category || "") ? params.category as string : "寻味"
  );
  const [eventStartAt, setEventStartAt] = useState("");
  const [eventEndAt, setEventEndAt] = useState("");
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [recipePickerVisible, setRecipePickerVisible] = useState(false);
  const [recipeSearch, setRecipeSearch] = useState("");
  const [recipeCandidates, setRecipeCandidates] = useState<Recipe[]>([]);
  const [recipeSearching, setRecipeSearching] = useState(false);
  const [linkedRecipe, setLinkedRecipe] = useState<Recipe | null>(null);
  const [publishing, setPublishing] = useState(false);
  const publishRequestRef = useRef(false);

  useEffect(() => {
    if (!recipePickerVisible) return;
    let active = true;
    const timeout = setTimeout(() => {
      setRecipeSearching(true);
      const query = recipeSearch.trim()
        ? `?search=${encodeURIComponent(recipeSearch.trim())}&pageSize=12`
        : "?pageSize=12";
      void recipesApi.listPage<Recipe>(query)
        .then((result) => {
          if (active) setRecipeCandidates(result.items);
        })
        .catch((error) => {
          if (active) Alert.alert("菜谱加载失败", error instanceof Error ? error.message : "请稍后重试");
        })
        .finally(() => {
          if (active) setRecipeSearching(false);
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [recipePickerVisible, recipeSearch]);

  const [topics, setTopics] = useState("");
  const [source, setSource] = useState<DraftSource>();
  const [choices, setChoices] = useState<DraftSource[]>();
  const [tips, setTips] = useState(false);
  const [notice, setNotice] = useState("");
  const [fallback, setFallback] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [preview, setPreview] = useState<MealDraft>();
  const [busy, setBusy] = useState(false);
  const lastGenerate = useRef(0);
  const request = useRef<AbortController | null>(null);
  const finalText = [title, content, topics].map(x => x.trim()).filter(Boolean).join("\n");
  const image = imageUrls[0];
  // Keep the confirmed payload inside this account-keyed composer. Never retry on mount.
  const fields = {
    content: finalText, category,
    event_start_at: category === "活动" ? eventStartAt : null,
    event_end_at: category === "活动" ? eventEndAt : null,
    linked_recipe_id: linkedRecipe?.id ?? null,
  };
  const pending = useRef<{
    originalImages: string[];
    payload: typeof fields & { image_urls: string[]; idempotency_key: string };
  } | null>(null);
  const previous = pending.current;
  const sameRequest = previous && previous.originalImages.length === imageUrls.length
    && imageUrls.every((imageUrl, i) => previous.originalImages[i] === imageUrl)
    && (Object.keys(fields) as (keyof typeof fields)[]).every(key => previous.payload[key] === fields[key]);

  useEffect(() => {
    let alive = true;
    if (params.source && isAuthenticated) {
      void communityApi.draftSources(authFetch, params.source).then(rows => {
        if (!alive) return;
        setSource(rows[0]);
        if (!rows.length) setNotice("记录不可用，请重新选择");
      }).catch(() => { if (alive) setNotice("记录加载失败，可手动创作"); });
    }
    return () => { alive = false; };
  }, [params.source, isAuthenticated, authFetch]);

  useEffect(() => {
    lastGenerate.current = 0;
    setPreview(undefined);
    setFallback(false);
    setNotice("");
    return () => { request.current?.abort(); request.current = null; };
  }, [title, content, topics, source, tips, image, linkedRecipe, category]);

  const chooseRecord = async () => {
    if (choices) return setChoices(undefined);
    try { setChoices(await communityApi.draftSources(authFetch)); }
    catch { setNotice("无法加载本人记录，请登录后重试"); }
  };

  const generate = async () => {
    if (request.current || Date.now() - lastGenerate.current < 450) return;
    if (!isAuthenticated) return setNotice("登录后可生成，也可直接手动写作");
    if (!image && !source && !linkedRecipe && !content.trim() && !title.trim()) return setNotice("先写点文字、选照片或关联记录");
    const controller = new AbortController();
    lastGenerate.current = Date.now();
    request.current = controller;
    setBusy(true);
    setNotice("");
    try {
      const draft = await communityApi.draft(authFetch, {
        source: source?.key, recipe: linkedRecipe?.title, image, notes: content.trim() || title.trim(),
        style: tips ? "做法心得" : "简短分享",
      }, controller.signal);
      if (!controller.signal.aborted) setPreview(draft);
    } catch {
      if (!controller.signal.aborted) { lastGenerate.current = 0; setNotice("生成失败，原稿已保留。可重试或手动编辑"); }
    } finally {
      if (request.current === controller) request.current = null;
      if (!request.current) setBusy(false);
    }
  };

  const copy = async () => {
    if (!finalText) return setNotice("请先填写文案");
    try {
      await navigator.clipboard.writeText(finalText);
      setNotice("已复制文案，未发布");
      setFallback(false);
    } catch {
      setFallback(true);
      setNotice("无法自动复制，请长按或选中下方文案复制");
    }
  };

  const pickImage = async (camera = false) => {
    try {
      if (camera && Platform.OS !== "web" && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
        setNotice("相机权限未开启，可从相册选择或继续写作");
        return;
      }
      const pick = camera ? ImagePicker.launchCameraAsync : ImagePicker.launchImageLibraryAsync;
      const result = await pick({
        mediaTypes: ["images"], allowsMultipleSelection: !camera, selectionLimit: 9,
        quality: 0.55, base64: true,
      });
      if (result.canceled) return;
      const added = result.assets.filter(asset => asset.base64)
        .map(asset => `data:${asset.mimeType || "image/jpeg"};base64,${asset.base64}`);
      if (!added.length) return setNotice("照片无法读取，请重新选择");
      setImageUrls(current => [...current, ...added].slice(0, 9));
    } catch { setNotice("无法读取照片，请检查权限或继续写作"); }
  };

  const publish = async () => {
    if (publishRequestRef.current) return;
    if (!finalText && !imageUrls.length && !linkedRecipe) {
      setConfirm(false);
      setNotice("添加文字、图片或关联菜谱后即可发布。");
      return;
    }
    if (!isAuthenticated) {
      setConfirm(false);
      setNotice("登录后即可发布，仍可复制文案");
      Alert.alert("登录后发布", "登录后即可把你的美食分享给社区食友。", [
        { text: "取消", style: "cancel" },
        {
          text: "去登录",
          onPress: () => router.push("/login", {
            returnTo: { pathname: "/post-create", params: { category } },
          }),
        },
      ]);
      return;
    }
    if (category === "活动") {
      if (!eventStartAt || !eventEndAt) {
        setConfirm(false); setNotice("请填写活动开始和结束日期。");
        return;
      }
      if (new Date(eventEndAt).getTime() < new Date(eventStartAt).getTime()) {
        setConfirm(false); setNotice("活动结束日期不能早于开始日期。");
        return;
      }
    }
    try {
      publishRequestRef.current = true;
      setPublishing(true);
      if (!sameRequest) {
        const idempotency_key = Crypto.randomUUID();
        const image_urls = await Promise.all(imageUrls.map(async imageUrl => {
          if (!imageUrl.startsWith("data:")) return imageUrl;
          return (await mediaApi.uploadImage(authFetch, imageUrl)).url;
        }));
        pending.current = { originalImages: imageUrls, payload: { ...fields, image_urls, idempotency_key } };
      }
      const createdPost = await communityApi.createPost(authFetch, pending.current!.payload);
      router.replace("/post-detail", { id: createdPost.id, published: true });
    } catch (error) {
      setConfirm(false);
      if (error instanceof ApiError && error.status < 500) {
        setNotice(error.message);
      } else {
        setNotice(pending.current ? "发布结果未确认，请保留此页，核对后可重试原内容" : "图片上传失败，请重试");
      }
      publishRequestRef.current = false;
      setPublishing(false);
    }
  };

  return (
    <Screen safeAreaEdges={["top", "left", "right", "bottom"]}>
      <View className="flex-1 bg-surface">
      <View className="h-14 flex-row items-center justify-between px-4">
        <TouchableOpacity onPress={() => router.back()} className="h-10 w-10 items-center justify-center rounded-full active:bg-background-secondary">
          <FontAwesome6 name="arrow-left" size={15} colorClassName="accent-ink" />
        </TouchableOpacity>
        <Text className="absolute left-0 right-0 text-center text-lg font-black text-ink">写动态</Text>
        <TouchableOpacity onPress={() => setConfirm(true)} disabled={publishing || busy || !!preview} className="z-10 min-w-16 items-center rounded-full bg-brand-fill px-4 py-2.5 disabled:opacity-60">
          {publishing ? <ActivityIndicator size="small" colorClassName="accent-on-brand" /> : <Text className="text-xs font-black text-white">发布</Text>}
        </TouchableOpacity>
      </View>

      <ScrollView keyboardShouldPersistTaps="handled" className="flex-1 px-5 pt-5">
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder="输入标题（可选）"
          placeholderTextColorClassName="accent-copy-muted"
          className="py-2 text-2xl font-black text-ink"
        />
        {category === "活动" ? (
          <View className="mt-3 rounded-2xl border border-line bg-brand-soft p-3">
            <View className="mb-3 flex-row items-center gap-2">
              <FontAwesome6 name="calendar-check" size={13} colorClassName="accent-brand" />
              <Text className="text-xs font-black text-brand">设置活动周期</Text>
            </View>
            <View className="flex-row gap-3">
              <SmartDateInput
                label="开始日期"
                value={eventStartAt}
                onChange={setEventStartAt}
                placeholder="选择开始日期"
                containerStyle={{ flex: 1 }}
                labelStyle={{ fontSize: 11 }}
              />
              <SmartDateInput
                label="结束日期"
                value={eventEndAt}
                onChange={setEventEndAt}
                placeholder="选择结束日期"
                containerStyle={{ flex: 1 }}
                labelStyle={{ fontSize: 11 }}
              />
            </View>
          </View>
        ) : category === "问答" ? (
          <View className="mt-3 flex-row items-center gap-2 rounded-xl bg-warm-soft px-3 py-2.5">
            <FontAwesome6 name="circle-question" size={12} colorClassName="accent-warm" />
            <Text className="flex-1 text-[10px] leading-4 text-warm">发布后，回答数、专业身份和采纳状态会在问答页展示。</Text>
          </View>
        ) : null}
        <TextInput
          value={content}
          onChangeText={setContent}
          placeholder="记录你的美食故事、饮食心得或想问的问题…"
          placeholderTextColorClassName="accent-copy-muted"
          multiline
          textAlignVertical="top"
          className="mt-3 min-h-28 py-1 text-lg leading-8 text-ink"
        />
        {imageUrls.length ? (
          <View className="mb-4">
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
              {imageUrls.map((imageUrl, index) => (
                <View key={`${imageUrl.slice(-24)}-${index}`} className="relative overflow-visible rounded-2xl">
                  <Image source={{ uri: imageUrl }} className="h-24 w-24 rounded-2xl" resizeMode="cover" />
                  <View className="absolute left-1 bottom-1 rounded-full bg-black/55 px-1.5 py-0.5"><Text className="text-[10px] font-bold text-white">{index + 1}</Text></View>
                  <TouchableOpacity onPress={() => setImageUrls((current) => current.filter((_, itemIndex) => itemIndex !== index))} className="absolute -right-1 -top-1 h-6 w-6 items-center justify-center rounded-full bg-black/60">
                    <FontAwesome6 name="xmark" size={11} colorClassName="accent-on-brand" />
                  </TouchableOpacity>
                </View>
              ))}
            </ScrollView>
          </View>
        ) : null}
        {linkedRecipe ? (
          <View className="mb-4 flex-row overflow-hidden rounded-2xl border border-line bg-background-secondary">
            <RecipeCover uri={linkedRecipe.image_url} className="h-20 w-20" placeholderClassName="h-20 w-20" />
            <View className="min-w-0 flex-1 justify-center px-3">
              <Text className="text-[9px] font-black text-brand">将关联完整菜谱</Text>
              <Text className="mt-1 text-xs font-black text-ink" numberOfLines={1}>{linkedRecipe.title}</Text>
              <Text className="mt-1 text-[9px] text-copy-muted">{linkedRecipe.cook_time} 分钟 · {linkedRecipe.difficulty}</Text>
            </View>
            <TouchableOpacity onPress={() => setLinkedRecipe(null)} accessibilityLabel="移除关联菜谱" className="w-11 items-center justify-center">
              <FontAwesome6 name="xmark" size={12} colorClassName="accent-copy-muted" />
            </TouchableOpacity>
          </View>
        ) : null}
        <TextInput value={topics} onChangeText={setTopics} placeholder="#添加话题（可选）"
          placeholderTextColorClassName="accent-copy-muted" className="mb-3 py-2 text-brand" />
        {category === "寻味" && <View className="mb-4 gap-2 rounded-2xl bg-brand-soft p-4">
          <View className="flex-row items-center justify-between">
            <Text className="font-black text-brand-strong">晒饭助手</Text>
            <TouchableOpacity onPress={chooseRecord}><Text className="py-2 text-sm font-bold text-brand">{choices ? "收起记录" : "选择本人记录"}</Text></TouchableOpacity>
          </View>
          {choices && <View>
            {!choices.length && <Text className="text-copy-muted">暂无记录</Text>}
            {choices.map(row => <TouchableOpacity key={row.key} onPress={() => { setSource(row); setChoices(undefined); }}>
              <Text className="py-2 text-sm text-ink">{row.key.startsWith("meal:") ? "制作" : "食记"} · {row.name} · {row.day.slice(0, 10)}</Text>
            </TouchableOpacity>)}
          </View>}
          {source && <TouchableOpacity onPress={() => setSource(undefined)}>
            <Text className="text-sm font-bold text-ink">{source.key.startsWith("meal:") ? "制作" : "食记"} · {source.name} {source.amount} {source.minutes ? source.minutes + " 分钟" : ""}　移除 ×</Text>
          </TouchableOpacity>}
          <Text className="text-xs leading-5 text-copy-muted">生成时将{image ? "首张照片、" : ""}正文（空时用标题）、所选记录的菜名及用量或用时、关联菜谱名发给 AI。不会发布或记入饮食。</Text>
          <View className="flex-row flex-wrap items-center gap-3">
            {["简短分享", "做法心得"].map((label, i) => <TouchableOpacity key={label} onPress={() => setTips(!!i)}>
              <Text className={tips === !!i ? "font-bold text-brand" : "text-copy-muted"}>{tips === !!i ? "✓ " : ""}{label}</Text>
            </TouchableOpacity>)}
            <TouchableOpacity disabled={busy} className="ml-auto rounded-full bg-brand-fill px-4 py-2" onPress={generate}>
              <Text className="font-bold text-on-brand">{busy ? "生成中…" : preview ? "重新生成" : "生成草稿"}</Text>
            </TouchableOpacity>
          </View>
          {busy && <TouchableOpacity onPress={() => {
            request.current?.abort(); request.current = null; lastGenerate.current = 0; setBusy(false); setNotice("已取消，原稿已保留");
          }}><Text className="py-2 font-bold text-brand">取消生成</Text></TouchableOpacity>}
          {preview && <View className="gap-2 rounded-xl bg-surface p-3">
            <Text className="font-black text-ink">{preview.title}</Text>
            <Text className="text-ink">{preview.content}</Text>
            <Text className="text-brand">{preview.topics}</Text>
            {image && preview.candidate !== "" && <Text className="text-sm text-warm">{preview.uncertain ? "识别不确定" : "请核对菜名"} · {preview.candidate || "未识别"}，未写入文案</Text>}
            {preview.candidate && <TouchableOpacity onPress={() => setPreview({ ...preview, title: preview.candidate!, candidate: "" })}>
              <Text className="font-bold text-brand">确认用此菜名作标题</Text>
            </TouchableOpacity>}
            <View className="flex-row justify-between">
              <TouchableOpacity onPress={() => setPreview(undefined)}><Text className="py-2 text-copy-muted">丢弃建议</Text></TouchableOpacity>
              <TouchableOpacity onPress={() => {
                setTitle(preview.title); setContent(preview.content); setTopics(preview.topics); setPreview(undefined);
              }}><Text className="py-2 font-bold text-brand">替换原稿并编辑</Text></TouchableOpacity>
            </View>
          </View>}
        </View>}
        {!!notice && <Text className="mb-2 text-sm text-brand-strong">{notice}</Text>}
        {fallback && <Text selectable className="mb-3 rounded-xl bg-background-secondary p-3 text-ink">{finalText}</Text>}
      </ScrollView>

      <View className="border-t border-line bg-surface px-5 py-3">
        <View className="flex-row items-center justify-between">
          <View className="flex-row items-center gap-3">
            <TouchableOpacity accessibilityLabel="选择照片" onPress={() => pickImage()} disabled={imageUrls.length >= 9} className="h-10 w-10 items-center justify-center rounded-xl active:bg-background-secondary disabled:opacity-40">
              <FontAwesome6 name="image" size={20} colorClassName="accent-copy-muted" />
            </TouchableOpacity>
            <TouchableOpacity accessibilityLabel="拍照" disabled={imageUrls.length >= 9} onPress={() => pickImage(true)}>
              <FontAwesome6 name="camera" size={19} colorClassName="accent-copy-muted" />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setCategory((current) => CATEGORIES[(CATEGORIES.indexOf(current) + 1) % CATEGORIES.length])} className="flex-row items-center gap-2 rounded-xl px-2 py-2 active:bg-background-secondary">
              <FontAwesome6 name="hashtag" size={17} colorClassName="accent-copy-muted" />
              <Text className="text-sm font-bold text-copy-muted">{category}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setRecipePickerVisible(true)} className="h-10 w-10 items-center justify-center rounded-xl active:bg-background-secondary" accessibilityLabel="关联菜谱">
              <FontAwesome6 name="book-open" size={18} colorClassName={linkedRecipe ? "accent-brand" : "accent-copy-muted"} />
            </TouchableOpacity>
          </View>
          <TouchableOpacity disabled={!!preview} onPress={copy}><Text className="py-2 font-bold text-brand">复制文案</Text></TouchableOpacity>
        </View>
        <Text className="mt-1 text-[10px] text-copy-muted">已选 {imageUrls.length}/9 张 · 复制仅含编辑区文字，不会发布</Text>
      </View>

      <Modal visible={confirm} transparent onRequestClose={() => !publishing && setConfirm(false)}>
        <View className="flex-1 justify-center bg-black/50 px-5">
          <View className="max-h-[80%] gap-4 rounded-3xl bg-surface p-5">
            <Text className="text-lg font-black text-ink">公开发布到{category}？</Text>
            {previous && <Text className="text-warm">{sameRequest
              ? "上次未收到成功确认。重试会核对原发布编号，已发布的内容不会重复创建。"
              : "内容已修改，确认后将作为新动态发布。请先核对上次发布结果。"}</Text>}
            <ScrollView><Text className="text-base leading-6 text-ink">{finalText}</Text></ScrollView>
            <Text className="text-copy-muted">{imageUrls.length} 张图片{linkedRecipe ? " · 关联 " + linkedRecipe.title : ""} · 请核对文案中的个人信息</Text>
            <View className="flex-row justify-between">
              <TouchableOpacity disabled={publishing} onPress={() => setConfirm(false)}><Text className="p-3 text-ink">返回修改</Text></TouchableOpacity>
              <TouchableOpacity disabled={publishing} onPress={publish}><Text className="p-3 font-bold text-brand">{publishing ? "发布中…" : sameRequest ? "确认重试" : "确认发布"}</Text></TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
      <Modal visible={recipePickerVisible} animationType="slide" transparent onRequestClose={() => setRecipePickerVisible(false)}>
        <View className="flex-1 justify-end bg-black/45">
          <View className="max-h-[78%] rounded-t-[30px] bg-surface px-5 pb-8 pt-5">
            <View className="flex-row items-center justify-between">
              <View>
                <Text className="text-lg font-black text-ink">关联公开菜谱</Text>
                <Text className="mt-1 text-[10px] text-copy-muted">每篇动态最多关联一份已公开菜谱</Text>
              </View>
              <TouchableOpacity onPress={() => setRecipePickerVisible(false)} className="h-9 w-9 items-center justify-center rounded-full bg-background-secondary">
                <FontAwesome6 name="xmark" size={13} colorClassName="accent-copy-muted" />
              </TouchableOpacity>
            </View>
            <View className="mt-4 flex-row items-center rounded-2xl border border-line bg-background-secondary px-3">
              <FontAwesome6 name="magnifying-glass" size={12} colorClassName="accent-copy-muted" />
              <TextInput
                value={recipeSearch}
                onChangeText={setRecipeSearch}
                placeholder="搜索菜谱名称或食材"
                placeholderTextColorClassName="accent-copy-muted"
                className="ml-2 h-12 flex-1 text-sm text-ink"
              />
              {recipeSearching ? <ActivityIndicator size="small" colorClassName="accent-brand" /> : null}
            </View>
            <ScrollView className="mt-3" keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, paddingBottom: 12 }}>
              {recipeCandidates.map((recipe) => (
                <TouchableOpacity
                  key={recipe.id}
                  onPress={() => {
                    setLinkedRecipe(recipe);
                    setRecipePickerVisible(false);
                  }}
                  className={`flex-row overflow-hidden rounded-2xl border ${linkedRecipe?.id === recipe.id ? "border-brand bg-brand-soft" : "border-line bg-surface"}`}
                >
                  <RecipeCover uri={recipe.image_url} className="h-20 w-20" placeholderClassName="h-20 w-20" />
                  <View className="min-w-0 flex-1 justify-center px-3">
                    <Text className="text-sm font-black text-ink" numberOfLines={1}>{recipe.title}</Text>
                    <Text className="mt-1 text-[10px] text-copy-muted">{recipe.cook_time} 分钟 · {recipe.difficulty} · {recipe.calories} kcal</Text>
                  </View>
                  {linkedRecipe?.id === recipe.id ? <View className="justify-center pr-3"><FontAwesome6 name="check" size={12} colorClassName="accent-brand" /></View> : null}
                </TouchableOpacity>
              ))}
              {!recipeSearching && recipeCandidates.length === 0 ? (
                <View className="items-center py-10"><Text className="text-xs text-copy-muted">没有找到可公开关联的菜谱</Text></View>
              ) : null}
            </ScrollView>
          </View>
        </View>
      </Modal>
      </View>
    </Screen>
  );
}
