import { Text, TouchableOpacity, View } from "react-native";
import FontAwesome6 from "@/components/ThemedFontAwesome6";

type Props = {
  kind: "inventory" | "recipes";
  unavailable: boolean;
  hasItems?: boolean;
  hideEmptyAdd?: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  hasFilters?: boolean;
  personal?: boolean;
  onRetry: () => void;
  onPrimary: () => void;
  onReset: () => void;
};

export function BrowseEmptyState(props: Props) {
  const inventory = props.kind === "inventory";
  const state = props.unavailable
    ? { title: inventory ? "保鲜库加载失败" : "食谱加载失败", hint: "请检查网络连接后重试。", action: "重试", run: props.onRetry }
    : inventory
      ? props.hasItems
        ? { title: "这个分类暂无食材", hint: "切回全部可以查看保鲜库里的食材。", action: "查看全部食材", run: props.onReset }
        : { title: "保鲜库还没有食材", hint: "先存一份手边的食材，做饭时就能查看。", action: props.hideEmptyAdd ? undefined : "存食材", run: props.onPrimary }
      : props.hasMore
        ? { title: "已加载的食谱没有匹配", hint: "还有食谱没加载，可以继续查找。", action: props.loadingMore ? "加载中…" : "继续加载食谱", run: props.onPrimary }
        : props.hasFilters
          ? { title: "未找到符合条件的食谱", hint: "试试清除筛选后重新查看。", action: "清除筛选", run: props.onReset }
          : { title: props.personal ? "还没有个人食谱" : "当前食谱库暂无内容", hint: undefined, action: undefined, run: undefined };
  const busy = !props.unavailable && !inventory && Boolean(props.hasMore && props.loadingMore);
  return (
    <View className="items-center rounded-[28px] border border-line bg-surface/60 px-5 py-10">
      <FontAwesome6 name={inventory ? "snowflake" : "utensils"} size={28} colorClassName="accent-warm" />
      <Text accessibilityLiveRegion="polite" className="mt-3 text-center text-base font-bold text-ink">{state.title}</Text>
      {state.hint ? <Text className="mt-1 text-center text-xs leading-5 text-copy-muted">{state.hint}</Text> : null}
      {state.action ? (
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={state.action}
          accessibilityState={{ disabled: busy, busy }} disabled={busy} onPress={state.run}
          className="mt-4 min-h-[48px] items-center justify-center rounded-2xl border border-line bg-surface px-5">
          <Text className="text-sm font-bold text-brand-strong">{state.action}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}
