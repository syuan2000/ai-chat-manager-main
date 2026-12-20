/**
 * ChatGPT (chatgpt.com): every ChatGPT-specific assumption lives in this file.
 *
 * Rules of thumb for picking DOM hooks:
 *  - prefer data-* / aria-* attributes over class names (classes are obfuscated and rotate)
 *  - select the element you care about directly, not through a chain of parents
 *
 * Messages carry data-chatgpt-search-unit-key="<promptId>:<n>:user|assistant". <promptId> is the id
 * of the user's message, and the assistant reply to that prompt shares it.
 */
import type { PlatformAdapter, PromptItem, RenderedUnit, Role } from "./types";

const UNIT_KEY = "data-chatgpt-search-unit-key";
const MAX_SCOPES = 20;

// Ownership comes from the backend, not the URL at the moment a DOM node appears.
// Keep inactive branches as well: switching branches must not look like switching chats.
interface ConversationScope {
  owned: Set<string>;
  active: Set<string>;
}
const scopes = new Map<string, ConversationScope>();

function conversationId(): string | null {
  const rawId = location.pathname.match(/\/c\/([^/?#]+)/)?.[1];

  if (!rawId) return null;

  try {
    const id = decodeURIComponent(rawId);

    // Temporary conversations aren't valid backend fetch targets.
    if (id.startsWith("local-chatgpt:")) {
      return null;
    }

    return id;
  } catch {
    return null;
  }
}

function rememberScope(id: string, data: any, prompts: PromptItem[]) {
  const active = new Set(prompts.map(p => p.id));
  const owned = new Set(active);
  for (const node of Object.values(data?.mapping ?? {}) as any[]) {
    if (isVisibleUserMessage(node?.message) && node.message.id) {
      owned.add(String(node.message.id));
    }
  }
  scopes.delete(id);
  scopes.set(id, { owned, active });
  while (scopes.size > MAX_SCOPES) {
    const oldest = scopes.keys().next().value;
    if (oldest === undefined) break;
    scopes.delete(oldest);
  }
}

function currentScope() {
  const id = conversationId();
  const scope = id ? scopes.get(id) : undefined;
  if (!id || !scope) return null;
  // Keep recently visited scopes even when no fetch was needed.
  scopes.delete(id);
  scopes.set(id, scope);
  return { id, scope };
}

function belongsHere(unit: RenderedUnit, context: NonNullable<ReturnType<typeof currentScope>>) {
  const { id, scope } = context;
  if (!unit.el.isConnected || unit.el.closest("[hidden], [inert]")) return false;
  // A prompt may exist in more than one conversation (e.g. a copied branch).
  if (scope.owned.has(unit.promptId)) return true;
  for (const [otherId, other] of scopes) {
    if (otherId !== id && other.owned.has(unit.promptId)) return false;
  }
  // Not yet verified anywhere: allow change detection to investigate it.
  return true;
}

function parseUnit(el: HTMLElement): RenderedUnit | null {
  const key = el.getAttribute(UNIT_KEY) ?? "";
  const role: Role | null = key.endsWith(":user")
    ? "user"
    : key.endsWith(":assistant")
      ? "assistant"
      : null;
  const promptId = key.split(":")[0];
  return role && promptId ? { el, promptId, role } : null;
}

/* ---- the conversation's prompt list, from ChatGPT's own backend (undocumented; may change) ---- */

let token = "";

async function getToken(forceRefresh = false): Promise<string> {
  if (token && !forceRefresh) return token;

  const res = await fetch("/api/auth/session", { credentials: "include" });
  if (!res.ok) throw new Error(`Session request failed (HTTP ${res.status})`);

  const data = await res.json();
  if (!data?.accessToken) throw new Error("No access token in session response");

  token = data.accessToken;
  return token;
}

function isVisibleUserMessage(message: any): boolean {
  if (message?.author?.role !== "user") return false;
  const metadata = message.metadata ?? {};
  if (metadata.is_visually_hidden_from_conversation || metadata.is_user_system_message) return false;
  return message.content?.content_type !== "user_editable_context";
}

function messageText(message: any): string {
  const parts = message?.content?.parts;
  if (!Array.isArray(parts)) return "";
  return parts.filter((part: unknown): part is string => typeof part === "string").join(" ");
}

/** Follows the branch currently shown (current_node up to the root), so edited-away prompts are skipped. */
function extractPrompts(data: any): PromptItem[] {
  const mapping: Record<string, any> = data?.mapping ?? {};
  const messages: any[] = [];
  const visited = new Set<string>();

  let nodeId: string | undefined = data?.current_node;
  while (nodeId && mapping[nodeId] && !visited.has(nodeId)) {
    visited.add(nodeId);
    const node = mapping[nodeId];
    if (node.message) messages.push(node.message);
    nodeId = node.parent ?? undefined;
  }

  return messages
    .reverse()
    .filter(isVisibleUserMessage)
    .map((message) => ({ id: String(message.id), text: messageText(message) }));
}

async function fetchPrompts(conversationId: string): Promise<PromptItem[]> {
  const send = (accessToken: string) =>
    fetch(`/backend-api/conversation/${encodeURIComponent(conversationId)}`, {
      credentials: "include",
      headers: { Authorization: `Bearer ${accessToken}` },
    });

  let res = await send(await getToken());
  if (res.status === 401) {
    // Cached token expired: fetch a fresh one and retry once.
    res = await send(await getToken(true));
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);

  const data = await res.json();
  const prompts = extractPrompts(data);
  rememberScope(conversationId, data, prompts);
  return prompts;
}

export const chatgpt: PlatformAdapter = {
  id: "chatgpt",

  matches: (url) => url.hostname === "chatgpt.com",

  // Matches /c/<id> and /g/g-p-.../c/<id> (project chats).
  getConversationId: conversationId,

  getUnits() {
    const context = currentScope();
    // Initial request establishes ownership before any stale DOM is read.
    if (!context) return [];
    const units: RenderedUnit[] = [];
    const seen = new Set<string>();

    document.querySelectorAll<HTMLElement>(`[${UNIT_KEY}]`).forEach((el) => {
      const key = el.getAttribute(UNIT_KEY) ?? "";
      if (!key || seen.has(key)) return;

      const unit = parseUnit(el);
      if (!unit || !belongsHere(unit, context)) return;

      seen.add(key);
      units.push(unit);
    });

    return units;
  },

  unitFromTarget(target) {
    const context = currentScope();
    if (!context) return null;
    if (!(target instanceof Element)) return null;
    const el = target.closest<HTMLElement>(`[${UNIT_KEY}]`);
    const unit = el ? parseUnit(el) : null;
    // Don't attach a highlight to an unverified or inactive prompt.
    return unit && context.scope.active.has(unit.promptId) && belongsHere(unit, context) ? unit : null;
  },

  findMessage(promptId, role) {
    const context = currentScope();
    if (!context || !context.scope.active.has(promptId)) return null;
    // An answer can be split into several units; the last one is the final answer.
    const matches = document.querySelectorAll<HTMLElement>(
      `[${UNIT_KEY}^="${CSS.escape(promptId)}:"][${UNIT_KEY}$=":${role}"]`,
    );
    for (let i = matches.length - 1; i >= 0; i--) {
      const unit = parseUnit(matches[i]);
      if (unit && belongsHere(unit, context)) return unit.el;
    }
    return null;
  },

  fetchPrompts,
};
