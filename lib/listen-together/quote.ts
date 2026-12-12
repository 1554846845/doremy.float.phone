import type { ListenScope } from "./core";
import type { MusicTrack } from "../music-storage";
import { assertAccount } from "./storage";
import { loadChatSessions, resolveSessionCharacterId } from "../chat-storage";
export const LISTEN_QUOTE_EVENT = "listen-together-quote";
export function quoteListenLyric(scope: ListenScope, track: MusicTrack, text: string, seconds: number): void {
  try {
    assertAccount(scope.accountId);
    const session = loadChatSessions().filter(s => !s.isGroup && !s.isBlacklisted && resolveSessionCharacterId(s) === scope.characterId).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0];
    if (!session) return;
    const quote = `「${text}」——♪《${track.title}》 ${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
    window.dispatchEvent(new CustomEvent("open-mini-chat", { detail: { listenSessionId: session.id } }));
    // Also retained for the input that mounts after opening the chat window.
    pending = { accountId: scope.accountId, sessionId: session.id, text: quote, at: Date.now() };
    window.dispatchEvent(new CustomEvent(LISTEN_QUOTE_EVENT, { detail: pending }));
  } catch { /* Quoting cannot interrupt playback. */ }
}
let pending: { accountId: string; sessionId: string; text: string; at: number } | null = null;
export function consumeListenQuote(sessionId: string): string {
  if (!pending || pending.sessionId !== sessionId || Date.now() - pending.at > 120000) return "";
  try { assertAccount(pending.accountId); } catch { pending = null; return ""; }
  const text = pending.text; pending = null; return text;
}
