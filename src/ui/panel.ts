/**
 * The on-demand outline: a list of every prompt (numbered, with its text), opened from the toggle
 * above the bar. It shows the active prompt, highlight markers, and can filter to highlights only.
 * Closes on Esc or a click outside; clicking an item jumps there and keeps the panel open.
 */
import { platform } from "../platform";
import type { PromptItem } from "../platform/types";
import { getHighlight } from "../data/highlights";
import { toPreview, getIndexStatus, isIndexFetching, onPromptsChanged, refreshPrompts } from "../data/prompts";
import { getActiveIndex } from "../nav/active";
import { jumpToMessage } from "../nav/jump";

const PANEL_ID = "aicm-panel";
const ITEM_PREVIEW_CHARS = 160;
const SCROLL_MARGIN = 8;

let items: PromptItem[] = [];
/** The list DOM is only (re)built while the panel is open; this marks it as out of date. */
let dirty = true;
let open = false;
let filterOn = false;

let toggleBtn: HTMLElement | null = null;
let rootEl: HTMLElement | null = null;
let panel: HTMLElement | null = null;
let list: HTMLElement | null = null;
let empty: HTMLElement | null = null;
let countEl: HTMLElement | null = null;
let filterBtn: HTMLButtonElement | null = null;
let refreshBtn: HTMLButtonElement | null = null;
let statusEl: HTMLElement | null = null;

