import "./styles.css";
import { isSupported } from "./platform";
import { onPromptsChanged } from "./data/prompts";
import { onHighlightsChanged } from "./data/highlights";
import { initActive } from "./nav/active";
import { initBar, updateBar } from "./ui/bar";
import { initPanel } from "./ui/panel";
import { initStar } from "./ui/star";
import { syncTheme } from "./ui/theme";
import { startHealthCheck } from "./health-check";

const THROTTLE_MS = 200;
let timer: number | undefined;

function update() {
  timer = undefined;
  try {
    syncTheme();
    updateBar();
  } catch (error) {
    console.error("[AI Chat Manager] update failed", error);
  }
}

// Throttle (not debounce): during streaming, mutations never stop, and a debounce would never fire.
function scheduleUpdate() {
  if (timer === undefined) timer = window.setTimeout(update, THROTTLE_MS);
}

function start() {
  syncTheme(true);
  initActive();
  initBar();
  initPanel();
  initStar();

  // One observer on <body> survives the site swapping out whole sections when navigating between
  // chats, so no URL-change hooks or polling loops are needed.
  new MutationObserver(scheduleUpdate).observe(document.body, { childList: true, subtree: true });

  // Rebuild when the full prompt list arrives, and refresh markers when highlights change.
  onPromptsChanged(scheduleUpdate);
  onHighlightsChanged(scheduleUpdate);

  update();
  startHealthCheck();
}

if (isSupported) start();
