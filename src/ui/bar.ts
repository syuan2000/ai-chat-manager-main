import "./rail.css";
import { platform } from "../platform";
import type { PromptItem, Role } from "../platform/types";
import { getPrompts, getIndexStatus, toPreview } from "../data/prompts";
import { getHighlight, getHighlightsVersion, syncHighlights, toggleHighlight, makeLabel } from "../data/highlights";
import { clearOrder, getActiveIndex, onActiveChange, setOrder } from "../nav/active";
import { jumpToMessage } from "../nav/jump";
import { attachPanel, detachPanel, markPanelActive, refreshPanelMarkers, setPanelItems } from "./panel";
import { showNearby, hideNearby, scheduleHideNearby, cancelHideNearby } from "./tooltip";

let root: HTMLElement | null = null;
let rail: HTMLElement | null = null;
let track: HTMLElement | null = null;
let indicator: HTMLElement | null = null;
let counter: HTMLElement | null = null;
let items: PromptItem[] = [];
let conversation: string | null = null;
let signature = "";
let highlightVersion = -1;
let compressed = false;
let hoverIndex = -1;
let openTimer: number | undefined;
let active = -1;
let clusters: { y: number; indices: number[] }[] = [];
const LIST_ICON = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h10" /></svg>`;
const highlighted = (id: string) => !!(getHighlight(id, "user") || getHighlight(id, "assistant"));
const clamp = (i: number) => Math.max(0, Math.min(items.length - 1, i));
const percent = (i: number) => items.length <= 1 ? 50 : (i + 0.5) / items.length * 100;
function jump(i: number, role: Role = "user") {
  const item = items[i]; if (!item) return;
  dismiss(); void jumpToMessage(item.id, role);
}
function dismiss() { window.clearTimeout(openTimer); hoverIndex = -1; hideNearby(); }
function preview(i: number, immediate = false) {
  if (!rail || !items.length || root?.classList.contains("is-panel-open")) return;
  cancelHideNearby();
  if (hoverIndex === i && !immediate) return;
  window.clearTimeout(openTimer); hoverIndex = i;
  const render = () => {
    if (!rail || hoverIndex !== i || root?.classList.contains("is-panel-open")) return;
    const start = Math.max(0, Math.min(i - 1, items.length - 3));
    const cluster = compressed ? clusters.find(c => Math.abs(c.y - percent(i)) <= 100 * 6 / Math.max(1, track?.clientHeight ?? 360)) : undefined;
    const indices = [...new Set([...Array.from({ length: Math.min(3, items.length) }, (_, offset) => start + offset), ...(cluster?.indices ?? [])])].sort((a, b) => a - b);
    const nearby = indices.map(index => ({
      index, text: toPreview(items[index].text || platform.findMessage(items[index].id, "user")?.textContent || "", 160) || "(no text)",
      promptStar: !!getHighlight(items[index].id, "user"), reply: getHighlight(items[index].id, "assistant")?.label,
    }));
    showNearby(rail, nearby, i, items.length, jump);
  };
  if (immediate) render(); else openTimer = window.setTimeout(render, 160);
}
function indexAt(e: PointerEvent | MouseEvent) {
  const rect = track!.getBoundingClientRect();
  return clamp(Math.floor((e.clientY - rect.top) / Math.max(1, rect.height) * items.length));
}
function marker(y: number, cls: string) {
  const el = document.createElement("span"); el.className = cls; el.style.top = `${y}%`; el.setAttribute("aria-hidden", "true"); return el;
}
function updateActive(i: number) {
  active = i;
  if (indicator) { indicator.hidden = i < 0 || i >= items.length; indicator.style.top = `${percent(i)}%`; }
  if (counter && conversation) {
    const status = getIndexStatus(conversation);
    const partial = status === "partial";
    const label = status === "loading" ? "Indexing…" : partial ? `${items.length} known` : `${i < 0 ? "–" : i + 1}/${items.length}`;
    if (counter.textContent !== label) counter.textContent = label;
    counter.title = partial ? "Partial index — some prompts may be unavailable" : "Current prompt / total prompts";
  }
  track?.querySelectorAll<HTMLButtonElement>(".aicm-tick-target").forEach((b, idx) => { if (idx === i) b.setAttribute("aria-current", "location"); else b.removeAttribute("aria-current"); });
}
function renderRail() {
  if (!rail || !track || !conversation) return;
  dismiss();
  const status = getIndexStatus(conversation);
  rail.hidden = items.length < 3 && status !== "loading";
  track.hidden = status === "loading" || items.length < 3;
  rail.classList.toggle("is-loading", status === "loading");
  const height = Math.max(24, track.getBoundingClientRect().height || Math.min(360, innerHeight * .5));
  compressed = items.length > Math.floor(height / 24);
  track.classList.toggle("is-compressed", compressed);
  track.replaceChildren();
  clusters = [];
  track.tabIndex = compressed && !track.hidden ? 0 : -1;
  track.setAttribute("role", compressed ? "button" : "group");
  track.setAttribute("aria-label", compressed ? "Browse nearby prompts; use Up and Down to browse, Enter to jump, Left or Right to focus preview" : "Prompt navigation");
  if (compressed) {
    const count = Math.min(11, Math.max(3, Math.floor(height / 24)));
    for (let i = 0; i < count; i++) track.append(marker((i + .5) / count * 100, "aicm-reference"));
    // Group bookmarks by 12px bands; exact destinations remain in the outline.
    const groups = new Map<number, number[]>();
    items.forEach((p, i) => {
      if (!highlighted(p.id)) return;
      const bucket = Math.floor(percent(i) / 100 * height / 12);
      const group = groups.get(bucket) ?? []; group.push(i); groups.set(bucket, group);
    });
    for (const group of groups.values()) {
      const y = group.reduce((s, i) => s + percent(i), 0) / group.length;
      clusters.push({ y, indices: group });
      const el = marker(y, "aicm-bookmark-mark");
      track.append(el);
    }
  } else {
    items.forEach((p, i) => {
      const b = document.createElement("button"); b.type = "button"; b.className = "aicm-tick-target";
      b.style.top = `${i / items.length * 100}%`; b.style.height = `${100 / items.length}%`;
      b.setAttribute("aria-label", `Prompt ${i + 1}: ${toPreview(p.text) || "No text"}`);
      b.classList.toggle("is-bookmarked", highlighted(p.id));
      b.addEventListener("pointerenter", () => preview(i));
      b.addEventListener("focus", () => preview(i, true));
      b.addEventListener("click", e => {
        if (e.shiftKey && conversation) { void toggleHighlight(conversation, p.id, "user", makeLabel(p.text)); return; }
        jump(i);
      });
      track!.append(b);
    });
  }
  indicator = marker(0, "aicm-current-mark"); track.append(indicator);
  updateActive(active);
}
function createRoot() {
  root = document.createElement("div"); root.id = "aicm-root";
  const toggle = document.createElement("button"); toggle.id = "aicm-toggle"; toggle.type = "button";
  toggle.setAttribute("aria-label", "Prompt outline"); toggle.title = "Open or close prompt outline"; toggle.setAttribute("aria-controls", "aicm-panel"); toggle.innerHTML = LIST_ICON;
  toggle.addEventListener("click", dismiss);
  rail = document.createElement("div"); rail.id = "aicm-adaptive-rail";
  track = document.createElement("div"); track.id = "aicm-track";
  counter = document.createElement("span"); counter.id = "aicm-counter";
  const status = document.createElement("span"); status.id = "aicm-jump-status"; status.hidden = true; status.setAttribute("role", "status");
  rail.append(track, counter); root.append(toggle, rail, status); document.body.append(root); attachPanel(toggle, root);
  track.addEventListener("pointermove", e => { if (compressed && e.pointerType !== "touch") preview(indexAt(e)); });
  track.addEventListener("click", e => { if (compressed) { if (root?.classList.contains("is-panel-open")) jump(indexAt(e)); else preview(indexAt(e), true); } });
  new MutationObserver(() => {
    if (!root?.contains(toggle)) return;
    const open = toggle.getAttribute("aria-expanded") === "true";
    toggle.title = open ? "Close prompt outline" : "Open prompt outline";
    if (track) track.title = open ? "Outline open — click the rail to jump" : "Browse prompts";
    if (open) dismiss();
  }).observe(toggle, { attributes: true, attributeFilter: ["aria-expanded"] });
  track.addEventListener("focus", e => { if (compressed && e.target === track) preview(clamp(active), true); });
  track.addEventListener("keydown", e => {
    if (!compressed || e.target !== track) return;
    const i = hoverIndex < 0 ? clamp(active) : hoverIndex;
    if (root?.classList.contains("is-panel-open")) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); jump(i); } return; }
    if (["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) {
      e.preventDefault(); preview(clamp(e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : i + (e.key === "ArrowUp" ? -1 : 1)), true);
    } else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); jump(i); }
    else if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); document.querySelector<HTMLButtonElement>("#aicm-nearby:not([hidden]) button")?.focus(); }
  });
  rail.addEventListener("pointerenter", cancelHideNearby);
  rail.addEventListener("pointerleave", () => { window.clearTimeout(openTimer); hoverIndex = -1; scheduleHideNearby(); });
}
function removeRoot() { dismiss(); detachPanel(); root?.remove(); root = rail = track = indicator = counter = null; items = []; signature = ""; active = -1; clearOrder(); }
export function initBar() {
  onActiveChange(i => {
    if (document.documentElement.hasAttribute("data-aicm-seeking")) return;
    updateActive(i); markPanelActive(i);
  });
  document.addEventListener("aicm-jump-finished", () => { updateActive(getActiveIndex()); markPanelActive(getActiveIndex(), false); });
  window.addEventListener("resize", () => { if (root) renderRail(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") dismiss(); });
  document.addEventListener("pointerdown", e => { if (e.target instanceof Node && !root?.contains(e.target) && !document.getElementById("aicm-nearby")?.contains(e.target)) dismiss(); }, true);
}
export function updateBar() {
  const id = platform.getConversationId(); syncHighlights(id);
  if (id !== conversation) { removeRoot(); conversation = id; }
  if (!id) return;
  const next = getPrompts(id);
  if (!root) createRoot();
  const nextSignature = JSON.stringify([getIndexStatus(id), next.map(p => [p.id, p.text])]);
  const version = getHighlightsVersion();
  if (signature === nextSignature && version === highlightVersion) return;
  const changed = signature !== nextSignature;
  const orderChanged = next.length !== items.length || next.some((p, i) => p.id !== items[i]?.id);
  items = next; signature = nextSignature; highlightVersion = version;
  if (orderChanged) { active = -1; setOrder(items.map(p => p.id)); } else active = getActiveIndex();
  if (changed) setPanelItems(items); else refreshPanelMarkers();
  renderRail();
}
