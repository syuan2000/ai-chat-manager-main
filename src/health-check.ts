import { platform } from "./platform";

const TAG = "[AI Chat Manager]";
const CHECK_INTERVAL_MS = 5000;
const strikes = new Map<string, number>();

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
    if (!platform.getConversationId()) return;

    report(
      `units:${platform.id}:${location.pathname}`,
      platform.getUnits().length > 0,
      `No chat messages matched. The site's markup has probably changed: update src/platform/${platform.id}.ts.`,
    );
  }, CHECK_INTERVAL_MS);
}
