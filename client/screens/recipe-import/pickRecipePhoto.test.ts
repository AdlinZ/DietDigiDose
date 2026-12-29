import { launchImageLibraryAsync, requestMediaLibraryPermissionsAsync } from "expo-image-picker";
import { pickRecipePhoto } from "./pickRecipePhoto";

jest.mock("expo-image-picker", () => ({
  requestMediaLibraryPermissionsAsync: jest.fn(), launchImageLibraryAsync: jest.fn(),
}));

const permission = requestMediaLibraryPermissionsAsync as jest.Mock;
const choose = launchImageLibraryAsync as jest.Mock;

test("denied permission never opens the picker", async () => {
  permission.mockResolvedValue({ granted: false });
  await expect(pickRecipePhoto()).rejects.toThrow("相册权限");
  expect(choose).not.toHaveBeenCalled();
});

test("cancellation, missing bytes and incompatible formats do not submit", async () => {
  permission.mockResolvedValue({ granted: true });
  choose.mockResolvedValueOnce({ canceled: true });
  expect(await pickRecipePhoto()).toBeNull();
  choose.mockResolvedValueOnce({ canceled: false, assets: [] });
  await expect(pickRecipePhoto()).rejects.toThrow("4 MB");
  choose.mockResolvedValueOnce({ canceled: false, assets: [{ base64: "invalid" }] });
  await expect(pickRecipePhoto()).rejects.toThrow("JPEG");
});
