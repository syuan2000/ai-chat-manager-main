import { platform } from "../platform";
import type { PromptItem } from "../platform/types";

const MAX_CACHED = 10;
const COOLDOWN = 3000;
const BACKOFF = 30000;
const STALE = 60000;
const MAX_ATTEMPTS = 3;

export type IndexStatus = "loading" | "ready" | "refreshing" | "partial";

interface Pending {
  kind: "unknown" | "edited";
  text: string;
  previousServerText?: string;
  previousDomText?: string;
  attempts: number;
  visible: boolean;
}

interface Entry {
  full: PromptItem[] | null;
  // DOM observations are hints to revalidate, NEVER sources for the verified index.
  observed: Map<string, string>;
  pending: Map<string, Pending>;
  loading: boolean;
  failed: boolean;
  failures: number;
  needsFetch: boolean;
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
  const e: Entry = cache.get(id) ?? {
    full: null, observed: new Map(), pending: new Map(), loading: false,
    failed: false, failures: 0, needsFetch: true, nextAttempt: 0, fetchedAt: 0,
  };
  cache.delete(id); cache.set(id, e);
  while (cache.size > MAX_CACHED) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
  return e;
}

function clearRetry() {
  window.clearTimeout(retry); retry = undefined;
}
function isCurrent(id: string, e: Entry) {
  return current === id && platform.getConversationId() === id && cache.get(id) === e;
}
function scheduleRetry(id: string, e: Entry) {
  if (retry !== undefined || !isCurrent(id, e)) return;
  retry = window.setTimeout(() => {
    retry = undefined;
    if (isCurrent(id, e)) notify();
  }, Math.max(50, e.nextAttempt - Date.now()));
}
function relevant(p: Pending) { return p.kind === "edited" || p.visible; }
function hasPending(e: Entry) {
  for (const p of e.pending.values()) if (relevant(p) && p.attempts < MAX_ATTEMPTS) return true;
  return false;
}

async function load(id: string, e: Entry, force = false) {
  if (!platform.fetchPrompts || e.loading || !isCurrent(id, e)) return;
  if (!force && Date.now() < e.nextAttempt) { scheduleRetry(id, e); return; }
  clearRetry();
  e.loading = true;
  e.needsFetch = false;
  const requested = [...e.pending.entries()].filter(([, p]) => relevant(p) && p.attempts < MAX_ATTEMPTS);
  let succeeded = false;
  notify();
  try {
    const full = await platform.fetchPrompts(id);
    // Store responses only in the cache entry for their own conversation.
    if (cache.get(id) !== e) return;
    e.full = full.map(p => ({ id: p.id, text: toPreview(p.text, 600) }));
    const verified = new Map(e.full.map(p => [p.id, p.text]));
    for (const [key, p] of e.pending) {
      const serverText = verified.get(key);
      const resolved = p.kind === "unknown"
        ? verified.has(key)
        : !verified.has(key) || serverText === p.text || serverText !== p.previousServerText;
      if (resolved) e.pending.delete(key);
    }
    e.failed = false;
    e.failures = 0;
    succeeded = true;
    e.fetchedAt = Date.now();
    e.nextAttempt = Date.now() + COOLDOWN;
  } catch (err) {
    e.failed = true;
    e.failures++;
    // Retry real request failures even when there are no DOM candidates.
    e.needsFetch = e.failures < MAX_ATTEMPTS;
    e.nextAttempt = Date.now() + BACKOFF;
    console.warn("[AI Chat Manager] Could not refresh prompt index", err);
  } finally {
    // Count only candidates that existed when this request started, and remain unresolved.
    for (const [key, p] of requested) {
      if (succeeded && e.pending.get(key) === p) p.attempts++;
    }
    e.loading = false;
    if (isCurrent(id, e)) {
      if (e.failures < MAX_ATTEMPTS && (hasPending(e) || e.needsFetch)) scheduleRetry(id, e);
      console.debug("[AICM index]", {
        conversationId: id, verifiedCount: e.full?.length ?? 0,
        pending: [...e.pending.values()].filter(p => relevant(p) && p.attempts < MAX_ATTEMPTS).length,
        exhausted: [...e.pending.values()].filter(p => relevant(p) && p.attempts >= MAX_ATTEMPTS).length,
        failed: e.failed, failures: e.failures, status: getIndexStatus(id),
      });
      if (e.pending.size) {
        const verifiedIds = new Set(e.full?.map(p => p.id));
        console.table([...e.pending.entries()].map(([key, p]) => ({
          id: key, kind: p.kind, attempts: p.attempts,
          visible: p.visible, existsInBackend: verifiedIds.has(key),
        })));
      }
      notify();
    }
  }
}

