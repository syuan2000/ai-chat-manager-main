import { platform } from "./platform";
import { getIndexStatus } from "./data/prompts";
import { getOrderedIds } from "./nav/active";

const TAG = "[AI Chat Manager]";
const CHECK_INTERVAL_MS = 5000;
const strikes = new Map<string, number>();
let lastConversation: string | null = null;

/** Warns once, after two consecutive failed checks, so slow page loads don't cause noise. */
function report(key: string, ok: boolean, message: string) {
  if (ok) {
    strikes.delete(key);
    return;
  }
  const count = (strikes.get(key) ?? 0) + 1;
  strikes.set(key, count);
  if (count === 2) console.warn(`${TAG} ${message}`);
}

/** Surfaces breakage when the site changes its markup, instead of failing silently. */
export function startHealthCheck() {
  setInterval(() => {
    const id = platform.getConversationId();
    if (id !== lastConversation) {
      strikes.clear();
      lastConversation = id;
    }
    if (!id || document.documentElement.hasAttribute("data-aicm-seeking") ||
        getIndexStatus(id) !== "ready" || !getOrderedIds().length) {
      strikes.clear();
      return;
    }

    report(
      `units:${platform.id}:${location.pathname}`,
      platform.getUnits().length > 0,
      "No conversation messages are currently rendered. The page may still be loading or its markup may have changed.",
    );
  }, CHECK_INTERVAL_MS);
}
