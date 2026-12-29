import { Platform } from "react-native";

export const songti = {
  fontFamily: Platform.select({ ios: "Songti SC", android: "serif", web: '"Songti SC", "SimSun", serif' }),
};
