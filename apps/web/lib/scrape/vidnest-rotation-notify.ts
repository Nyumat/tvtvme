/** Topic the user subscribed to in ntfy. Override with VIDNEST_NTFY_TOPIC. Set that to 0 to disable. */
const DEFAULT_VIDNEST_NTFY_TOPIC = "vidnest-k7m2q9p4x8";

/** One cipher rotation pages once per process, not once per resolver. */
export const VIDNEST_CIPHER_NOTIFY_COOLDOWN_MS = 30 * 60 * 1000;

const ROTATION_TITLE = "VidNest rotated";
const ROTATION_BODY =
  "Stream decrypt failed. Update VIDNEST_STREAM_CIPHER_SECRETS.";

let lastNotifiedAt = 0;

const vidnestNtfyTopic = (): string | null => {
  const configured = process.env.VIDNEST_NTFY_TOPIC?.trim();
  if (configured === "0" || configured === "off") {
    return null;
  }
  // Unit tests must not page the phone unless they opt in with a topic.
  if (process.env.VITEST && !configured) {
    return null;
  }
  return configured || DEFAULT_VIDNEST_NTFY_TOPIC;
};

export const resetVidnestCipherNotifyForTests = (): void => {
  lastNotifiedAt = 0;
};

/** Fire-and-forget. ntfy errors never change the scrape result. */
export const notifyVidnestCipherRotated = (): void => {
  const topic = vidnestNtfyTopic();
  if (!topic) {
    return;
  }

  const now = Date.now();
  if (now - lastNotifiedAt < VIDNEST_CIPHER_NOTIFY_COOLDOWN_MS) {
    return;
  }
  lastNotifiedAt = now;

  void fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
    method: "POST",
    headers: {
      Title: ROTATION_TITLE,
      Priority: "high",
    },
    body: ROTATION_BODY,
  }).catch(() => {
    // A dead ntfy host must not fail the scrape.
  });
};
