import React from "react";
import renderer, { act } from "react-test-renderer";
import { Text, TouchableOpacity } from "react-native";
import { SmartDateInput } from "@/components/SmartDateInput";
import { InventoryEntryForm } from "./InventoryEntryForm";
import { blankIntakeEntry } from "./intakeEntry";
jest.mock("@/components/SmartDateInput", () => ({ SmartDateInput: () => null }));
jest.mock("@/components/ThemedFontAwesome6", () => () => null);

test("relative shortcuts route to estimates while the calendar routes to explicit dates", () => {
  const absolute = jest.fn(); const estimated = jest.fn(); const noop = jest.fn();
  let tree!: renderer.ReactTestRenderer;
  act(() => { tree = renderer.create(<InventoryEntryForm {...blankIntakeEntry} editingItem={null} categoryMenuOpen={false} suggestions={[]} saving={false} bottomInset={0}
    onFoodNameChange={noop} onApplySuggestion={noop} onToggleCategoryMenu={noop} onCategoryChange={noop} onQuantityChange={noop} onStorageLocationChange={noop}
    onExpirationDateChange={absolute} onEstimatedExpirationDateChange={estimated} onSelectPhoto={noop} onRemovePhoto={noop} onRequestAiRecipe={noop} onDelete={noop} onSave={noop} />); });
  for (const label of ["3 天", "7 天", "30 天"]) {
    const button = tree.root.findAllByType(TouchableOpacity).find(node => node.findAllByType(Text).some(text => text.props.children === label));
    act(() => button!.props.onPress());
  }
  expect(estimated).toHaveBeenCalledTimes(3); expect(absolute).not.toHaveBeenCalled();
  act(() => tree.root.findByType(SmartDateInput).props.onChange("2026-11-01"));
  expect(absolute).toHaveBeenCalledWith("2026-11-01");
  act(() => tree.unmount());
});

test("saved edit form preserves expiry during location taps, cancel and save; calendar can change it", () => {
  const { buildSavedInventoryPatch, storageLocationChange } = require("./savedEdit") as typeof import("./savedEdit");
  const saved = {
    id: 1, food_name: "测试番茄", category: "蔬菜", quantity: "一盒", quantity_value: 400,
    quantity_unit: "g" as const, expiration_date: "2027-01-08", storage_location: "冷藏" as const,
    image_url: null, is_available: true, version: 7,
  };
  const write = jest.fn();
  const noop = jest.fn();
  function Harness() {
    const [location, setLocation] = React.useState<import("./types").StorageLocation>(saved.storage_location);
    const [expiry, setExpiry] = React.useState(saved.expiration_date);
    return <InventoryEntryForm editingItem={saved} foodName={saved.food_name} category={saved.category} quantity={saved.quantity}
      storageLocation={location} expirationDate={expiry} imageUrl="" categoryMenuOpen={false} suggestions={[]} saving={false} bottomInset={0}
      onFoodNameChange={noop} onApplySuggestion={noop} onToggleCategoryMenu={noop} onCategoryChange={noop} onQuantityChange={noop}
      onStorageLocationChange={next => {
        const change = storageLocationChange(location, next, saved.food_name, true);
        if (!change) return;
        setLocation(change.storageLocation);
        if (change.expirationDate !== undefined) setExpiry(change.expirationDate);
      }} onExpirationDateChange={setExpiry} onSelectPhoto={noop} onRemovePhoto={noop} onRequestAiRecipe={noop} onDelete={noop}
      onSave={() => {
        const patch = buildSavedInventoryPatch(saved, { foodName: saved.food_name, category: saved.category,
          quantity: saved.quantity, storageLocation: location, expirationDate: expiry, imageUrl: "" }, false);
        if (patch) write(patch);
      }} />;
  }
  let tree!: renderer.ReactTestRenderer;
  const open = () => act(() => { tree = renderer.create(<Harness />); });
  const tap = (label: string) => act(() => {
    const button = tree.root.findAllByType(TouchableOpacity).find(node => node.findAllByType(Text).some(text => text.props.children === label));
    button!.props.onPress();
  });
  const dateInput = () => tree.root.findByType(SmartDateInput);
  const save = () => act(() => tree.root.findByType(InventoryEntryForm).props.onSave());
  open();
  tap("冷藏"); expect(dateInput().props.value).toBe(saved.expiration_date); save(); expect(write).not.toHaveBeenCalled();
  tap("冷冻"); expect(dateInput().props.value).toBe(saved.expiration_date);
  act(() => tree.unmount()); expect(write).not.toHaveBeenCalled();
  open(); expect(tree.root.findByType(InventoryEntryForm).props.storageLocation).toBe("冷藏");
  tap("冷冻"); save(); expect(write).toHaveBeenLastCalledWith({ storage_location: "冷冻", version: 7 });
  act(() => dateInput().props.onChange("2027-01-10")); save();
  expect(write).toHaveBeenLastCalledWith({ storage_location: "冷冻", expiration_date: "2027-01-10", version: 7 });
  act(() => tree.unmount());
});
