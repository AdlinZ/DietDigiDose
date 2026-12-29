import React, { useEffect } from "react";
import renderer, { act } from "react-test-renderer";
const mockStore = new Map<string, string>();
const mockComplete = jest.fn();
const mockFetch = jest.fn();
jest.mock("@/services/api", () => ({ dietApi: { completeCooking: (...args: unknown[]) => mockComplete(...args) }, ApiError: class extends Error {} }));
jest.mock("expo-file-system", () => ({ Paths: { cache: { size: 0 } } }));
jest.mock("@react-native-async-storage/async-storage", () => ({ __esModule: true, default: {
  getItem: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItem: jest.fn(async (key: string, value: string) => { mockStore.set(key, value); }),
  removeItem: jest.fn(async (key: string) => { mockStore.delete(key); }),
} }));
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCookingCompletion } from "./useCookingCompletion";
import { invalidatePrivateStorage } from "@/utils/userStorage";
let hook!: ReturnType<typeof useCookingCompletion>;
function Harness({ userId = 601 }: { userId?: number }) { const value = useCookingCompletion(userId, mockFetch); useEffect(() => { hook = value; }); return null; }
const request = { idempotency_key: "cooking-restart-204", inventory_consumptions: [{ item_id: 1, version: 3, mode: "all" as const }],
  production: { food_name: "饭", produced_servings: 2, eaten_servings: 1, eaten_at: "2026-09-11", eaten_time: "12:30", meal_type: "午餐", nutrition_per_serving: {} } };
beforeEach(() => { jest.clearAllMocks(); mockStore.clear(); });

test("lost response survives remount with exact request, then a real second cooking gets a new identity", async () => {
  mockComplete.mockRejectedValueOnce(new Error("response lost")).mockResolvedValue({ repeated: true });
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<Harness />); });
  await act(async () => { await expect(hook.submit(async () => request)).rejects.toThrow("response lost"); });
  act(() => tree.unmount());
  await act(async () => { tree = renderer.create(<Harness />); });
  expect(hook.pending).toEqual(request);
  const rebuild = jest.fn();
  await act(async () => { await hook.submit(rebuild); });
  expect(rebuild).not.toHaveBeenCalled();
  expect(mockComplete.mock.calls[0][1]).toEqual(mockComplete.mock.calls[1][1]);
  expect(hook.pending).toBeNull();
  const next = { ...request, idempotency_key: "cooking-second-204" };
  await act(async () => { await hook.submit(async () => next); });
  expect(mockComplete.mock.calls[2][1].idempotency_key).toBe(next.idempotency_key);
  act(() => tree.unmount());
});

test("persistence failure prevents sending and account switch never restores another account", async () => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<Harness />); });
  (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error("disk full"));
  await act(async () => { await expect(hook.submit(async () => request)).rejects.toThrow("disk full"); });
  expect(mockComplete).not.toHaveBeenCalled();
  mockStore.set("cooking-completion-pending:user:601", JSON.stringify(request));
  await act(async () => { tree.update(<Harness userId={602} />); });
  expect(hook.pending).toBeNull();
  invalidatePrivateStorage(602);
  await expect(hook.submit(async () => request)).rejects.toThrow();
  expect(mockComplete).not.toHaveBeenCalled();
  act(() => tree.unmount());
});

test("two mounted cooking pages cannot race different production keys for one account", async () => {
  let first!: renderer.ReactTestRenderer, second!: renderer.ReactTestRenderer;
  await act(async () => { first = renderer.create(<Harness />); });
  const previous = hook;
  await act(async () => { second = renderer.create(<Harness />); });
  mockComplete.mockResolvedValue({ repeated: false });
  try {
    await act(async () => {
      await Promise.allSettled([previous.submit(async () => request),
        hook.submit(async () => ({ ...request, idempotency_key: "cooking-other-204" }))]);
    });
    expect(mockComplete).toHaveBeenCalledTimes(1);
  } finally { act(() => { first.unmount(); second.unmount(); }); }
});

test("a stale editor must show a newly discovered pending production before sending it", async () => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<Harness />); });
  mockStore.set("cooking-completion-pending:user:601", JSON.stringify(request));
  try {
    const build = jest.fn();
    await act(async () => { await Promise.allSettled([hook.submit(build)]); });
    expect(mockComplete).not.toHaveBeenCalled();
    expect(build).not.toHaveBeenCalled();
    expect(hook.pending).toEqual(request);
    await act(async () => { await hook.submit(build); });
    expect(mockComplete).toHaveBeenCalledWith(mockFetch, request);
  } finally { act(() => tree.unmount()); }
});

test("a late cooking receipt does not clear another unconfirmed production", async () => {
  const key = "cooking-completion-pending:user:601";
  const newer = { ...request, idempotency_key: "cooking-newer-204" };
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<Harness />); });
  mockComplete.mockImplementationOnce(async () => {
    mockStore.set(key, JSON.stringify(newer));
    return { repeated: true };
  });
  try {
    await act(async () => { await hook.submit(async () => request); });
    expect(mockStore.get(key)).toBe(JSON.stringify(newer));
    expect(hook.pending).toEqual(newer);
  } finally { act(() => tree.unmount()); }
});

test("a pending production that appears during inventory preview is preserved", async () => {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => { tree = renderer.create(<Harness />); });
  const key = "cooking-completion-pending:user:601";
  try {
    await act(async () => {
      await Promise.allSettled([hook.submit(async () => {
        mockStore.set(key, JSON.stringify(request));
        return { ...request, idempotency_key: "cooking-later-204" };
      })]);
    });
    expect(mockComplete).not.toHaveBeenCalled();
    expect(mockStore.get(key)).toBe(JSON.stringify(request));
    expect(hook.pending).toEqual(request);
  } finally { act(() => tree.unmount()); }
});
