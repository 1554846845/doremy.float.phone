import type { HeartbeatEvent } from "./core";
export const HEARTBEAT_EVENT = "heartbeat-wake-event";
/** Sources must name the recipient, or explicitly declare user-shared content. No private broadcast. */
export function notifyHeartbeatEvent(input: Omit<HeartbeatEvent, "at">): void {
  if (typeof window === "undefined" || (!input.characterId && !input.shared)) return;
  window.dispatchEvent(new CustomEvent(HEARTBEAT_EVENT, { detail: { ...input, reason: input.reason.slice(0, 500), at: Date.now() } }));
}
