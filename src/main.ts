import "./styles.css";
import { isSupported, platform } from "./platform";
import { onPromptsChanged } from "./data/prompts";
import { onHighlightsChanged } from "./data/highlights";
import { initActive, refreshActive } from "./nav/active";
import { cancelJump } from "./nav/jump";
import { initBar, updateBar } from "./ui/bar";
import { initPanel } from "./ui/panel";
import { initStar } from "./ui/star";
import { syncTheme } from "./ui/theme";
import { startHealthCheck } from "./health-check";

const THROTTLE_MS = 200;
let timer: number | undefined;
let conversation: string | null = null;

function deferDuringJump() {
  // A real conversation change must still be processed promptly.
  return document.documentElement.hasAttribute("data-aicm-seeking") &&
    platform.getConversationId() === conversation;
}

function update() {
  timer = undefined;
  try {
    const id = platform.getConversationId();
    const switched = id !== conversation;
    if (switched) { conversation = id; cancelJump(); }
    // Don't rebuild the rail or merge/refetch prompts for each intermediate scroll.
    if (!switched && document.documentElement.hasAttribute("data-aicm-seeking")) return;
    syncTheme();
    updateBar();
    refreshActive();

  } catch (error) { console.error("[AI Chat Manager] update failed", error); }
}
function scheduleUpdate() {
  if (!deferDuringJump() && timer === undefined) timer = window.setTimeout(update, THROTTLE_MS);
}
function start() {
  syncTheme(true); initActive(); initBar(); initPanel(); initStar();
  new MutationObserver(records => {
    if (deferDuringJump()) return;
    // Ignore extension-only mutations (counter text, markers, popovers, etc.).
    if (records.some(r => {
      const el = r.target instanceof Element ? r.target : r.target.parentElement;
      return !el?.closest("#aicm-root, #aicm-panel, #aicm-star, #aicm-nearby");
    })) scheduleUpdate();
  }).observe(document.body, {
    childList: true, subtree: true, characterData: true,
    attributes: true, attributeFilter: ["data-chatgpt-search-unit-key", "hidden", "inert"],
  });
  onPromptsChanged(scheduleUpdate); onHighlightsChanged(scheduleUpdate);
  document.addEventListener("aicm-jump-finished", scheduleUpdate);
  update(); startHealthCheck();
}
if (isSupported) start();
