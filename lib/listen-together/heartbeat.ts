import type { MusicTrack } from "../music-storage";
import { loadChatSessions, resolveSessionCharacterId, pushChatMessage } from "../chat-storage";
import { getInternalCapability } from "../internal-capability-storage";
import { LISTEN_CAPABILITY_ID } from "./definitions";
import { listCharacterMusic, listenDb, assertAccount } from "./storage";
import { getListenSnapshot } from "./runtime";
import { recommendKugou } from "./kugou";
import { scopeKey, type ListenScope } from "./core";
export async function heartbeatMusicChoices(scope: ListenScope): Promise<MusicTrack[]> {
  try {
    assertAccount(scope.accountId);
    const local = (await listCharacterMusic(scope)).map(row => row.track);
    const recommended = await listenDb.recommendations.get(scopeKey(scope));
    const current = getListenSnapshot(scope.characterId)?.track;
    const tracks = [...(current ? [current] : []), ...local, ...(recommended && Date.now() - recommended.at < 86400000 ? recommended.tracks : [])];
    const seen = new Set<string>();
    return tracks.filter(t => { if (!t.kugou || seen.has(t.id)) return false; seen.add(t.id); return true; }).slice(0, 20);
  } catch { return []; }
}
export async function musicHeartbeatAction(input: { scope: ListenScope; sessionId: string; type: "music_browse" | "music_share"; songId: string; text: string; choices: MusicTrack[]; valid: () => boolean; canSpeak: () => boolean; signal: AbortSignal }): Promise<string> {
  const { scope } = input;
  if (!input.valid()) return "已礼让退出";
  const capability = getInternalCapability(LISTEN_CAPABILITY_ID);
  if (!capability?.enabled || capability.mode === "off") return "音乐工具未启用，保持静默";
  if (input.type === "music_browse") {
    await recommendKugou(scope, "character", input.signal); return "浏览了自己的酷狗每日推荐，下次可自主选择分享或静默";
  }
  const song = input.choices.find(t => t.id === input.songId);
  if (!song) throw new Error("music_outside_character_scope");
  assertAccount(scope.accountId);
  if (!input.valid() || !input.canSpeak()) return "当前不宜发言，未分享音乐";
  if (!loadChatSessions().some(s => s.id === input.sessionId && !s.isGroup && !s.isBlacklisted && resolveSessionCharacterId(s) === scope.characterId)) return "会话已变更，未分享";
  const message = pushChatMessage({ sessionId: input.sessionId, role: "assistant", senderCharacterId: scope.characterId, content: input.text || `想分享《${song.title}》给你。`, mediaType: "music_share", mediaData: { musicTitle: song.title, musicArtist: song.artist, musicKugouTrack: song } });
  window.dispatchEvent(new CustomEvent("followup-message-saved", { detail: { sessionId: input.sessionId, message } }));
  return `分享了《${song.title}》`;
}
