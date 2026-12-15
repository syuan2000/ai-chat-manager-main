/**
 * Whole-message highlights (a prompt, or the reply to a prompt), stored per conversation in
 * chrome.storage.local (needs the "storage" permission in manifest.json). Highlights stay in this
 * browser; they don't sync across devices.
 *
 * A highlight is identified by the prompt's id plus a role: "user" = the prompt itself,
 * "assistant" = the reply to that prompt.
 */
import type { Role } from "../platform/types";
import { toPreview } from "./prompts";

export interface Highlight {
  promptId: string;
  role: Role;
  /** Short text shown in tooltips and the outline, captured when the highlight was created. */
  label: string;
  createdAt: number;
}

// Minimal typing so this file doesn't depend on @types/chrome being installed.
declare const chrome: {
  storage: {
    local: {
      get(key: string): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(key: string): Promise<void>;
    };
  };
};

const TAG = "[AI Chat Manager]";
const storageKey = (conversationId: string) => `highlights:${conversationId}`;

let currentConversation: string | null = null;
let highlights: Highlight[] = [];
/** Bumped on every change, so the UI can cheaply tell when markers need refreshing. */
let version = 0;
let ready: Promise<void> = Promise.resolve();

const listeners = new Set<() => void>();

export function onHighlightsChanged(callback: () => void) {
  listeners.add(callback);
}

function changed() {
  version++;
  listeners.forEach((callback) => callback());
}

export function getHighlightsVersion(): number {
  return version;
}

export function getHighlight(promptId: string, role: Role): Highlight | undefined {
  return highlights.find((h) => h.promptId === promptId && h.role === role);
}

export function makeLabel(raw: string): string {
  return toPreview(raw) || "(no text)";
}

function isHighlight(value: unknown): value is Highlight {
  const v = value as Partial<Highlight> | null;
  return (
    !!v &&
    typeof v.promptId === "string" &&
    (v.role === "user" || v.role === "assistant") &&
    typeof v.label === "string"
  );
}

async function load(conversationId: string) {
  try {
    const key = storageKey(conversationId);
    const result = await chrome.storage.local.get(key);
    if (currentConversation !== conversationId) return; // navigated away meanwhile

    const raw = result[key];
    highlights = Array.isArray(raw)
      ? raw
          .filter(isHighlight)
          .map((h) => ({ ...h, createdAt: typeof h.createdAt === "number" ? h.createdAt : 0 }))
      : [];
    changed();
  } catch (error) {
    console.warn(`${TAG} Couldn't load highlights. Is the "storage" permission in manifest.json?`, error);
  }
}

/** Loads this conversation's highlights when the open conversation changes. Safe to call often. */
export function syncHighlights(conversationId: string | null) {
  if (conversationId === currentConversation) return;

  currentConversation = conversationId;
  highlights = [];
  changed();

  ready = conversationId ? load(conversationId) : Promise.resolve();
}

export async function toggleHighlight(
  conversationId: string,
  promptId: string,
  role: Role,
  label: string,
) {
  await ready;
  if (conversationId !== currentConversation) return;

  highlights = getHighlight(promptId, role)
    ? highlights.filter((h) => !(h.promptId === promptId && h.role === role))
    : [...highlights, { promptId, role, label, createdAt: Date.now() }];
  changed();

  try {
    const key = storageKey(conversationId);
    if (highlights.length > 0) await chrome.storage.local.set({ [key]: highlights });
    else await chrome.storage.local.remove(key);
  } catch (error) {
    console.warn(`${TAG} Couldn't save highlights. Is the "storage" permission in manifest.json?`, error);
  }
}
