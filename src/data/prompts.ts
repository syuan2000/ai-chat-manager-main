/**
 * The list of prompts shown in the bar: the full list from the platform's own data when it is
 * available, merged with whatever prompts the page has rendered. Pages only render the messages
 * near the viewport, so the rendered prompts alone are an incomplete list.
 */
import { platform } from "../platform";
import type { PromptItem } from "../platform/types";

const TAG = "[AI Chat Manager]";
const REFETCH_COOLDOWN_MS = 3000;
const FAILURE_BACKOFF_MS = 30000;

interface CacheEntry {
  prompts: PromptItem[];
  ids: Set<string>;
}

// Only the open conversation is cached.
let currentConversation: string | null = null;
let entry: CacheEntry | null = null;
/** Rendered prompt ids that a fresh fetch didn't contain; not worth refetching for again. */
let ignoredIds = new Set<string>();
let loading = false;
let nextAttemptAt = 0;
let warnedFor: string | null = null;

const listeners = new Set<() => void>();

/** Called whenever a freshly fetched prompt list is available. */
export function onPromptsChanged(callback: () => void) {
  listeners.add(callback);
}

/** Single-line preview of a message's text. */
export function toPreview(raw: string, max = 120): string {
  // Slice first so very long messages aren't fully processed.
  return raw.slice(0, 600).replace(/\s+/g, " ").trim().substring(0, max);
}

async function load(conversationId: string, renderedIds: string[]) {
  if (!platform.fetchPrompts || loading || Date.now() < nextAttemptAt) return;
  loading = true;

  try {
    const prompts = await platform.fetchPrompts(conversationId);
    if (currentConversation !== conversationId) return; // navigated away meanwhile

    const ids = new Set(prompts.map((prompt) => prompt.id));
    entry = { prompts, ids };
    ignoredIds = new Set(renderedIds.filter((id) => !ids.has(id)));
    nextAttemptAt = Date.now() + REFETCH_COOLDOWN_MS;
    listeners.forEach((callback) => callback());
  } catch (error) {
    nextAttemptAt = Date.now() + FAILURE_BACKOFF_MS;
    if (warnedFor !== conversationId) {
      warnedFor = conversationId;
      console.warn(`${TAG} Couldn't load the full prompt list; showing rendered prompts only.`, error);
    }
  } finally {
    loading = false;
  }
}

/** Refetches when the page shows prompts we don't know yet (e.g. one you just sent). */
function syncConversation(conversationId: string, renderedIds: string[]) {
  if (conversationId !== currentConversation) {
    currentConversation = conversationId;
    entry = null;
    ignoredIds = new Set();
    nextAttemptAt = 0;
  }

  const cached = entry;
  const hasUnknown =
    !cached || renderedIds.some((id) => !cached.ids.has(id) && !ignoredIds.has(id));

  if (hasUnknown) void load(conversationId, renderedIds);
}

/**
 * Full list when available, plus any rendered prompts the fetched list doesn't contain.
 * Without a fetched list (unsupported by the platform, or a failed request) it is just the rendered prompts.
 */
export function getPrompts(conversationId: string): PromptItem[] {
  const rendered = platform.getUnits().filter((unit) => unit.role === "user");
  syncConversation(conversationId, rendered.map((unit) => unit.promptId));

  const cached = conversationId === currentConversation ? entry : null;
  const items: PromptItem[] = cached ? [...cached.prompts] : [];
  const known = new Set(items.map((item) => item.id));

  for (const unit of rendered) {
    if (known.has(unit.promptId)) continue;
    known.add(unit.promptId);
    items.push({ id: unit.promptId, text: unit.el.textContent ?? "" });
  }

  return items;
}
