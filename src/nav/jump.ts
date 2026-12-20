import { platform } from "../platform";
import type { Role } from "../platform/types";
import { getOrderedIds } from "./active";

const MAX_TOTAL_MS = 30_000;
const MAX_PROGRESSING_JUMP_MS = 90_000;
const STALL_MS = 6500;
const SEEK_WAIT_MS = 150;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let running: AbortController | null = null;
let flashTimer = 0;
let flashEl: HTMLElement | null = null;

// Let the host render, then inspect the message window once on the next iteration.
// Avoid a full DOM scan on every MutationObserver callback during a jump.
function waitForRender(signal: AbortSignal, timeout = SEEK_WAIT_MS): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) { resolve(); return; }
    let timer = 0;
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish); resolve();
    };
    timer = window.setTimeout(finish, timeout);
    signal.addEventListener("abort", finish, { once: true });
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
  if (el) {
    if (el.textContent !== text) el.textContent = text;
    if (el.hidden !== !text) el.hidden = !text;
  }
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
  let lastHeight = NaN, firstGap: number | undefined, bestGap = Infinity;
  let maxDuration = MAX_TOTAL_MS;
  let boundaryLowest = Infinity, boundaryProgress = started, boundaryAttempts = 0;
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
    while (alive() && performance.now() - started < maxDuration) {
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
          await waitForRender(signal, 45);
          if (!alive()) break;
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
            flash(settled); 
            outcome = "success"; 
            reachedAt ??= performance.now(); return;
          }
        }
        // It unmounted or moved during the landing: resume seeking.
      }
      const units = platform.getUnits();
      const known = units.flatMap(u => { const i = index.get(u.promptId); return i === undefined ? [] : [{ ...u, i }]; });
      if (!known.length || targetIndex === undefined) {
        if (performance.now() - lastProgress > STALL_MS) {
          outcome = "no-indexed-units"; break; 
        }
        await waitForRender(signal); continue;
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
      const before = known.map(u => `${u.promptId}:${u.role}`).join("|");
      const beforeTop = scroller.scrollTop;
      const height = scroller.scrollHeight;
      const now = performance.now();
      if (before !== previousSignature || Math.abs(beforeTop - lastTop) > 2 || height !== lastHeight) {
        lastProgress = now; previousSignature = before; lastTop = beforeTop; lastHeight = height;
      }
      if (now - lastProgress > STALL_MS) { outcome = "stalled"; break; }
      firstGap ??= gap;
      if (gap < bestGap) {
        bestGap = gap;
        // Only give a distant jump more time once it has genuinely approached the target.
        if (firstGap > 30 && bestGap < firstGap) maxDuration = MAX_PROGRESSING_JUMP_MS;
      }
      // Cold chats may prepend older history and restore scrollTop after every top jump.
      // Continue while earlier prompts appear; fall back to normal seeking on a plateau.
      if (targetIndex === 0 && lowest > 0) {
        if (lowest < boundaryLowest) {
          boundaryLowest = lowest;
          boundaryProgress = now;
        }
        if (now - boundaryProgress < 1800) {
          if (beforeTop > 2) { instant(scroller, 0); boundaryAttempts++; }
          iterations++;
          await waitForRender(signal);
          continue;
        }
      }
      let direction = targetIndex < lowest ? -1 : targetIndex > highest ? 1 : same ? (role === "user" ? -1 : 1) : (targetIndex < nearest.i ? -1 : 1);
      const cap = gap > 60 ? 10 : gap > 30 ? 6 : gap > 10 ? 3 : gap > 3 ? 1.5 : .5;
      let step = viewport * cap;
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
      if (previousDirection && direction !== previousDirection) reversals++;
      previousDirection = direction;
      const damp = Math.max(.15, 1 / (1 + reversals * .5));
      const nextTop = Math.max(0, Math.min(max, beforeTop + direction * Math.max(24, step * damp)));
      if (Math.abs(nextTop - beforeTop) > 1) instant(scroller, nextTop);

      iterations++;
      await waitForRender(signal);
    }
    if (!alive()) outcome = "cancelled";
    else {
      console.warn("[AI Chat Manager] Couldn't reach that message; the page didn't render it. Try again.", { outcome });
      status("Couldn't reach message. Try again.");
      failureTimer = window.setTimeout(() => { if (!running) status(""); }, 2500);
    }
  } catch (error) {
    outcome = alive() ? "error" : "cancelled";
    if (alive()) {
      console.error("[AI Chat Manager] Jump failed", error);
      status("Couldn't reach message. Try again.");
      failureTimer = window.setTimeout(() => { if (!running) status(""); }, 2500);
    }
  } finally {
    clearTimeout(showTimer); controller.abort();
    console.debug("[AICM jump]", { fromConversation: !!conversation, target: targetIndex === undefined ? null : targetIndex + 1, targetId: id, role, outcome, iterations, boundaryAttempts, elapsedMs: Math.round(performance.now() - started), timeToVisibleMs: reachedAt === undefined ? null : Math.round(reachedAt - started) });
    if (running === controller) {
      running = null; document.documentElement.removeAttribute("data-aicm-seeking");
      if (!failureTimer) status("");
      document.dispatchEvent(new Event("aicm-jump-finished"));
    } else if (failureTimer) clearTimeout(failureTimer);
  }
}
