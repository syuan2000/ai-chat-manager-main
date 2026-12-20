/**
 * Tracks which prompt the reader is currently "inside": the last message whose top edge has scrolled
 * past a reference line near the top of the viewport, mapped back to its prompt. While reading a
 * long reply the prompt itself is usually off-screen (or not even rendered), and this still points at it.
 * Listeners (the bar, the outline panel) decide how to show the active prompt.
 */
import { platform } from "../platform";

/** Fraction of the viewport height, measured from the top. */
const REFERENCE_LINE = 0.2;

let ids: string[] = [];
let indexById = new Map<string, number>();
let activeIndex = -1;
let frame = 0;

const listeners = new Set<(index: number) => void>();

/** Prompt ids in conversation order, as shown in the bar. */
export function getOrderedIds(): string[] {
  return ids;
}

export function getActiveIndex(): number {
  return activeIndex;
}

export function onActiveChange(callback: (index: number) => void) {
  listeners.add(callback);
}

function currentIndex(): number | null {
  const units = platform.getUnits().filter(
    unit => indexById.has(unit.promptId)
);
  if (units.length === 0) return null;

  const line = window.innerHeight * REFERENCE_LINE;

  // Units are in document order, so their tops are monotonic: binary search for the last unit
  // at or above the line.
  let lo = 0;
  let hi = units.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (units[mid].el.getBoundingClientRect().top <= line) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (found >= 0) return indexById.get(units[found].promptId) ?? null;

  // Nothing has reached the line yet, so we're before the first rendered unit.
  const first = units[0];
  const firstIndex = indexById.get(first.promptId);
  if (firstIndex === undefined) return null;
  return first.role === "user" ? Math.max(0, firstIndex - 1) : firstIndex;
}

function update() {
  frame = 0;
  if (document.documentElement.hasAttribute("data-aicm-seeking")) return;
  const index = currentIndex();
  if (index === null || index === activeIndex) return;

  activeIndex = index;
  listeners.forEach((callback) => callback(index));
}

function scheduleUpdate() {
  if (document.documentElement.hasAttribute("data-aicm-seeking")) return;
  if (!frame) frame = requestAnimationFrame(update);
}
export function refreshActive() {
    scheduleUpdate();
}

export function initActive() {
  // Scroll events don't bubble, but they can be captured, which covers whichever
  // element the site happens to use as its scroll container.
  document.addEventListener("scroll", scheduleUpdate, { capture: true, passive: true });
  window.addEventListener("resize", scheduleUpdate);
  // Registered before the bar's completion listener, so that listener sees the settled index.
  document.addEventListener("aicm-jump-finished", () => {
    if (frame) cancelAnimationFrame(frame);
    update();
  });
}

/** Call whenever the list of prompts changes. */
export function setOrder(newIds: string[]) {
  ids = newIds;
  indexById = new Map(newIds.map((id, i) => [id, i]));
  activeIndex = -1;
  scheduleUpdate();
}

export function clearOrder() {
  ids = [];
  indexById = new Map();
  activeIndex = -1;
}
