import { loadActiveAccountId } from "../account-client";
import { getMusicControlBridge } from "../music-control-bridge";
import type { MusicTrack } from "../music-storage";
import { searchKugou } from "./kugou";
import { DEFAULT_LISTEN_SETTINGS, assertAccount, listenDb, listenChanged, loadListenSettings, withListenLock, type KugouSettings } from "./storage";
import { updateListenSnapshot } from "./runtime";

export const LISTEN_INVITE = "listen-together-invite";
export type ListenInvitation = { accountId: string; characterId?: string; track?: MusicTrack; title?: string; artist?: string; sessionId?: string };
export function requestListenInvitation(input: Omit<ListenInvitation, "accountId"> = {}): void {
  const accountId = loadActiveAccountId();
  if (typeof window !== "undefined" && accountId) window.dispatchEvent(new CustomEvent(LISTEN_INVITE, { detail: { ...input, accountId } }));
}
async function changeMode(account: string, expected: KugouSettings, next: KugouSettings, valid: () => boolean): Promise<void> {
  await listenDb.transaction("rw", listenDb.settings, async () => {
    assertAccount(account);
    const row = await listenDb.settings.get(account);
    const latest = { ...DEFAULT_LISTEN_SETTINGS, ...row?.value };
    if (!valid() || (Object.keys(expected) as (keyof KugouSettings)[]).some(key => latest[key] !== expected[key])) throw new Error("邀请已取消或音乐设置已变更，请重新邀请");
    assertAccount(account);
    await listenDb.settings.put({ id: account, value: next });
  });
  listenChanged();
  if (!next.together) updateListenSnapshot(null);
}
export async function exitTogether(account: string): Promise<void> {
  await withListenLock(`invitation:${account}`, async guard => {
    const cfg = await loadListenSettings(account); await guard();
    if (cfg.together) await changeMode(account, cfg, { ...cfg, together: false }, () => true);
  });
}
export async function acceptListenInvitation(input: ListenInvitation, characterId: string, valid: () => boolean, onLoading: () => void): Promise<void> {
  await withListenLock(`invitation:${input.accountId}`, async guard => {
    const check = async () => { assertAccount(input.accountId); await guard(); if (!valid()) throw new Error("邀请已取消"); };
    await check();
    let cfg = await loadListenSettings(input.accountId);
    if (!characterId) throw new Error("请选择一起听的角色");
    if (cfg.together && cfg.characterId !== characterId) throw new Error("请先退出与另一角色的一起听");
    const scope = { accountId: input.accountId, characterId };
    if (input.track?.listenScope?.accountId && input.track.listenScope.accountId !== input.accountId) throw new Error("歌曲属于其他小手机账号，请重新选择");
    const bridge = getMusicControlBridge(); if (!bridge) throw new Error("播放器尚未就绪");
    let track = input.track || (input.title ? null : bridge.getState().currentTrack);
    if (!track?.kugou) {
      const query = [input.title || track?.title, input.artist || track?.artist].filter(Boolean).join(" ");
      if (!query) throw new Error("请先选择一首歌曲");
      track = (await searchKugou(scope, query))[0];
    }
    if (!track) throw new Error("酷狗未找到这首歌曲，请先搜歌选择");
    await check();
    if (cfg.characterId !== characterId) {
      const previous = bridge.getState().currentTrack;
      // Retire the previous role's runtime before changing its configuration;
      // its asynchronous identity check must not cancel this new song load.
      if (previous?.kugou && previous.listenScope?.accountId === input.accountId && previous.listenScope.characterId !== characterId) bridge.stop();
      const next = { ...cfg, characterId, together: false };
      await changeMode(input.accountId, cfg, next, valid); cfg = next;
    }
    const current = bridge.getState().currentTrack;
    if (current?.id !== track.id || current.listenScope?.accountId !== scope.accountId || current.listenScope?.characterId !== characterId) {
      onLoading();
      const result = await bridge.playTrack({ ...track, listenScope: scope });
      const loaded = bridge.getState().currentTrack;
      if (!valid() && input.accountId === loadActiveAccountId() && loaded?.id === track.id && loaded.listenScope?.accountId === input.accountId && loaded.listenScope.characterId === characterId) bridge.pause();
      await check();
      if (!result.ok) throw new Error(result.message);
    }
    await check();
    await changeMode(input.accountId, cfg, { ...cfg, together: true }, valid);
    if (!valid()) await changeMode(input.accountId, { ...cfg, together: true }, { ...cfg, together: false }, () => true);
  });
}
