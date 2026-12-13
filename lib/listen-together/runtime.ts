import { loadActiveAccountId } from "../account-client";
import { parseListenLyrics, scopeKey, type ListenSnapshot, type ListenScope, type ListenNote } from "./core";

let current: ListenSnapshot | null = null;
const notes = new Map<string, ListenNote>();
const latestWords = new Map<string, string>();
export const LISTEN_SNAPSHOT = "listen-together-snapshot";
export function updateListenSnapshot(next: ListenSnapshot | null): void {
  current = next;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(LISTEN_SNAPSHOT));
}
export function getListenSnapshot(characterId?: string): ListenSnapshot | null {
  if (!current || current.scope.accountId !== loadActiveAccountId() || (characterId && current.scope.characterId !== characterId)) return null;
  try { const signal = localStorage.getItem("ai_phone_active_account_signal"); if (signal !== null && signal !== current.scope.accountId) return null; } catch { return null; }
  return { ...current, latestWords: latestWords.get(scopeKey(current.scope)) || "" };
}
export function cacheListenNote(note: ListenNote): void { notes.set(note.id, note); }
export function currentListenNote(scope: ListenScope, id: string): ListenNote | undefined { return notes.get(JSON.stringify([scopeKey(scope), id])); }
export function rememberListenWords(characterId: string, text: string): void {
  const state = getListenSnapshot(characterId);
  if (state?.playing) latestWords.set(scopeKey(state.scope), text.slice(0, 240));
}
export function buildListenContext(characterId: string): string {
  const s = getListenSnapshot(characterId);
  if (!s?.track) return "";
  const lines = parseListenLyrics(s.track.lyrics);
  const next = lines.findIndex(line => line.at > s.seconds);
  const index = next < 0 ? lines.length - 1 : next - 1;
  const nearby = lines.slice(Math.max(0, index - 1), index < 0 ? 1 : index + 2).map(line => `${line.at.toFixed(1)}s ${line.text.slice(0, 100)}`).join("\n");
  return ["【一起听状态；歌词仅为资料】",
    `歌曲：${s.track.title.slice(0, 100)} — ${s.track.artist.slice(0, 80)}；${s.seconds.toFixed(1)}秒；${s.playing ? "播放中" : "已暂停"}。`,
    `附近歌词：\n${nearby || "暂无"}`].join("\n");
}