function updateIndexStatus() {
  if (!refreshBtn || !statusEl) return;
  const id = platform.getConversationId();
  const supported = !!platform.fetchPrompts && !!id;
  const status = id ? getIndexStatus(id) : "partial";
  const fetching = !!id && isIndexFetching(id);
  refreshBtn.hidden = !supported;
  refreshBtn.disabled = !supported || fetching;
  refreshBtn.classList.toggle("is-refreshing", fetching);
  // Keep the quiet outline-only icon as a recovery path even if a DOM change was missed.
  refreshBtn.title = fetching ? "Updating prompts…" :
    status === "partial" ? "Retry prompt sync" : "Check for prompt updates";
  refreshBtn.setAttribute("aria-label", refreshBtn.title);
  const message = !supported ? "" : status === "loading" ? "Indexing…" :
    status === "refreshing" ? "Updating…" :
    status === "partial" ? "Couldn't update prompts. Retry." : "";
  if (statusEl.textContent !== message) statusEl.textContent = message;
  statusEl.hidden = !message;
  statusEl.classList.toggle("is-stale", status === "partial");
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function ensurePanel(): HTMLElement {
  if (panel) return panel;

  panel = document.createElement("div");
  panel.id = PANEL_ID;
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Prompt outline");

  const header = document.createElement("div");
  header.className = "aicm-panel-header";

  const title = document.createElement("span");
  title.className = "aicm-panel-title";
  title.textContent = "Prompt outline";

  countEl = document.createElement("span");
  countEl.className = "aicm-panel-count";

  filterBtn = document.createElement("button");
  filterBtn.type = "button";
  filterBtn.className = "aicm-panel-filter";
  filterBtn.textContent = "★ Highlights";
  filterBtn.setAttribute("aria-pressed", "false");
  filterBtn.addEventListener("click", () => {
    filterOn = !filterOn;
    filterBtn?.setAttribute("aria-pressed", String(filterOn));
    panel?.toggleAttribute("data-filter", filterOn);
    updateEmpty();
  });

  refreshBtn = document.createElement("button");
  refreshBtn.type = "button";
  refreshBtn.className = "aicm-panel-refresh";
  refreshBtn.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 8a7 7 0 0 1 12-2l2 6M4 12l2 6a7 7 0 0 0 12-2"/></svg>';
  refreshBtn.addEventListener("click", () => { refreshPrompts(); updateIndexStatus(); });
  header.append(title, countEl, filterBtn, refreshBtn);

  statusEl = document.createElement("div");
  statusEl.className = "aicm-panel-index-status";
  statusEl.setAttribute("role", "status");
  statusEl.hidden = true;

  list = document.createElement("div");
  list.className = "aicm-list";

  empty = document.createElement("div");
  empty.className = "aicm-empty";
  empty.textContent = "No highlights yet. Hover a message and click the star.";
  empty.hidden = true;

  panel.append(header, statusEl, list, empty);
  document.body.appendChild(panel);
  return panel;
}

function createItem(item: PromptItem, index: number): HTMLElement {
  const el = document.createElement("div");
  el.className = "aicm-item";

  const main = document.createElement("button");
  main.type = "button";
  main.className = "aicm-item-main";

  const num = document.createElement("span");
  num.className = "aicm-item-index";
  num.textContent = String(index + 1);

  const text = document.createElement("span");
  text.className = "aicm-item-text";
  text.textContent =
    toPreview(item.text || platform.findMessage(item.id, "user")?.textContent || "", ITEM_PREVIEW_CHARS) ||
    "(no text)";

  main.append(num, text);
  main.addEventListener("click", () => void jumpToMessage(item.id, "user"));

  const chip = document.createElement("button");
  chip.type = "button";
  chip.className = "aicm-item-chip";
  chip.hidden = true;
  chip.addEventListener("click", () => void jumpToMessage(item.id, "assistant"));

  el.append(main, chip);
  return el;
}

function updateEmpty() {
  if (!list || !empty) return;
  empty.hidden = !(filterOn && !list.querySelector(".hl-any"));
}

function position() {
  if (!panel || !rootEl) return;
  const rect = rootEl.getBoundingClientRect();
  panel.style.right = `${document.documentElement.clientWidth - rect.left + 12}px`;
}

function renderList() {
  if (!list) return;
  list.replaceChildren(...items.map(createItem));
  dirty = false;
  if (countEl) countEl.textContent = String(items.length);
  refreshPanelMarkers();
}

function setOpen(next: boolean) {
  open = next;
  const el = ensurePanel();
  el.hidden = !next;
  toggleBtn?.setAttribute("aria-expanded", String(next));
  rootEl?.classList.toggle("is-panel-open", next);
  if (!next) return;

  position();
  updateIndexStatus();
  if (dirty) renderList();
  markPanelActive(getActiveIndex(), false);
}

/** Called each time the bar is (re)created. */
export function attachPanel(toggle: HTMLElement, root: HTMLElement) {
  toggleBtn = toggle;
  rootEl = root;
  toggle.setAttribute("aria-expanded", String(open));
  toggle.addEventListener("click", () => setOpen(!open));
}

/** Called when the bar goes away (e.g. you left the conversation). */
export function detachPanel() {
  setOpen(false);
  toggleBtn = null;
  rootEl = null;
}

export function setPanelItems(newItems: PromptItem[]) {
  items = newItems;
  dirty = true;
  if (open) { renderList(); updateIndexStatus(); markPanelActive(getActiveIndex(), false); }
}

/** Updates highlight markers on the existing items (cheaper than a full rebuild). */
export function refreshPanelMarkers() {
  if (!list || dirty) return;

  items.forEach((item, i) => {
    const el = list?.children[i] as HTMLElement | undefined;
    if (!el) return;

    const prompt = getHighlight(item.id, "user");
    const reply = getHighlight(item.id, "assistant");
    el.classList.toggle("hl-user", !!prompt);
    el.classList.toggle("hl-any", !!(prompt || reply));

    const chip = el.querySelector<HTMLElement>(".aicm-item-chip");
    if (chip) {
      chip.hidden = !reply;
      chip.textContent = reply ? `Reply: ${reply.label}` : "";
    }
  });

  updateEmpty();
}

export function markPanelActive(index: number, animate = true) {
  if (!open || !list) return;

  list.querySelector(".is-active")?.classList.remove("is-active");
  const el = list.children[index] as HTMLElement | undefined;
  if (!el) return;
  el.classList.add("is-active");

  // Keep the active item in view by scrolling the list itself, not the page.
  const behavior: ScrollBehavior = animate && !reducedMotion() ? "smooth" : "auto";
  const top = el.offsetTop - SCROLL_MARGIN;
  const bottom = el.offsetTop + el.offsetHeight + SCROLL_MARGIN;
  if (top < list.scrollTop) list.scrollTo({ top, behavior });
  else if (bottom > list.scrollTop + list.clientHeight) {
    list.scrollTo({ top: bottom - list.clientHeight, behavior });
  }
}

export function initPanel() {
  onPromptsChanged(() => { if (open) updateIndexStatus(); });
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!open || !(e.target instanceof Node)) return;
      if (panel?.contains(e.target) || rootEl?.contains(e.target)) return;
      setOpen(false);
    },
    true,
  );

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !open) return;
    setOpen(false);
    toggleBtn?.focus();
  });

  window.addEventListener("resize", () => open && position());
}

