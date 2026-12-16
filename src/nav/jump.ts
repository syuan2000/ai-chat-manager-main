import { platform } from "../platform";
import type { Role } from "../platform/types";
import { getOrderedIds } from "./active";

const MAX_TOTAL_MS = 30_000;
const STALL_MS = 6500;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let running: AbortController | null = null;
let flashTimer = 0;
let flashEl: HTMLElement | null = null;

function signature() {
  return platform.getUnits().map(u => `${u.promptId}:${u.role}`).join("|");
}

// Wait for the actual message window to change, not unrelated extension mutations.
function waitForRender(previous: string, signal: AbortSignal, timeout = 280): Promise<void> {
  return new Promise(resolve => {
    let timer = 0, frame = 0;
    const finish = () => {
      observer.disconnect(); clearTimeout(timer); cancelAnimationFrame(frame);
      signal.removeEventListener("abort", finish); resolve();
    };
    const check = () => {
      frame = 0;
      if (signature() !== previous) finish();
    };
    const observer = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(check); });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-chatgpt-search-unit-key"] });
    timer = window.setTimeout(finish, timeout);
    signal.addEventListener("abort", finish, { once: true });
    if (signal.aborted) finish(); else frame = requestAnimationFrame(check);
  });
}
function scrollParent(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/^(auto|scroll|overlay)$/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight + 1) return p;
  }
  return (document.scrollingElement as HTMLElement | null) ?? document.documentElement;
}
function instant(scroller: HTMLElement, top: number) {
  const previous = scroller.style.scrollBehavior;
  scroller.style.scrollBehavior = "auto";
  scroller.scrollTop = top;
  scroller.style.scrollBehavior = previous;
}
function flash(el: HTMLElement) {
  clearTimeout(flashTimer); flashEl?.removeAttribute("data-aicm-flash");
  el.removeAttribute("data-aicm-flash"); void el.offsetWidth;
  el.setAttribute("data-aicm-flash", ""); flashEl = el;
  flashTimer = window.setTimeout(() => { el.removeAttribute("data-aicm-flash"); if (flashEl === el) flashEl = null; }, 1400);
}
function status(text: string) {
  const el = document.getElementById("aicm-jump-status");
  if (el) { el.textContent = text; el.hidden = !text; }
}
export function cancelJump() { running?.abort(); }

