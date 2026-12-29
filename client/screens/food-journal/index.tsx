import { useEffect, useState } from "react";
import { View } from "react-native";
import { SectionTabs } from "@/components/SectionTabs";
import { RecipeLibraryScreen } from "@/screens/inventory";
import DietRecordScreen from "@/screens/diet-record";
import { useSafeRouter, useSafeSearchParams } from "@/hooks/useSafeRouter";
import { useSafeAreaInsets } from "react-native-safe-area-context";

const sections = [
  { key: "recipes", title: "食谱" },
  { key: "records", title: "饮食记录" },
  { key: "stats", title: "统计" },
] as const;
export default function FoodJournalTab() {
  const router = useSafeRouter();
  const { section, view_date, view_record_id } = useSafeSearchParams<{ section?: string; view_date?: string; view_record_id?: number }>();
  const [active, setActive] = useState<typeof sections[number]["key"]>(section === "records" || section === "stats" ? section : "recipes");
  const [target, setTarget] = useState({ view_date, view_record_id });
  const insets = useSafeAreaInsets();
  // Apply a new deep link before rendering the previous panel. Clearing the
  // URL must leave the selected panel and any receipt target intact.
  const [previous, setPrevious] = useState({ section, view_date, view_record_id });
  if (previous.section !== section || previous.view_date !== view_date || previous.view_record_id !== view_record_id) {
    setPrevious({ section, view_date, view_record_id });
    if (section === "records" || section === "recipes" || section === "stats") setActive(section);
    if (section === "records") setTarget({ view_date, view_record_id });
  }
  useEffect(() => {
    if (section !== "records" && section !== "recipes" && section !== "stats") return;
    router.setParams({}, ["section", "view_date", "view_record_id"]);
  }, [router, section, view_date, view_record_id]);

  return (
    <View className="flex-1 bg-canvas">
      <View accessibilityRole="tablist" style={{ paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right }}>
        <SectionTabs sections={sections} active={active} onSelect={setActive} />
      </View>
      {active === "recipes" ? <RecipeLibraryScreen embedded /> : <DietRecordScreen embedded panel={active} historyTarget={target} />}
    </View>
  );
}
