/**
 * A small star that appears beside whichever message (prompt or reply) the mouse is over, to
 * toggle its highlight. It's a single floating element on <body> positioned from the message's
 * rect, so nothing is injected into the site's own message markup.
 */
import { platform } from "../platform";
import type { RenderedUnit, Role } from "../platform/types";
import { getHighlight, makeLabel, onHighlightsChanged, toggleHighlight } from "../data/highlights";

const STAR_SIZE = 28;
const HIDE_DELAY_MS = 250;
/** Keep clear of the bar on the right and the site's sticky header at the top. */
const NAV_GUTTER = 84;
const TOP_SAFE_MARGIN = 64;

const STAR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24"><path d="M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z" /></svg>`;

let star: HTMLButtonElement | null = null;
let target: { promptId: string; role: Role } | null = null;
let targetEl: HTMLElement | null = null;
let hideTimer: number | undefined;

function ensureStar(): HTMLButtonElement {
  if (star) return star;

  star = document.createElement("button");
  star.id = "aicm-star";
  star.type = "button";
  star.innerHTML = STAR_SVG;

  star.addEventListener("mouseenter", () => window.clearTimeout(hideTimer));
  star.addEventListener("mouseleave", scheduleHide);
  star.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();

    const conversationId = platform.getConversationId();
    if (!conversationId || !target) return;

    const el = platform.findMessage(target.promptId, target.role);
    void toggleHighlight(conversationId, target.promptId, target.role, makeLabel(el?.textContent ?? ""));
  });

  document.body.appendChild(star);
  return star;
}

function refreshState() {
  if (!star || !target) return;

  const highlighted = !!getHighlight(target.promptId, target.role);
  star.classList.toggle("highlighted", highlighted);
  star.setAttribute(
    "aria-label",
    `${highlighted ? "Remove highlight from" : "Highlight"} this ${target.role === "user" ? "prompt" : "reply"}`,
  );
}

function hide() {
  window.clearTimeout(hideTimer);
  star?.classList.remove("visible");
  targetEl = null;
}

function scheduleHide() {
  window.clearTimeout(hideTimer);
  hideTimer = window.setTimeout(hide, HIDE_DELAY_MS);
}

function showFor(unit: RenderedUnit) {
  window.clearTimeout(hideTimer);
  if (targetEl === unit.el && star?.classList.contains("visible")) return;

  const el = ensureStar();
  target = { promptId: unit.promptId, role: unit.role };
  targetEl = unit.el;

  const rect = unit.el.getBoundingClientRect();
  const maxLeft = document.documentElement.clientWidth - NAV_GUTTER - STAR_SIZE;
  const left = Math.min(rect.right + 8, maxLeft);

  // Stay near the visible top of the message, even when its real top is scrolled off-screen.
  const visibleTop = Math.max(rect.top, TOP_SAFE_MARGIN);
  let top = visibleTop + 8;
  if (top + STAR_SIZE > rect.bottom) top = Math.max(rect.bottom - STAR_SIZE, 0);
  top = Math.min(top, window.innerHeight - STAR_SIZE - 8);

  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
  refreshState();
  el.classList.add("visible");
}

export function initStar() {
  document.addEventListener(
    "mouseover",
    (e) => {
      if (star && e.target instanceof Node && star.contains(e.target)) return;

      const unit = platform.getConversationId() ? platform.unitFromTarget(e.target) : null;
      if (unit) showFor(unit);
      else if (star?.classList.contains("visible")) scheduleHide();
    },
    { passive: true },
  );

  // The message moves under a stationary star while scrolling, so hide it until the mouse moves on.
  document.addEventListener("scroll", hide, { capture: true, passive: true });
  document.addEventListener("mouseleave", scheduleHide);

  onHighlightsChanged(refreshState);
}
