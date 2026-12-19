import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { RecipeLibraryScreen } from "@/screens/inventory";
import DietRecordScreen from "@/screens/diet-record";
import { useSafeRouter, useSafeSearchParams } from "@/hooks/useSafeRouter";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const sections = [["recipes", "食谱"], ["records", "饮食记录"]] as const;
export default function FoodJournalTab() {
  const router = useSafeRouter();
  const { section, view_date, view_record_id } = useSafeSearchParams<{ section?: string; view_date?: string; view_record_id?: number }>();
  const [active, setActive] = useState(section === "records" ? "records" : "recipes");
  const [target, setTarget] = useState({ view_date, view_record_id });
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (section !== "records" && section !== "recipes") return;
    setActive(section);
    if (section === "records") setTarget({ view_date, view_record_id });
    router.setParams({});
  }, [router, section, view_date, view_record_id]);

  return (
    <View className="flex-1 bg-canvas">
      <View className="border-b border-line px-5" style={{ paddingTop: insets.top + 4 }}>
        <View accessibilityRole="tablist" className="flex-row gap-5">
          {sections.map(([key, name]) => (
            <Pressable key={key} accessibilityLabel={name} accessibilityRole="tab" accessibilityState={{ selected: active === key }}
              onPress={() => setActive(key)} className={`min-h-11 justify-center border-b-2 ${active === key ? "border-brand" : "border-transparent"}`}>
              <Text className={active === key ? "text-base font-bold text-brand" : "text-base text-copy-muted"}>{name}</Text>
            </Pressable>
          ))}
        </View>
      </View>
      {active === "recipes" ? <RecipeLibraryScreen embedded /> : <DietRecordScreen embedded historyTarget={target} />}
    </View>
  );
}
