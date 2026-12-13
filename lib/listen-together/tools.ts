import type { ToolCall, ToolResult, ToolExecutionContext } from "../tool-executor";
import { getInternalCapability } from "../internal-capability-storage";
import { loadActiveAccountId } from "../account-client";
import { getMusicControlBridge } from "../music-control-bridge";
import { loadChatSessions, resolveSessionCharacterId, pushChatMessage } from "../chat-storage";
import { loadCharacters } from "../character-storage";
import { LISTEN_TOOLS, LISTEN_CAPABILITY_ID } from "./definitions";
import { assertAccount, listenDb, listCharacterMusic, loadListenSettings, listenChanged, withListenLock, type PlaylistItem } from "./storage";
import { scopeKey, type KugouTrack, type ListenScope } from "./core";
import { queueUserCollection, syncListenCollections, addCharacterKugouSong, searchKugou, recommendKugou, kugouPlaylists, kugouPlaylistTracks } from "./kugou";
import { getListenSnapshot } from "./runtime";

export const isListenTool = (name: string) => LISTEN_TOOLS.some(t => t.name === name);
export async function saveCharacterMusic(scope: ListenScope, track: KugouTrack, remark: string, playlistName = "一起听收藏", favorite = false): Promise<PlaylistItem> {
  const key = scopeKey(scope);
  return withListenLock(`playlist:${key}`, async fence => {
    assertAccount(scope.accountId);
    if (track.listenScope?.accountId !== scope.accountId || track.listenScope?.characterId !== scope.characterId) throw new Error("歌曲不属于当前角色上下文");
    const id = JSON.stringify([key, track.id, favorite ? "heart" : playlistName]);
    const row: PlaylistItem = { id, scope: key, track, remark: remark.slice(0, 1800), playlistName, favorite, remote: "pending", at: Date.now() };
    await listenDb.playlist.put(row); listenChanged();
    try { await queueUserCollection(scope, track); void syncListenCollections(scope).catch(() => undefined); } catch { /* Character collection remains independently available. */ }
    try { await addCharacterKugouSong(scope, track, playlistName, favorite, fence); await fence(); assertAccount(scope.accountId); row.remote = "synced"; await listenDb.playlist.put(row); }
    catch { /* Local record is explicitly pending, never claim remote success. */ }
    listenChanged(); return row;
  });
}
export async function executeListenTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
  try {
    const capability = getInternalCapability(LISTEN_CAPABILITY_ID);
    if (!capability?.enabled || capability.mode === "off") throw new Error("请在一起听设置中启用角色音乐工具");
    if (!context?.characterId || !["chat", "diary", "heartbeat"].includes(context.appId || "")) throw new Error("一起听工具需要独立角色上下文");
    const scope = { accountId: loadActiveAccountId(), characterId: context.characterId }; scopeKey(scope); assertAccount(scope.accountId);
    if (!loadCharacters().some(c => c.id === scope.characterId)) throw new Error("角色不存在");
    const check = () => {
      assertAccount(scope.accountId); if (context.signal?.aborted) throw new Error("本轮音乐操作已取消");
      if (context.sessionId && !loadChatSessions().some(s => s.id === context.sessionId && !s.isGroup && !s.isBlacklisted && resolveSessionCharacterId(s) === scope.characterId)) throw new Error("聊天会话与角色不匹配");
    }; check();
    const cfg = await loadListenSettings(scope.accountId);
    const bridge = getMusicControlBridge();
    const args = call.args; const query = typeof args.query === "string" ? args.query.trim() : "";
    const success = (data: unknown): ToolResult => ({ name: call.name, success: true, data: JSON.stringify(data).slice(0, 24000), continueConversation: true, persistToHistory: false });
    const current = getListenSnapshot(scope.characterId)?.track;
    const find = async (): Promise<KugouTrack> => {
      if (!query && current?.kugou) return current as KugouTrack;
      const found = query ? (await searchKugou(scope, query, context.signal))[0] : (await listCharacterMusic(scope))[0]?.track;
      if (!found?.kugou) throw new Error("没有找到歌曲，请提供歌名"); return found as KugouTrack;
    };
    const notice = (text: string, track?: KugouTrack, message?: string) => {
      check(); if (!context.sessionId) throw new Error("分享需要当前私聊会话");
      pushChatMessage({ sessionId: context.sessionId, role: track ? "assistant" : "system", content: text,
        mediaType: track ? "music_share" : "music_notify", mediaData: track ? { musicTitle: track.title, musicArtist: track.artist, musicKugouTrack: track, label: message || "" } : undefined });
      window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: context.sessionId } }));
    };
    if (call.name === "get_character_playlist") {
      let data: unknown;
      if (args.mode === "recommend") data = await recommendKugou(scope, "character", context.signal);
      else if (args.mode === "remote") data = args.playlistId ? await kugouPlaylistTracks(scope, "character", String(args.playlistId), context.signal) : await kugouPlaylists(scope, "character", context.signal);
      else data = await listCharacterMusic(scope);
      check(); return success(data);
    }
    if (call.name === "save_to_character_playlist") {
      const track = await find(); check();
      const result = await saveCharacterMusic(scope, track, String(args.remark || ""), String(args.playlistName || "一起听收藏"), args.favorite === true);
      return success({ track: result.track, remote: result.remote, message: result.remote === "synced" ? "已同步角色酷狗歌单和本地备注" : "本地备注已保存，酷狗同步失败；可稍后重试" });
    }
    if (call.name === "share_music_to_user") {
      const track = await find(); check(); notice(String(args.message || `分享《${track.title}》`), track, String(args.message || ""));
      return success({ shared: true, title: track.title });
    }
    if (!cfg.together || cfg.characterId !== scope.characterId || !bridge) throw new Error("请先与当前角色开启一起听");
    if (call.name === "search_and_play_music") {
      if (!query) throw new Error("请输入歌名");
      const track = await find(); check();
      return await withListenLock(`controls:${scope.accountId}`, async () => {
        check(); const latest = await loadListenSettings(scope.accountId);
        if (!latest.together || latest.characterId !== scope.characterId) throw new Error("一起听状态已变更");
        const result = args.action === "queue" ? await bridge.addToQueue([track]) : await bridge.playTrack(track);
        check(); if (!result.ok) throw new Error(result.message);
        const name = loadCharacters().find(c => c.id === scope.characterId)?.name || "角色";
        notice(`${name}${args.action === "queue" ? "排了" : "放了"}《${track.title}》`);
        await listenDb.picks.put({ id: scopeKey(scope), track, at: Date.now() }).catch(() => undefined);
        listenChanged();
        return success(result);
      });
    }
    if (call.name === "toggle_playback") return await withListenLock(`controls:${scope.accountId}`, async () => {
      check();
      const latest = await loadListenSettings(scope.accountId);
      if (!latest.together || latest.characterId !== scope.characterId) throw new Error("一起听状态已变更"); const state = bridge.getState();
      if (state.currentTrack?.listenScope?.accountId !== scope.accountId || state.currentTrack?.listenScope?.characterId !== scope.characterId) throw new Error("当前播放器不属于该角色的一起听会话");
      switch (args.action) {
        case "play": bridge.resume(); break; case "pause": bridge.pause(); break;
        case "next": bridge.next(); break; case "prev": bridge.prev(); break;
        case "seek": if (!Number.isFinite(args.seconds) || Number(args.seconds) < 0) throw new Error("秒数无效"); bridge.seek(Number(args.seconds)); break;
        case "repeat-one": bridge.setPlayMode("repeat-one"); break; case "sequence": bridge.setPlayMode("sequence"); break;
        default: throw new Error("未知播放动作");
      }
      return success({ requested: args.action, message: "播控已提交，以共享播放器实际状态为准" });
    });
    throw new Error("未知音乐工具");
  } catch (error) { return { name: call.name, success: false, error: error instanceof Error ? error.message : "音乐服务暂不可用", continueConversation: true, persistToHistory: false }; }
}