export function getIndexStatus(id: string): IndexStatus {
  if (!platform.fetchPrompts) return "partial";
  const e = cache.get(id);
  if (!e) return "loading";
  if (e.failed && e.failures >= MAX_ATTEMPTS) return "partial";
  if (e.full === null) return "loading";
  if (e.loading || e.needsFetch || hasPending(e)) return "refreshing";
  // An unrecognized DOM ID is NOT proof the verified list is outdated.
  // Only a confirmed change to a known prompt or an actual request failure can warn.
  return e.failed || [...e.pending.values()].some(p => p.kind === "edited") ? "partial" : "ready";
}

/** Explicit recovery, without deleting highlights or the last verified snapshot. */
export function refreshPrompts(): void {
  const id = platform.getConversationId();
  if (!id || id !== current || !platform.fetchPrompts) return;
  const e = entryFor(id);
  if (e.loading) return; // UI disables the button while a request is in flight.
  // Keep exhausted unknown IDs: a manual fetch can still verify them, but
  // it must not start another automatic retry cycle for the same DOM hints.
  e.failed = false;
  e.failures = 0;
  e.needsFetch = true;
  e.nextAttempt = 0;
  void load(id, e, true);
}

export function isIndexFetching(id: string): boolean {
  return cache.get(id)?.loading ?? false;
}

export function getPrompts(id: string): PromptItem[] {
  const switched = current !== id;
  if (switched) { current = id; clearRetry(); }
  const e = entryFor(id);
  if (switched) {
    // Keep each conversation's retry history but discard old mounted/text observations.
    for (const p of e.pending.values()) p.visible = false;
    e.observed.clear();
    e.failures = 0;
    if (e.full === null || e.failed || Date.now() - e.fetchedAt > STALE) e.needsFetch = true;
  }
  const visible = platform.getUnits().filter(u => u.role === "user");
  if (!platform.fetchPrompts) {
    const unique = new Map(visible.map(u => [u.promptId, { id: u.promptId, text: toPreview(u.el.textContent ?? "", 600) }]));
    return [...unique.values()];
  }

  // Don't classify DOM-only IDs until a backend snapshot exists.
  if (e.full === null) {
    if (e.failures < MAX_ATTEMPTS && e.needsFetch) void load(id, e);
    return [];
  }

  const known = new Map(e.full.map(p => [p.id, p.text]));
  const visibleIds = new Set(visible.map(u => u.promptId));
  // Remember the retry budget even when a virtualized prompt temporarily unmounts.
  // Off-screen unknown hints do not cause repeated requests or stale UI warnings.
  for (const [key, p] of e.pending) p.visible = visibleIds.has(key);
  for (const u of visible) {
    const key = u.promptId;
    const text = toPreview(u.el.textContent ?? "", 600);
    if (!known.has(key)) {
      if (!e.pending.has(key)) e.pending.set(key, { kind: "unknown", text, attempts: 0, visible: true });
      continue;
    }
    const previous = e.observed.get(key);
    const existing = e.pending.get(key);
    if (existing?.kind === "edited" &&
        (text === known.get(key) || text === existing.previousDomText)) {
      // An edit was cancelled or the original DOM was restored.
      e.pending.delete(key);
    } else if (previous && text && previous !== text && text !== known.get(key) &&
        (existing?.kind !== "edited" || existing.text !== text)) {
      e.pending.set(key, {
        kind: "edited", text, previousServerText: known.get(key),
        previousDomText: existing?.kind === "edited" ? existing.previousDomText : previous,
        attempts: 0, visible: true,
      });
    }
    if (text) e.observed.set(key, text);
  }
  // Keep bookkeeping bounded to the active verified branch.
  for (const key of e.observed.keys()) if (!known.has(key)) e.observed.delete(key);
  if (e.failures < MAX_ATTEMPTS && (e.needsFetch || hasPending(e))) void load(id, e);

  // Never append unverified DOM entries, including during initial loading or fetch failure.
  return [...e.full];
}
