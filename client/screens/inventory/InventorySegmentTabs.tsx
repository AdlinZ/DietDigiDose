import { Text, TouchableOpacity, View } from "react-native";
import { useScreenDockAction } from "@/contexts/DockActionContext";
import FontAwesome6 from "@/components/ThemedFontAwesome6";

export type InventorySegment = "inventory" | "recipes" | "kitchenware";
type Library = "official" | "personal";

function SectionChoice({ label, count, selected, disabled = false, onPress }: {
  label: string;
  count: number;
  selected: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity accessibilityRole="tab" accessibilityLabel={`${label}，${count}`}
      accessibilityState={{ selected, disabled }} disabled={disabled} onPress={onPress}
      className="min-h-11 flex-row items-center gap-1.5 disabled:opacity-50">
      <Text className={selected ? "text-base font-bold text-brand-strong" : "text-base text-ink/70"}>{label}</Text>
      <Text className={selected ? "text-sm font-bold text-brand" : "text-sm text-copy-muted"}>{count}</Text>
    </TouchableOpacity>
  );
}

export function InventorySegmentTabs({ active, counts, onChange, onAdd, onHistory, library, onLibraryChange, signedIn }: {
  active: InventorySegment;
  counts: Record<"inventory" | "kitchenware" | Library, number>;
  onChange: (segment: InventorySegment) => void;
  onAdd: () => void;
  onHistory: () => void;
  library: Library;
  onLibraryChange: (library: Library) => void;
  signedIn: boolean;
}) {
  const recipes = active === "recipes";
  return (
    <View className="flex-row flex-wrap items-center gap-x-3 bg-canvas px-4 py-1">
      {!recipes && <PantryDockAction label={active === "inventory" ? "存食材" : "存厨具"} onPress={onAdd} />}
      <SectionChoice label={recipes ? "官方库" : "食材"} count={recipes ? counts.official : counts.inventory}
        selected={recipes ? library === "official" : active === "inventory"}
        onPress={() => recipes ? onLibraryChange("official") : onChange("inventory")} />
      <View className="h-3.5 w-px bg-line" />
      <SectionChoice label={recipes ? "我的食谱" : "厨具"} count={recipes ? counts.personal : counts.kitchenware}
        selected={recipes ? library === "personal" : active === "kitchenware"} disabled={recipes && !signedIn}
        onPress={() => recipes ? onLibraryChange("personal") : onChange("kitchenware")} />
      {recipes || (signedIn && active === "inventory") ? (
        <TouchableOpacity onPress={recipes ? onAdd : onHistory} accessibilityRole="button"
          accessibilityLabel={recipes ? "投稿" : "操作历史"}
          className="ml-auto min-h-11 flex-row items-center gap-1.5 pl-1">
          <FontAwesome6 name={recipes ? "pen-to-square" : "clock-rotate-left"} size={13} colorClassName="accent-brand" />
          <Text className="text-sm font-semibold text-brand">{recipes ? "投稿" : "历史"}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

function PantryDockAction({ label, onPress }: { label: string; onPress: () => void }) {
  useScreenDockAction({ route: "inventory", label, onPress });
  return null;
}
