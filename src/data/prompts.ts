import { platform } from "../platform";
import type { PromptItem } from "../platform/types";

const MAX_CACHED = 10;
const COOLDOWN = 3000;
const BACKOFF = 30000;
const STALE = 60000;
export type IndexStatus = "loading" | "ready" | "refreshing" | "partial";
interface Entry {
  full: PromptItem[] | null;
  rendered: Map<string, PromptItem>;
  ignored: Set<string>;
  loading: boolean;
  failed: boolean;
  nextAttempt: number;
  fetchedAt: number;
}
const cache = new Map<string, Entry>();
const listeners = new Set<() => void>();
let current: string | null = null;
let retry: number | undefined;
export function onPromptsChanged(cb: () => void) { listeners.add(cb); }
function notify() { listeners.forEach(cb => cb()); }
export function toPreview(raw: string, max = 120): string {
  return raw.slice(0, 600).replace(/\s+/g, " ").trim().substring(0, max);
}
function entryFor(id: string): Entry {
  const e = cache.get(id) ?? { full: null, rendered: new Map(), ignored: new Set(), loading: false, failed: false, nextAttempt: 0, fetchedAt: 0 };
  cache.delete(id); cache.set(id, e);
  while (cache.size > MAX_CACHED) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  return e;
}
function scheduleRetry(id: string, e: Entry) {
  if (retry !== undefined || current !== id) return;
  retry = window.setTimeout(() => { retry = undefined; if (current === id && cache.get(id) === e) notify(); }, Math.max(50, e.nextAttempt - Date.now()));
}
async function load(id: string, e: Entry) {
  if (!platform.fetchPrompts || e.loading) return;
  if (Date.now() < e.nextAttempt) { scheduleRetry(id, e); return; }
  e.loading = true;
  const requestedIds = [...e.rendered.keys()];
  try {
    const full = await platform.fetchPrompts(id);
    if (cache.get(id) !== e) return;
    e.full = full.map(p => ({ id: p.id, text: toPreview(p.text, 600) }));
    const ids = new Set(full.map(p => p.id));
    e.ignored = new Set(requestedIds.filter(k => !ids.has(k)));
    // Drop previously seen items that are absent from the authoritative branch.
    for (const k of requestedIds) e.rendered.delete(k);
    e.failed = false; e.fetchedAt = Date.now(); e.nextAttempt = Date.now() + COOLDOWN;
  } catch (err) {
    e.failed = true; e.nextAttempt = Date.now() + BACKOFF;
    console.warn("[AI Chat Manager] Prompt index unavailable", err);
  } finally {
    e.loading = false;
    if (current === id && cache.get(id) === e) notify();
  }
}
export function getIndexStatus(id: string): IndexStatus {
  const e = cache.get(id);
  if (!platform.fetchPrompts) return "partial";
  if (!e || !e.full) return e?.failed ? "partial" : "loading";
  return e.loading ? "refreshing" : e.failed ? "partial" : "ready";
}
export function getPrompts(id: string): PromptItem[] {
  const switched = current !== id;
  if (switched) { current = id; window.clearTimeout(retry); retry = undefined; }
  const e = entryFor(id);
  const visible = platform.getUnits().filter(u => u.role === "user");
  const known = new Set(e.full?.map(p => p.id) ?? []);
  for (const u of visible) {
    if (!known.has(u.promptId)) e.rendered.set(u.promptId, { id: u.promptId, text: toPreview(u.el.textContent ?? "", 600) });
  }
  const unknown = [...e.rendered.keys()].some(k => !known.has(k) && !e.ignored.has(k));
  if (!e.full || unknown || (switched && Date.now() - e.fetchedAt > STALE)) void load(id, e);
  const result = [...(e.full ?? [])];
  for (const [key, item] of e.rendered) if (!known.has(key) && (!e.full || !e.ignored.has(key))) result.push(item);
  // Retain visible fallback prompts even if the server snapshot did not contain them.
  for (const u of visible) if (!result.some(p => p.id === u.promptId)) result.push({ id: u.promptId, text: toPreview(u.el.textContent ?? "", 600) });
  return result;
}
