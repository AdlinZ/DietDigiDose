import { createElement, type ComponentProps } from "react";
import NativeIonicons from "@expo/vector-icons/Ionicons";
import NativeMaterial from "@expo/vector-icons/MaterialCommunityIcons";
import type ion from "@/assets/kitchen-icons/Ionicons.json";
import type material from "@/assets/kitchen-icons/MaterialCommunityIcons.json";

// Only allow glyphs bundled for both platforms. Regenerate with scripts/subset-kitchen-icons.py.
export function Ionicons(props: ComponentProps<typeof NativeIonicons> & { name: keyof typeof ion }) {
  return createElement(NativeIonicons, props);
}
export function MaterialCommunityIcons(props: ComponentProps<typeof NativeMaterial> & { name: keyof typeof material }) {
  return createElement(NativeMaterial, props);
}
