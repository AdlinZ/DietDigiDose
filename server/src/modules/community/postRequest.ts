import { createHash } from "node:crypto";
import { CommunityError } from "./errors.js";
import type { CreatePostInput, Row } from "./types.js";

// Hash normalized user choices only. Network and profile details may change on retry.
export function postRequestHash(input: CreatePostInput) {
  return createHash("sha256").update(JSON.stringify([
    input.category, input.content, input.imageUrls, input.eventStartAt, input.eventEndAt, input.linkedRecipeId,
  ])).digest("hex");
}

export function replayPost(receipt: Row, hash: string, post: Row | null | undefined) {
  if (receipt.request_hash !== hash) {
    throw new CommunityError(409, "此发布编号已用于其他内容，请重新确认", "POST_KEY_CONFLICT");
  }
  if (!post) throw new CommunityError(410, "原动态已不可用，未重复发布", "POST_UNAVAILABLE");
  return { kind: "created" as const, post };
}
