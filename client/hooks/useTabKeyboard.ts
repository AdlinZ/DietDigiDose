import { useEffect, useState } from "react";
import { Keyboard, Platform } from "react-native";

// null when closed. Native keyboard avoidance handles the inset on device.
// On mobile web the keyboard can shrink only the visual viewport.
export function useTabKeyboard() {
  const [inset, setInset] = useState<number | null>(null);
  useEffect(() => {
    if (Platform.OS === "web") {
      const viewport = window.visualViewport;
      if (!viewport) return;
      const update = () => {
        const lostHeight = window.innerHeight - viewport.height;
        setInset(viewport.scale === 1 && lostHeight > 100
          ? Math.max(0, lostHeight - viewport.offsetTop)
          : null);
      };
      update();
      viewport.addEventListener("resize", update);
      viewport.addEventListener("scroll", update);
      return () => {
        viewport.removeEventListener("resize", update);
        viewport.removeEventListener("scroll", update);
      };
    }
    const ios = Platform.OS === "ios";
    const show = Keyboard.addListener(ios ? "keyboardWillShow" : "keyboardDidShow", () => setInset(0));
    const hide = Keyboard.addListener(ios ? "keyboardWillHide" : "keyboardDidHide", () => setInset(null));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return inset;
}
