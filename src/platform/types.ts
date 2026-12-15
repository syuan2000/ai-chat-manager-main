export type Role = "user" | "assistant";

/** A message (a prompt or the reply to a prompt) that the page currently has rendered. */
export interface RenderedUnit {
  el: HTMLElement;
  /** Id of the prompt this unit belongs to. A reply shares the id of the prompt it answers. */
  promptId: string;
  role: Role;
}

export interface PromptItem {
  id: string;
  /** Plain text of the prompt; may be empty (e.g. attachment-only prompts). */
  text: string;
}

/**
 * Everything that is specific to one AI chat site. To support another site, implement this
 * interface in src/platform/<site>.ts, add it to ADAPTERS in src/platform/index.ts, and add the
 * site to "matches" in manifest.json. Nothing else needs to change.
 */
export interface PlatformAdapter {
  id: string;
  matches(url: URL): boolean;
  /** Id of the open conversation, or null when the page isn't a conversation. */
  getConversationId(): string | null;
  /** Messages currently rendered, in document order. */
  getUnits(): RenderedUnit[];
  /** The message under an event target (used by the hover star), if any. */
  unitFromTarget(target: EventTarget | null): RenderedUnit | null;
  /** The rendered element of a prompt, or of its (final) reply. */
  findMessage(promptId: string, role: Role): HTMLElement | null;
  /**
   * The conversation's full list of user prompts, from the site's own data. Optional: sites
   * render only the messages near the viewport, so without this the bar only knows rendered prompts.
   */
  fetchPrompts?(conversationId: string): Promise<PromptItem[]>;
}
