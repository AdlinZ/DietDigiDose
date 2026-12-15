import { SectionTabs } from "@/components/SectionTabs";
import { useSafeRouter } from "@/hooks/useSafeRouter";

const sections = [
  { key: "today", title: "今日" },
  { key: "inventory", title: "保鲜库" },
  { key: "recipes", title: "菜谱" },
  { key: "prep", title: "备餐" },
  { key: "journal", title: "手记" },
] as const;

type KitchenSection = (typeof sections)[number]["key"];

export function KitchenHeader({ active, onSegment }: {
  active: KitchenSection;
  onSegment?: (segment: "inventory" | "recipes") => void;
}) {
  const router = useSafeRouter();
  const select = (target: KitchenSection) => {
    if (target === "today") router.navigate("/");
    else if (target === "prep") router.navigate("/prep");
    else if (target === "journal") router.navigate("/journal");
    else if (onSegment) onSegment(target);
    else router.navigate("/inventory", { segment: target });
  };

  return <SectionTabs sections={sections} active={active} onSelect={select} />;
}
