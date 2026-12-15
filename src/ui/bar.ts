/**
 * The right-edge bar: an outline toggle on top of one thin line per prompt. Each row also has a lane
 * with two dots for highlights (left = the prompt, right = its reply).
 */
import { platform } from "../platform";
import type { PromptItem, Role } from "../platform/types";
import { getPrompts, toPreview } from "../data/prompts";
import {
  getHighlight,
  getHighlightsVersion,
  makeLabel,
  syncHighlights,
  toggleHighlight,
} from "../data/highlights";
import { clearOrder, onActiveChange, setOrder } from "../nav/active";
import { jumpToMessage } from "../nav/jump";
import { attachPanel, detachPanel, markPanelActive, refreshPanelMarkers, setPanelItems } from "./panel";
import { hideTooltip, showTooltip } from "./tooltip";

const ROOT_ID = "aicm-root";
const BAR_ID = "aicm-bar";
const TOGGLE_ID = "aicm-toggle";
const ROLES: Role[] = ["user", "assistant"];
const KEEP_IN_VIEW_MARGIN = 8;

const LIST_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h10" /></svg>`;

/** Prompt ids the current rows were built from. */
let builtIds: string[] = [];
/** Highlight state the markers currently reflect. */
let builtHighlightsVersion = -1;
let rows: HTMLElement[] = [];
let activeRow: HTMLElement | null = null;

/** Shows/hides the highlight dots of one row from the current highlight state. */
function applyMarkers(row: HTMLElement) {
  const promptId = row.dataset.promptId ?? "";

  row.querySelectorAll<HTMLButtonElement>(".aicm-dot").forEach((dot) => {
    const role = dot.dataset.role as Role;
    const highlight = getHighlight(promptId, role);

    dot.classList.toggle("aicm-dot--empty", !highlight);
    if (highlight) {
      dot.dataset.label = highlight.label;
      dot.setAttribute("aria-label", `Jump to highlighted ${role === "user" ? "prompt" : "reply"}`);
    } else {
      delete dot.dataset.label;
      dot.removeAttribute("aria-label");
    }
  });
}

function createRow(item: PromptItem): HTMLElement {
  const row = document.createElement("div");
  row.className = "aicm-row";
  row.dataset.promptId = item.id;

  const line = document.createElement("button");
  line.type = "button";
  line.className = "aicm-line";
  line.setAttribute("aria-label", "Jump to prompt");

  const mark = document.createElement("div");
  mark.className = "aicm-line-mark";
  line.appendChild(mark);

  const promptText = () => item.text || platform.findMessage(item.id, "user")?.textContent || "";

  line.addEventListener("mouseenter", () => showTooltip(line, toPreview(promptText(), 150) || "(no text)"));
  line.addEventListener("mouseleave", hideTooltip);
  line.addEventListener("click", (e) => {
    hideTooltip();

    // Shift-click is a shortcut to highlight the prompt.
    if (e.shiftKey) {
      const conversationId = platform.getConversationId();
      if (conversationId) void toggleHighlight(conversationId, item.id, "user", makeLabel(promptText()));
      return;
    }

    void jumpToMessage(item.id, "user");
  });

  const lane = document.createElement("div");
  lane.className = "aicm-lane";

  for (const role of ROLES) {
    const dot = document.createElement("button");
    dot.type = "button";
    dot.className = "aicm-dot aicm-dot--empty";
    dot.dataset.role = role;

    dot.addEventListener("mouseenter", () => {
      const label = dot.dataset.label;
      if (label) showTooltip(line, `${role === "user" ? "Prompt" : "Reply"}: ${label}`);
    });
    dot.addEventListener("mouseleave", hideTooltip);
    dot.addEventListener("click", () => {
      hideTooltip();
      void jumpToMessage(item.id, role);
    });

    lane.appendChild(dot);
  }

  row.append(line, lane);
  applyMarkers(row);
  return row;
}

function buildRoot(): { root: HTMLElement; bar: HTMLElement } {
  const root = document.createElement("div");
  root.id = ROOT_ID;

  const toggle = document.createElement("button");
  toggle.id = TOGGLE_ID;
  toggle.type = "button";
  toggle.setAttribute("aria-label", "Prompt outline");
  toggle.setAttribute("aria-controls", "aicm-panel");
  toggle.innerHTML = LIST_ICON;

  const bar = document.createElement("div");
  bar.id = BAR_ID;

  root.append(toggle, bar);
  document.body.appendChild(root);
  attachPanel(toggle, root);

  return { root, bar };
}

function removeRoot(root: HTMLElement) {
  detachPanel();
  root.remove();
  hideTooltip();
  clearOrder();
  builtIds = [];
  rows = [];
  activeRow = null;
}

/** Keeps the active row visible when the bar itself is scrolled (long conversations). */
function keepInView(bar: HTMLElement, row: HTMLElement) {
  const top = row.offsetTop - KEEP_IN_VIEW_MARGIN;
  const bottom = row.offsetTop + row.offsetHeight + KEEP_IN_VIEW_MARGIN;

  if (top < bar.scrollTop) bar.scrollTop = top;
  else if (bottom > bar.scrollTop + bar.clientHeight) bar.scrollTop = bottom - bar.clientHeight;
}

function refreshMarkers() {
  rows.forEach(applyMarkers);
  refreshPanelMarkers();
  builtHighlightsVersion = getHighlightsVersion();
}

export function initBar() {
  onActiveChange((index) => {
    markPanelActive(index);

    const row = rows[index];
    if (!row || row === activeRow) return;

    activeRow?.classList.remove("is-active");
    row.classList.add("is-active");
    activeRow = row;

    const bar = row.parentElement;
    if (bar) keepInView(bar, row);
  });
}

/** Builds or refreshes the bar. Cheap when nothing changed, so it's safe to call often. */
export function updateBar() {
  const existing = document.getElementById(ROOT_ID);
  const conversationId = platform.getConversationId();

  syncHighlights(conversationId);

  const items = conversationId ? getPrompts(conversationId) : [];
  if (items.length === 0) {
    if (existing) removeRoot(existing);
    return;
  }

  if (
    existing &&
    items.length === builtIds.length &&
    items.every((item, i) => item.id === builtIds[i])
  ) {
    if (builtHighlightsVersion !== getHighlightsVersion()) refreshMarkers();
    return;
  }

  const parts = existing
    ? { root: existing, bar: existing.querySelector<HTMLElement>(`#${BAR_ID}`) }
    : buildRoot();
  if (!parts.bar) return;

  hideTooltip();
  rows = items.map(createRow);
  parts.bar.replaceChildren(...rows);
  activeRow = null;

  builtIds = items.map((item) => item.id);
  builtHighlightsVersion = getHighlightsVersion();
  setOrder(builtIds);
  setPanelItems(items);
}
