const tags = {
  unknown: { label: "烹饪步骤", icon: "utensils", bg: "bg-brand-soft", text: "text-brand" },
  prep: { label: "切配准备", icon: "kitchen-set", bg: "bg-warm-soft", text: "text-warm" },
  heat: { label: "加热处理", icon: "fire", bg: "bg-danger-soft", text: "text-critical" },
  fry: { label: "煎炒", icon: "fire", bg: "bg-danger-soft", text: "text-critical" },
  simmer: { label: "煮炖", icon: "fire", bg: "bg-brand-soft", text: "text-brand-strong" },
  steam: { label: "蒸煮", icon: "cloud", bg: "bg-info-soft", text: "text-info" },
  blanch: { label: "焯水", icon: "cloud", bg: "bg-info-soft", text: "text-info" },
  marinate: { label: "腌制", icon: "bowl-rice", bg: "bg-info-soft", text: "text-info" },
  season: { label: "调味拌匀", icon: "bowl-rice", bg: "bg-info-soft", text: "text-info" },
  plate: { label: "装盘收尾", icon: "utensils", bg: "bg-brand-soft", text: "text-brand" },
} as const;

// Summarize the leading instruction without adding any cooking advice.
export function getStepActionTag(stepText: string) {
  const lead = stepText.normalize("NFKC").trim().replace(/^(?:第\s*\d+\s*步\s*[:：]?|\d+\s*[.、:)])\s*/, "")
    .split(/[，,。；;！？!?、\n]/u, 1)[0].trim();
  if (/^(?:无需|不用|不要|不能|不必|切勿|避免|小心|如需|可选|视情况)/u.test(lead)) return tags.unknown;
  if (/^(?:装盘|盛出|盛入|摆盘|出锅|分装)/u.test(lead)) return tags.plate;
  if (/^(?:按食材特性加热|加热|复热|预热|热锅|开火|烧开|水烧开|煮沸)/u.test(lead)) return tags.heat;
  if (/^(?:翻炒|爆炒|煸炒|炒匀|煎(?:至|熟|一下)|炸(?:至|熟)|(?:大火|中火|小火)(?:翻炒|炒|煎|炸))/u.test(lead)) return tags.fry;
  if (/^(?:炖煮|炖至|加盖煮|加盖焖|焖煮|煮至|煮熟|炖熟|(?:大火|中火|小火)(?:煮|炖|焖))/u.test(lead)) return tags.simmer;
  if (/^(?:上锅蒸|放入蒸锅|蒸至|蒸熟|隔水蒸|(?:大火|中火|小火)蒸)/u.test(lead)) return tags.steam;
  if (/^(?:焯水|汆烫|(?:放入沸水|下锅)焯)/u.test(lead)) return tags.blanch;
  if (/^(?:腌制|腌渍)|^(?:将|把|用|加入)[^不]{0,22}(?:腌制|腌渍)/u.test(lead)) return tags.marinate;
  if (/^(?:调味|拌匀|搅拌均匀)|^(?:将|把|加入)[^不]{0,22}(?:拌匀|搅拌均匀)$/u.test(lead)) return tags.season;
  if (/^(?:洗净|清洗|切配|切成|切片|切块|切丝|去皮|备好)|^(?:将|把)[^不]{0,28}(?:洗净|切成|切块|切片|切丝|切小块|去皮|剥壳)/u.test(lead)) return tags.prep;
  return tags.unknown;
}
