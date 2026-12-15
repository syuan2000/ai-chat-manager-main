/**
 * Scrolls to a prompt or to the reply to a prompt, including ones the page hasn't rendered yet.
 *
 * Pages only render the messages near the viewport, so for a far-away target we scroll in steps
 * sized from how tall the rendered messages are (so distance, not message count, decides the step),
 * wait for the page to render, re-measure and repeat. It gives up only when there's no progress for a
 * while, and any wheel/touch/key input from the reader cancels it.
 */
import { platform } from "../platform";
import type { Role } from "../platform/types";
import { getOrderedIds } from "./active";

const STEP_DELAY_MS = 100;
const SETTLE_MS = 120;
const SMOOTH_SETTLE_MS = 450;
const MAX_TOTAL_MS = 30_000;
/** Steps in a row without getting closer to the target before giving up (~2.5 s). */
const MAX_STALLED_STEPS = 25;
const MAX_STEP_VIEWPORTS = 20;
/** Ignore input right after the click: trackpad inertia can still be firing wheel events. */
const INPUT_GRACE_MS = 400;
const FLASH_MS = 1400;

/** Only the latest jump runs; starting another (or reader input) cancels the previous one. */
let currentRun = 0;
let flashEl: HTMLElement | null = null;
let flashTimer: number | undefined;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const setSeeking = (on: boolean) => document.documentElement.toggleAttribute("data-aicm-seeking", on);

function scrollParent(el: HTMLElement): HTMLElement {
  for (let node = el.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === "auto" || overflowY === "scroll") && node.scrollHeight > node.clientHeight) {
      return node;
    }
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}

/** Scrolls immediately even if the site's CSS sets scroll-behavior: smooth. */
function scrollByInstant(scroller: HTMLElement, dy: number) {
  const previous = scroller.style.scrollBehavior;
  scroller.style.scrollBehavior = "auto";
  scroller.scrollTop += dy;
  scroller.style.scrollBehavior = previous;
}

function flash(el: HTMLElement) {
  window.clearTimeout(flashTimer);
  flashEl?.removeAttribute("data-aicm-flash");

  el.removeAttribute("data-aicm-flash");
  void el.offsetWidth; // restart the animation if the same element is flashed twice
  el.setAttribute("data-aicm-flash", "");

  flashEl = el;
  flashTimer = window.setTimeout(() => {
    el.removeAttribute("data-aicm-flash");
    if (flashEl === el) flashEl = null;
  }, FLASH_MS);
}

async function land(target: HTMLElement, id: string, role: Role, run: number) {
  // Animate short distances; long ones would take too long to watch.
  const nearby = Math.abs(target.getBoundingClientRect().top) < window.innerHeight * 3;
  const smooth = nearby && !reducedMotion();

  target.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "auto" });
  await sleep(smooth ? SMOOTH_SETTLE_MS : SETTLE_MS);
  if (run !== currentRun) return;

  // Layout can shift once nearby messages finish rendering, so correct any drift.
  const settled = platform.findMessage(id, role) ?? target;
  if (Math.abs(settled.getBoundingClientRect().top) > 8) settled.scrollIntoView({ block: "start" });

  flash(settled);
}

export async function jumpToMessage(id: string, role: Role): Promise<void> {
  const run = ++currentRun;
  const startedAt = Date.now();
  const orderedIds = getOrderedIds();
  const indexById = new Map(orderedIds.map((promptId, i) => [promptId, i]));
  const targetIndex = indexById.get(id) ?? -1;

  const abort = new AbortController();
  const cancel = () => {
    if (run !== currentRun || Date.now() - startedAt < INPUT_GRACE_MS) return;
    currentRun++;
    setSeeking(false);
  };
  for (const type of ["wheel", "touchstart", "keydown"]) {
    window.addEventListener(type, cancel, { passive: true, capture: true, signal: abort.signal });
  }

  setSeeking(true);
  try {
    let bestGap = Infinity;
    let stalled = 0;

    while (run === currentRun && Date.now() - startedAt < MAX_TOTAL_MS) {
      const target = platform.findMessage(id, role);
      if (target) {
        await land(target, id, role, run);
        return;
      }

      const units = platform.getUnits();
      const indices = units
        .map((unit) => indexById.get(unit.promptId))
        .filter((index): index is number => index !== undefined);

      if (indices.length > 0 && targetIndex >= 0) {
        const lowest = Math.min(...indices);
        const highest = Math.max(...indices);
        const goUp = targetIndex < lowest;
        const gap = goUp ? lowest - targetIndex : Math.max(0, targetIndex - highest);

        if (gap < bestGap) {
          bestGap = gap;
          stalled = 0;
        } else {
          stalled++;
        }

        // Average height of one exchange, measured from what's rendered right now.
        const first = units[0].el.getBoundingClientRect();
        const last = units[units.length - 1].el.getBoundingClientRect();
        const viewport = window.innerHeight;
        const perExchange = (last.bottom - first.top) / (highest - lowest + 1) || viewport;

        const distance = Math.max(gap, 1) * perExchange;
        const step = Math.min(Math.max(distance, viewport * 0.8), viewport * MAX_STEP_VIEWPORTS);
        const edge = goUp ? units[0].el : units[units.length - 1].el;
        scrollByInstant(scrollParent(edge), (goUp ? -1 : 1) * step);
      } else {
        stalled++;
      }

      if (stalled > MAX_STALLED_STEPS) break;
      await sleep(STEP_DELAY_MS);
    }

    if (run === currentRun) {
      console.warn("[AI Chat Manager] Couldn't reach that message; the page didn't render it. Try again.");
    }
  } finally {
    abort.abort();
    if (run === currentRun) setSeeking(false);
  }
}
