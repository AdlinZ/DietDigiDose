import createIconSet from "@expo/vector-icons/createIconSet";
import ion from "@/assets/kitchen-icons/Ionicons.json";
import material from "@/assets/kitchen-icons/MaterialCommunityIcons.json";

export const Ionicons = createIconSet(ion, "KitchenIonicons", require("@/assets/kitchen-icons/Ionicons.ttf"));
export const MaterialCommunityIcons = createIconSet(material, "KitchenMaterialCommunityIcons", require("@/assets/kitchen-icons/MaterialCommunityIcons.ttf"));
