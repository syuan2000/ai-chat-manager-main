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

  return extractPrompts(await res.json());
}

export const chatgpt: PlatformAdapter = {
  id: "chatgpt",

  matches: (url) => url.hostname === "chatgpt.com",

  // Matches /c/<id> and /g/g-p-.../c/<id> (project chats).
  getConversationId: () => location.pathname.match(/\/c\/([^/?#]+)/)?.[1] ?? null,

  getUnits() {
    const units: RenderedUnit[] = [];
    const seen = new Set<string>();

    document.querySelectorAll<HTMLElement>(`[${UNIT_KEY}]`).forEach((el) => {
      const key = el.getAttribute(UNIT_KEY) ?? "";
      if (!key || seen.has(key)) return;

      const unit = parseUnit(el);
      if (!unit) return;

      seen.add(key);
      units.push(unit);
    });

    return units;
  },

  unitFromTarget(target) {
    if (!(target instanceof Element)) return null;
    const el = target.closest<HTMLElement>(`[${UNIT_KEY}]`);
    return el ? parseUnit(el) : null;
  },

  findMessage(promptId, role) {
    // An answer can be split into several units; the last one is the final answer.
    const matches = document.querySelectorAll<HTMLElement>(
      `[${UNIT_KEY}^="${CSS.escape(promptId)}:"][${UNIT_KEY}$=":${role}"]`,
    );
    return matches.length > 0 ? matches[matches.length - 1] : null;
  },

  fetchPrompts,
};
