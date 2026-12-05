"use server";

import { revalidatePath } from "next/cache";
import {
  createFeatureRequest,
  deleteFeatureRequest as deleteStoredFeatureRequest,
  toggleFeatureVote,
  updateFeatureRequest as updateStoredFeatureRequest,
} from "@/lib/feedback/queries";
import type { FeedbackVote, FeedbackVoteResult } from "@/lib/feedback/types";

export async function postFeatureRequest(
  formData: FormData,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await createFeatureRequest({
    title: formData.get("title"),
    body: formData.get("body"),
    website: formData.get("website"),
  });
  if (!result.ok) {
    return result;
  }
  if (!result.ignored) {
    revalidatePath("/feedback");
  }
  return { ok: true };
}

export async function castFeatureVote(
  requestId: string,
  choice: Exclude<FeedbackVote, null>,
): Promise<FeedbackVoteResult> {
  const result = await toggleFeatureVote(requestId, choice);
  if (result.ok) {
    revalidatePath("/feedback");
  }
  return result;
}

export async function updateFeatureRequest(
  requestId: string,
  formData: FormData,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await updateStoredFeatureRequest(requestId, {
    title: formData.get("title"),
    body: formData.get("body"),
  });
  if (result.ok) {
    revalidatePath("/feedback");
  }
  return result;
}

export async function deleteFeatureRequest(
  requestId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await deleteStoredFeatureRequest(requestId);
  if (result.ok) {
    revalidatePath("/feedback");
  }
  return result;
}
