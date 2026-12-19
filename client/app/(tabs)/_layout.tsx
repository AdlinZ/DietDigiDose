import { Tabs } from "expo-router";
import { DockActionProvider } from "@/contexts/DockActionContext";
import { AppTabBar } from "@/components/AppTabBar";

export default function TabLayout() {
  return (
    <DockActionProvider>
      <Tabs
        initialRouteName="index"
        backBehavior="history"
        tabBar={props => <AppTabBar {...props} />}
        screenOptions={{ headerShown: false }}
      >
        <Tabs.Screen name="index" options={{ title: "厨房" }} />
        <Tabs.Screen name="recipes" options={{ title: "食谱" }} />
        <Tabs.Screen name="community" options={{ title: "寻味" }} />
        <Tabs.Screen name="profile" options={{ title: "我的" }} />
        <Tabs.Screen name="inventory" options={{ href: null, title: "保鲜库" }} />
        <Tabs.Screen name="prep" options={{ href: null, title: "备餐" }} />
        <Tabs.Screen name="journal" options={{ href: null, title: "饮食手记" }} />
      </Tabs>
    </DockActionProvider>
  );
}
