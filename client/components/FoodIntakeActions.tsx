import { Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@/components/KitchenIcons";
import { useAppThemeColors } from "@/hooks/useAppThemeColors";

export function FoodIntakeActions({ onManual, onPhoto, photoBusy = false }: {
  onManual: () => void; onPhoto: () => void; photoBusy?: boolean;
}) {
  const colors = useAppThemeColors();
  return (
    <View className="flex-row gap-2">
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="录入食材" onPress={onManual}
        className="min-h-12 flex-1 flex-row items-center justify-center gap-2 rounded-2xl border border-line bg-surface px-2">
        <Ionicons name="add-outline" size={19} color={colors["brand-strong"]} />
        <Text className="shrink text-center text-sm font-bold text-brand-strong">录入食材</Text>
      </TouchableOpacity>
      <TouchableOpacity accessibilityRole="button" accessibilityLabel="拍照入库" accessibilityState={{ disabled: photoBusy }}
        disabled={photoBusy} onPress={onPhoto}
        className="min-h-12 flex-1 flex-row items-center justify-center gap-2 rounded-2xl bg-kitchen-sage px-2 disabled:opacity-50">
        <Ionicons name="camera-outline" size={18} color={colors["brand-strong"]} />
        <Text className="shrink text-center text-sm font-bold text-brand-strong">拍照入库</Text>
      </TouchableOpacity>
    </View>
  );
}
