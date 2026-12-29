import { useLayoutEffect, useRef, useState } from "react";
import { Alert, Modal, Platform, Text, TouchableOpacity, View, type AlertButton } from "react-native";

/** React Native's Alert does not render on Web. Preserve explicit choices there. */
export function useActionAlert(scope: unknown) {
  const [pending, setPending] = useState<{ scope: unknown; title: string; message: string; buttons: AlertButton[] } | null>(null);
  const current = useRef(scope);
  useLayoutEffect(() => { current.current = scope; }, [scope]);
  const show = (title: string, message: string, buttons: AlertButton[] = [{ text: "确定" }]) => {
    if (Platform.OS !== "web") {
      Alert.alert(title, message, buttons.map(button => ({ ...button, onPress: () => { if (current.current === scope) button.onPress?.(); } })));
      return;
    }
    setPending({ scope, title, message, buttons });
  };
  const close = () => setPending(null);
  const dialog = pending && pending.scope === scope ? (
    <Modal visible transparent animationType="fade" onRequestClose={close}>
      <View className="flex-1 items-center justify-center bg-black/40 px-6">
        <View accessibilityViewIsModal className="w-full max-w-sm rounded-2xl bg-surface p-5">
          <Text className="text-lg font-bold text-ink">{pending.title}</Text>
          <Text className="mt-2 text-sm leading-6 text-copy-muted">{pending.message}</Text>
          <View className="mt-4 gap-2">
            {pending.buttons.map((button, i) => (
              <TouchableOpacity key={i} accessibilityRole="button" accessibilityLabel={button.text} className="rounded-xl border border-line px-4 py-3" onPress={() => {
                close();
                if (current.current === pending.scope) button.onPress?.();
              }}>
                <Text className={button.style === "destructive" ? "text-center font-bold text-critical" : "text-center font-bold text-ink"}>{button.text}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </View>
    </Modal>
  ) : null;
  return { show, dialog };
}
