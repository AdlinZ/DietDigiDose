import { Text, TouchableOpacity, View } from "react-native";
import type { ReactNode } from "react";
import { useScreenDockAction } from "@/contexts/DockActionContext";
import FontAwesome6 from "@/components/ThemedFontAwesome6";

export type InventorySegment = "inventory" | "recipes" | "kitchenware";
function SectionChoice({ label, count, selected, onPress }: {
  label: string;
  count: number;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity accessibilityRole="tab" accessibilityLabel={`${label}，${count}`}
      accessibilityState={{ selected }} onPress={onPress}
      className={"min-h-10 flex-row items-center gap-1 rounded-full px-2.5 disabled:opacity-50 "+(selected?"bg-kitchen-paper":"")}>
      <Text className={selected ? "text-sm font-bold text-brand-strong" : "text-sm text-ink/70"}>{label}</Text>
      <Text className={selected ? "text-sm font-bold text-brand" : "text-sm text-copy-muted"}>{count}</Text>
    </TouchableOpacity>
  );
}

export function InventorySegmentTabs({ active, counts, onChange, onAdd, onHistory, signedIn, hideDockAdd = false, trailing }: {
  active: Exclude<InventorySegment, "recipes">;
  counts: Record<"inventory" | "kitchenware", number>;
  onChange: (segment: InventorySegment) => void;
  onAdd: () => void;
  onHistory: () => void;
  signedIn: boolean;
  hideDockAdd?: boolean;
  trailing?: ReactNode;
}) {
  return (
    <View className="flex-row flex-wrap items-center gap-x-3 bg-canvas px-4 py-1">
      {!hideDockAdd && <PantryDockAction label={active === "inventory" ? "存食材" : "存厨具"} onPress={onAdd} />}
      <View className="flex-row items-center rounded-full border border-line bg-kitchen-sand/50 p-0.5">
        <SectionChoice label="食材" count={counts.inventory} selected={active === "inventory"} onPress={() => onChange("inventory")} />
        <SectionChoice label="厨具" count={counts.kitchenware} selected={active === "kitchenware"} onPress={() => onChange("kitchenware")} />
      </View>
      {trailing}
      {signedIn && active === "inventory" && !trailing && (
        <TouchableOpacity onPress={onHistory} accessibilityRole="button" accessibilityLabel="操作历史"
          className="ml-auto min-h-11 flex-row items-center gap-1.5 pl-1">
          <FontAwesome6 name="clock-rotate-left" size={13} colorClassName="accent-brand" />
          <Text className="text-sm font-semibold text-brand">历史</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

function PantryDockAction({ label, onPress }: { label: string; onPress: () => void }) {
  useScreenDockAction({ route: "inventory", label, onPress });
  return null;
}
