import { useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { AppState, Platform } from "react-native";

// Only the focused route should re-read server state. Never retry a write here.
export function useRefreshOnResume(refresh: () => void) {
  useFocusEffect(useCallback(() => {
    const subscription = AppState.addEventListener("change", state => {
      if (state === "active") refresh();
    });
    const browser = Platform.OS === "web" && typeof window !== "undefined" ? window : null;
    const online = () => {
      if (AppState.currentState === "active") refresh();
    };
    browser?.addEventListener("online", online);
    return () => {
      subscription.remove();
      browser?.removeEventListener("online", online);
    };
  }, [refresh]));
}
