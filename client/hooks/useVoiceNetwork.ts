import { useEffect } from "react";
import { Platform } from "react-native";
import * as Network from "expo-network";

function disconnected(state: Network.NetworkState) {
  // Unknown reachability is not evidence of disconnection.
  return state.isConnected === false || state.isInternetReachable === false;
}

export async function isVoiceOffline() {
  if (Platform.OS === "web") return typeof navigator !== "undefined" && navigator.onLine === false;
  try { return disconnected(await Network.getNetworkStateAsync()); }
  catch { return false; }
}

// Both capture modes require a fresh user action after network loss.
export function useVoiceNetwork(onOffline: () => void, onOnline?: () => void) {
  useEffect(() => {
    if (Platform.OS === "web") {
      if (typeof window === "undefined" || !window.addEventListener) return;
      window.addEventListener("offline", onOffline);
      if (onOnline) window.addEventListener("online", onOnline);
      return () => {
        window.removeEventListener?.("offline", onOffline);
        if (onOnline) window.removeEventListener?.("online", onOnline);
      };
    }
    const subscription = Network.addNetworkStateListener(state => {
      if (disconnected(state)) onOffline();
      else if (state.isInternetReachable === true || state.isConnected === true) onOnline?.();
    });
    return () => subscription.remove();
  }, [onOffline, onOnline]);
}
