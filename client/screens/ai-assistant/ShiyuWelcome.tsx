import { Image, Text, TouchableOpacity, View, useWindowDimensions } from "react-native";
import FontAwesome6 from "@/components/ThemedFontAwesome6";
import { songti } from "@/utils/typography";

const shiyuPortrait = require("@/assets/images/shiyu.png");

const questions = [
  { icon: "carrot", title: "家里的食材能做什么？", prompt: "用保鲜库里快到期的食材，帮我搭配一餐。" },
  { icon: "clock", title: "15 分钟能做什么菜？", prompt: "帮我推荐一道 15 分钟内能做好的家常菜，列出用料和步骤。" },
  { icon: "chart-simple", title: "今天吃得怎么样？", prompt: "分析我今天的饮食记录，看看下一餐可以怎么搭配。" },
] as const;

export function ShiyuWelcome() {
  const { height } = useWindowDimensions();
  const hour = new Date().getHours();
  const greeting = hour < 5 ? "夜深了" : hour < 11 ? "早上好" : hour < 14 ? "中午好" : hour < 18 ? "下午好" : "晚上好";
  const size = height < 720 ? 100 : 148;
  return (
    <View className="w-full max-w-[480px] flex-1 items-center justify-center self-center py-3">
      <Image source={shiyuPortrait} style={{ width: size, height: size }} resizeMode="contain" accessible={false} />
      <Text className="mt-3 text-sm font-bold text-brand">{greeting}，我是食语</Text>
      <Text style={songti} className="mt-1 text-center text-[26px] font-black text-ink">这顿想吃点什么？</Text>
    </View>
  );
}

export function ShiyuQuestions({ onChoose }: { onChoose: (question: string) => void }) {
  const { height } = useWindowDimensions();
  return (
    <View className="mx-auto mb-4 w-full max-w-[320px]">
      {questions.map(({ icon, title, prompt }, index) => (
        <TouchableOpacity key={title} accessibilityRole="button" accessibilityLabel={title}
          accessibilityHint="填入提问，确认后发送" onPress={() => onChoose(prompt)}
          className={`flex-row items-center gap-3 px-1 active:opacity-60 ${height < 720 ? "min-h-11" : "min-h-14"} ${index ? "border-t border-line/70" : ""}`}>
          <FontAwesome6 name={icon} size={15} colorClassName={index === 1 ? "accent-warm" : "accent-brand"} />
          <Text className="flex-1 text-[15px] text-ink">{title}</Text>
          <FontAwesome6 name="arrow-up" size={13} colorClassName="accent-copy-muted" style={{ transform: [{ rotate: "45deg" }] }} />
        </TouchableOpacity>
      ))}
    </View>
  );
}
