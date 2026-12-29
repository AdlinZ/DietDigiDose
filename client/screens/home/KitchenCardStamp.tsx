import { Text } from "react-native";
import { songti } from "@/utils/typography";

export function KitchenCardStamp({ glyph }: { glyph: "食" | "烹" | "藏" | "记" }) {
  return (
    <Text accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      allowFontScaling={false} pointerEvents="none" style={songti}
      className="absolute right-2 -top-2 text-[88px] font-black text-brand-strong/5">
      {glyph}
    </Text>
  );
}
