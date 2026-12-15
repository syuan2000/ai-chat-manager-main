import { chatgpt } from "./chatgpt";
import type { PlatformAdapter } from "./types";

/** Add new sites here (see PlatformAdapter in ./types.ts). */
const ADAPTERS: PlatformAdapter[] = [chatgpt];

/** Used on pages no adapter claims, so the rest of the code never needs null checks. */
const none: PlatformAdapter = {
  id: "none",
  matches: () => false,
  getConversationId: () => null,
  getUnits: () => [],
  unitFromTarget: () => null,
  findMessage: () => null,
};

export const platform: PlatformAdapter =
  ADAPTERS.find((adapter) => adapter.matches(new URL(location.href))) ?? none;

export const isSupported = platform !== none;
