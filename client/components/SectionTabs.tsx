import type { ReactNode } from "react";
import { Text, TouchableOpacity, View } from "react-native";
import { songti } from "@/utils/typography";

type Props<Key extends string> = {
  leading?: ReactNode;
  trailing?: ReactNode;
  sections: readonly { key: Key; title: string }[];
  active: Key;
  onSelect: (key: Key) => void;
};

export function SectionTabs<Key extends string>({ sections, active, onSelect, leading, trailing }: Props<Key>) {
  return (
    <View className={`flex-row border-b border-line bg-canvas pt-2 ${leading || trailing ? "px-2" : "px-4"}`}>
      {leading}
      {sections.map(({ key, title }) => (
        <TouchableOpacity key={key} accessibilityRole="tab" accessibilityLabel={title}
          accessibilityState={{ selected: key === active }} onPress={() => onSelect(key)}
          className="min-h-11 flex-1 items-center justify-center pb-1">
          <Text style={songti} className={key === active ? "text-lg font-black text-brand-strong" : "text-base font-bold text-ink/75"}>
            {title}
          </Text>
          {key === active && <View className="absolute bottom-0 h-1 w-7 rounded-full bg-brand-fill" />}
        </TouchableOpacity>
      ))}
      {trailing}
    </View>
  );
}