export async function jumpToMessage(id: string, role: Role): Promise<void> {
  running?.abort();
  const controller = new AbortController(); running = controller;
  const signal = controller.signal;
  const conversation = platform.getConversationId();
  const started = performance.now();
  const ids = getOrderedIds();
  const index = new Map(ids.map((key, i) => [key, i]));
  const targetIndex = index.get(id);
  let iterations = 0, outcome = "timeout", reachedAt: number | undefined;
  let lastProgress = started, previousSignature = "", lastTop = NaN;
  let previousDirection = 0, reversals = 0;
  let failureTimer = 0;
  const alive = () => !signal.aborted && platform.getConversationId() === conversation;
  const cancel = () => { if (performance.now() - started >= 350) controller.abort(); };
  const keyboard = (e: KeyboardEvent) => { if (e.key === "Escape") controller.abort(); else if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(e.key)) cancel(); };
  window.addEventListener("wheel", cancel, { passive: true, capture: true, signal });
  window.addEventListener("touchstart", cancel, { passive: true, capture: true, signal });
  window.addEventListener("keydown", keyboard, { capture: true, signal });
  document.documentElement.setAttribute("data-aicm-seeking", ""); status("");
  const showTimer = window.setTimeout(() => {
    if (alive()) status(targetIndex === undefined ? "Finding message…" : `Jumping to ${role === "assistant" ? "reply" : "prompt"} ${targetIndex + 1}…`);
  }, 300);
  try {
    while (alive() && performance.now() - started < MAX_TOTAL_MS) {
      const target = platform.findMessage(id, role);
      if (target) {
        const scroller = scrollParent(target);
        const top = target.getBoundingClientRect().top;
        const nearby = Math.abs(top - 72) < scroller.clientHeight * 1.5;
        const smooth = nearby && !reducedMotion();

        // Only animate the last short hop. Leave room for the sticky header.
        const base = scroller === document.scrollingElement ? 0 : scroller.getBoundingClientRect().top;
        const destination = scroller.scrollTop + top - Math.max(72, base + 12);
        if (smooth) scroller.scrollTo({ top: destination, behavior: "smooth" });
        else instant(scroller, destination);

        const deadline = performance.now() + (smooth ? 700 : 160);
        let stable = 0, last = NaN;
        while (alive() && performance.now() < deadline) {
          await new Promise<void>(resolve => window.setTimeout(resolve, 45));
          const current = platform.findMessage(id, role);

          if (!current) break;
          const position = current.getBoundingClientRect().top;
          const visible = current.getBoundingClientRect().bottom > Math.max(72, base) && position < window.innerHeight;
          
          if (visible && reachedAt === undefined) reachedAt = performance.now();
          stable = Math.abs(position - last) < 2 ? stable + 1 : 0; last = position;
          if (stable >= 2 && visible) break;
        }
        if (!alive()) break;
        const settled = platform.findMessage(id, role);
        if (settled) {
          const rect = settled.getBoundingClientRect();
          if (rect.bottom > Math.max(72, base) && rect.top < window.innerHeight) {
            flash(settled); outcome = "success"; reachedAt ??= performance.now(); return;
          }
        }
        // It unmounted or moved during the landing: resume seeking.
      }
      const units = platform.getUnits();
      const known = units.flatMap(u => { const i = index.get(u.promptId); return i === undefined ? [] : [{ ...u, i }]; });
      if (!known.length || targetIndex === undefined) {
        if (performance.now() - lastProgress > STALL_MS) { outcome = "no-indexed-units"; break; }
        await waitForRender(signature(), signal); continue;
      }
      const lowest = Math.min(...known.map(u => u.i));
      const highest = Math.max(...known.map(u => u.i));
      const same = known.find(u => u.i === targetIndex);
      const gap = targetIndex < lowest ? lowest - targetIndex : targetIndex > highest ? targetIndex - highest : 0;
      // If the counterpart is rendered, use its position instead of blindly scrolling down.
      const nearest = known.reduce((a, b) => Math.abs(a.i - targetIndex) <= Math.abs(b.i - targetIndex) ? a : b);
      const anchor = same ?? nearest;
      const scroller = scrollParent(anchor.el);
      const viewport = Math.max(1, scroller.clientHeight);
      const before = signature();
      const beforeTop = scroller.scrollTop;
      if (before !== previousSignature || Math.abs(beforeTop - lastTop) > 2) {
        lastProgress = performance.now(); previousSignature = before; lastTop = beforeTop;
      }
      if (performance.now() - lastProgress > STALL_MS) { outcome = "stalled"; break; }
      let direction = targetIndex < lowest ? -1 : targetIndex > highest ? 1 : same ? (role === "user" ? -1 : 1) : (targetIndex < nearest.i ? -1 : 1);
      if (previousDirection && direction !== previousDirection) reversals++;
      previousDirection = direction;
      // Smaller steps near the target and after overshooting; never skip twenty screens.
      const cap = gap > 10 ? 3 : gap > 3 ? 1.5 : .5;
      const damp = Math.max(.15, 1 / (1 + reversals * .5));
      let step = viewport * cap * damp;
      if (same) {
        const rect = same.el.getBoundingClientRect();
        const desired = scroller.scrollTop + rect.top - Math.max(72, scroller.getBoundingClientRect().top + 12);
        if (Math.abs(desired - scroller.scrollTop) > viewport * .25) {
          direction = Math.sign(desired - scroller.scrollTop); step = Math.min(step, Math.abs(desired - scroller.scrollTop));
        }
      }
      const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      // At a boundary, explore the other side of a missing in-range target.
      if (gap === 0 && ((direction < 0 && beforeTop <= 1) || (direction > 0 && beforeTop >= max - 1))) direction *= -1;
      console.debug("[AICM step]", {
  iteration: iterations,
  target: targetIndex + 1,
  lowest: lowest + 1,
  highest: highest + 1,
  nearest: nearest.i + 1,
  direction: direction < 0 ? "up" : "down",
  gap,
  step: Math.round(step),
  scrollTop: beforeTop,
  maxScroll: max,
  viewport,
  reversals,
  stalledMs: Math.round(
    performance.now() - lastProgress
  ),
});
      instant(scroller, beforeTop + direction * Math.max(24, step));
      console.debug("[AICM scroll result]", {
  before: beforeTop,
  after: scroller.scrollTop,
  moved: scroller.scrollTop - beforeTop,
});
      iterations++;
      await waitForRender(before, signal);
    }
    if (!alive()) outcome = "cancelled";
    else {
      console.warn("[AI Chat Manager] Couldn't reach that message; the page didn't render it. Try again.");
      status("Couldn't reach message. Try again.");
      failureTimer = window.setTimeout(() => { if (!running) status(""); }, 2500);
    }
  } finally {
    clearTimeout(showTimer); controller.abort();
    console.debug("[AICM jump]", { fromConversation: !!conversation, target: targetIndex === undefined ? null : targetIndex + 1, role, outcome, iterations, elapsedMs: Math.round(performance.now() - started), timeToVisibleMs: reachedAt === undefined ? null : Math.round(reachedAt - started) });
    if (running === controller) {
      running = null; document.documentElement.removeAttribute("data-aicm-seeking");
      if (!failureTimer) status("");
      document.dispatchEvent(new Event("aicm-jump-finished"));
    } else if (failureTimer) clearTimeout(failureTimer);
  }
}
