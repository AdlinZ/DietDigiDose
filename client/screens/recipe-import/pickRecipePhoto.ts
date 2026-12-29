import { launchImageLibraryAsync, requestMediaLibraryPermissionsAsync } from "expo-image-picker";
import { Platform } from "react-native";

export async function pickRecipePhoto() {
  if (Platform.OS !== "web") {
    const permission = await requestMediaLibraryPermissionsAsync();
    if (!permission.granted) throw new Error("未获相册权限，可在设置中授权或粘贴文字");
  }
  const result = await launchImageLibraryAsync({
    mediaTypes: ["images"], quality: 0.8, base64: true, exif: false,
  });
  if (result.canceled) return null;
  const asset = result.assets[0];
  const bytes = asset?.base64;
  if (!bytes || bytes.length > 5592408 || asset.width * asset.height > 24000000) {
    throw new Error("请选择 4 MB 以内、像素不超过 2400 万的图片");
  }
  const type = bytes.startsWith("/9j/") ? "jpeg" : bytes.startsWith("iVBORw0K") ? "png" : bytes.startsWith("UklG") ? "webp" : null;
  if (!type) throw new Error("仅支持 JPEG、PNG 或 WebP 图片");
  return "data:image/" + type + ";base64," + bytes;
}
