import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Animated, PanResponder, Text, TouchableOpacity, View } from "react-native";

const REVEAL = 76;
/** Horizontal reveal only; vertical scrolling and explicit remove remain available. */
type SwipeProps = { children: ReactNode; disabled: boolean; onRemove: () => void };
export function SwipeIntakeRow(props: SwipeProps) {
  return <SwipeContent key={String(props.disabled)} {...props} />;
}
function SwipeContent({ children, disabled, onRemove }: SwipeProps) {
  const [offset] = useState(() => new Animated.Value(0));
  const [opened,setOpened]=useState(false);
  const start = opened ? -REVEAL : 0;
  const settle = useCallback((open: boolean) => {
    setOpened(open);
    Animated.timing(offset, { toValue: open ? -REVEAL : 0, duration: 160, useNativeDriver: true }).start();
  }, [offset]);
  const gesture=useMemo(()=>PanResponder.create({
    onMoveShouldSetPanResponder: (_e,g)=>!disabled&&Math.abs(g.dx)>14&&Math.abs(g.dx)>Math.abs(g.dy)*1.4&&(g.dx<0||opened),
    onPanResponderGrant:()=>{offset.stopAnimation();},
    onPanResponderMove:(_e,g)=>offset.setValue(Math.min(0,Math.max(-REVEAL,start+g.dx))),
    onPanResponderRelease:(_e,g)=>settle(start+g.dx < -REVEAL/2),
    onPanResponderTerminationRequest:()=>true,
    onPanResponderTerminate:()=>settle(opened),
  }),[disabled,offset,settle,opened,start]);
  return <View className="relative overflow-hidden bg-surface">
    <TouchableOpacity accessibilityLabel="滑动删除食材" accessibilityElementsHidden={!opened} importantForAccessibility={opened?"yes":"no-hide-descendants"} disabled={!opened||disabled}
      onPress={()=>{settle(false);onRemove();}} className="absolute bottom-0 right-0 top-0 items-center justify-center bg-critical-fill" style={{width:REVEAL}}><Text className="font-bold text-white">删除</Text></TouchableOpacity>
    <Animated.View {...gesture.panHandlers} style={{transform:[{translateX:offset}]}}><View className="bg-surface">{children}</View></Animated.View>
  </View>;
}
