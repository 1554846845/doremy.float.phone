"use client";
import { useEffect, type RefObject } from "react";
import { syncListenHistory, syncOfficialListening, syncListenCollections } from "./kugou";
import type { MusicTrack } from "../music-storage";
import { notifyHeartbeatEvent } from "../heartbeat/events";
import { scopeKey, type ListenScope } from "./core";
import { assertAccount, claimLease, releaseLease, loadListenSettings, recordListenTick, finishOfficialListening, listenDb, LISTEN_UPDATED } from "./storage";
import { currentListenNote, getListenSnapshot, updateListenSnapshot, buildListenContext } from "./runtime";

let playerOwner = typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `player-${Math.random()}`;
let ownedAccount = "";
let webAccount = "";
let releaseWebLock: (() => void) | null = null;
let acquiring: Promise<void> | null = null;
let claimQueue: Promise<void> = Promise.resolve();
let playerEpoch = 0;
async function claimWebLock(account: string): Promise<void> {
  if (typeof navigator === "undefined" || !navigator.locks?.request) return;
  if (webAccount === account && releaseWebLock) return;
  if (acquiring) { await acquiring; if (webAccount !== account) throw new Error("播放器身份已切换"); return; }
  const pending = new Promise<void>((resolve, reject) => {
    void navigator.locks.request(`ai-phone-listen-player:${account}`, { ifAvailable: true }, async lock => {
      if (!lock) { reject(new Error("另一窗口正在播放音乐")); return; }
      webAccount = account;
      await new Promise<void>(release => { releaseWebLock = release; resolve(); });
    }).catch(reject);
  });
  acquiring = pending;
  try { await pending; } finally { if (acquiring === pending) acquiring = null; }
}
export function releaseListenPlayer(): void {
  ++playerEpoch;
  const account = ownedAccount; const owner = playerOwner;
  ownedAccount = ""; webAccount = ""; releaseWebLock?.(); releaseWebLock = null;
  playerOwner = crypto.randomUUID();
  if (account) void releaseLease(`player:${account}`, owner).catch(() => undefined);
}
export async function claimListenPlayer(scope: ListenScope, signal?: AbortSignal): Promise<void> {
  const pending = claimQueue.then(() => claimPlayer(scope, signal));
  claimQueue = pending.catch(() => undefined);
  return pending;
}
async function claimPlayer(scope: ListenScope, signal?: AbortSignal): Promise<void> {
  const epoch = playerEpoch;
  const owner = playerOwner;
  const cancelled = () => signal?.aborted || epoch !== playerEpoch;
  if (cancelled()) throw new Error("点歌已取消");
  assertAccount(scope.accountId);
  const cfg = await loadListenSettings(scope.accountId);
  if (cfg.characterId !== scope.characterId) throw new Error("一起听的角色已切换");
  if (cancelled()) throw new Error("点歌已取消");
  const alreadyOwned = ownedAccount === scope.accountId;
  await claimWebLock(scope.accountId);
  try {
    assertAccount(scope.accountId);
    if (cancelled()) throw new Error("点歌已取消");
    if (!await claimLease(`player:${scope.accountId}`, owner, 12000)) throw new Error("另一窗口正在播放音乐，请先在那里暂停或关闭播放器");
    if (cancelled()) throw new Error("点歌已取消");
    ownedAccount = scope.accountId;
    assertAccount(scope.accountId);
    if (cancelled()) throw new Error("点歌已取消");
  } catch (error) {
    if (!alreadyOwned || epoch !== playerEpoch) {
      await releaseLease(`player:${scope.accountId}`, owner).catch(() => undefined);
      releaseListenPlayer();
    }
    throw error;
  }
}
export function useListenRuntime(audioRef: RefObject<HTMLAudioElement | null>, track: MusicTrack | null, playing: boolean, seconds: number, duration: number, stop: () => void): void {
  useEffect(() => {
    const scope = track?.listenScope;
    if (!track?.kugou || !scope) { updateListenSnapshot(null); return; }
    const previous = getListenSnapshot(scope.characterId);
    if (previous?.scope.accountId === scope.accountId) updateListenSnapshot({ ...previous, track, playing, seconds, duration, updatedAt: Date.now() });
  }, [track, playing, seconds, duration]);

  useEffect(() => {
    let disposed = false; let busy = false; let activeTogether = false;
    let last = Date.now(); let media = audioRef.current?.currentTime || 0; let counted = false;
    let lastSection = 0; const seen = new Set<string>(); let tick = 0;
    const scope = track?.listenScope;
    const valid = () => { if (!scope) return false; try { assertAccount(scope.accountId); return true; } catch { return false; } };
    const reset = () => { if (scope && !valid()) { updateListenSnapshot(null); stop(); } };
    const refresh = async () => {
      if (!scope || !track?.kugou || !valid()) return;
      try {
        const settings = await loadListenSettings(scope.accountId);
        if (disposed) return;
        if (settings.characterId !== scope.characterId) { updateListenSnapshot(null); stop(); return; }
        activeTogether = settings.together;
        updateListenSnapshot(activeTogether ? { scope, track, playing: !audioRef.current?.paused, seconds: audioRef.current?.currentTime || 0, duration: audioRef.current?.duration || track.duration, updatedAt: Date.now() } : null);
      } catch { activeTogether = false; updateListenSnapshot(null); }
    };
    void refresh();
    const sync = () => { if (scope && valid()) void Promise.allSettled([syncListenHistory(scope), syncOfficialListening(scope), syncListenCollections(scope)]); };
    sync(); const syncTimer = setInterval(sync, 15000);
    window.addEventListener("online", sync);
    let sampling: Promise<void> = Promise.resolve();
    const run = async () => {
      if (busy || disposed || !scope || !track?.kugou) return; busy = true;
      try {
        if (!valid()) { reset(); return; }
        const audio = audioRef.current; if (!audio) return;
        const session = runId;
        const now = Date.now(); const position = audio.currentTime;
        const elapsed = now - last; const advanced = position - media; last = now; media = position;
        if (!audio.paused) {
          const tickOwner = playerOwner;
          if (!await claimLease(`player:${scope.accountId}`, tickOwner, 12000)) { if (!disposed) { stop(); updateListenSnapshot(null); } return; }
          if (disposed || !valid()) return;
          const cfg = await loadListenSettings(scope.accountId);
          if (cfg.characterId !== scope.characterId) { stop(); return; }
          activeTogether = cfg.together;
          // Count real media advancement only: no seek, stall, pause or long suspension credit.
          if (activeTogether && advanced > 0 && elapsed <= 10000 && advanced * 1000 <= elapsed + 1800 && !audio.seeking && audio.readyState >= 2) {
            await recordListenTick({ scope, track, owner: tickOwner, tick: `${tickOwner}:${scopeKey(scope)}:${track.id}:${runId}:${++tick}`, session, position, start: now - Math.min(elapsed, advanced * 1000), end: now, play: !counted, loop: false }); if (!counted) void syncOfficialListening(scope).catch(() => undefined); counted = true;
          }
          const note = currentListenNote(scope, track.id);
          const section = note?.sections.find(s => s.kind !== "intro" && position >= s.at && position - s.at < 4 && advanced > 0 && advanced < 4);
          if (activeTogether && section && now - lastSection >= 60000 && !seen.has(`${section.kind}:${section.at}`)) {
            const id = JSON.stringify([scopeKey(scope), track.id, section.kind, section.at]);
            // Durable cooldown/claim: another tab or a remount cannot double-fire the same node.
            const reserved = await listenDb.transaction("rw", listenDb.markers, async () => {
              const old = await listenDb.markers.get(`section:${id}`);
              if (old && now - old.at < 180000) return false;
              await listenDb.markers.put({ id: `section:${id}`, at: now }); return true;
            });
            if (reserved && valid() && !disposed) { seen.add(`${section.kind}:${section.at}`); lastSection = now;
              notifyHeartbeatEvent({ id: `listen:${id}:${now}`, kind: "music", characterId: scope.characterId, reason: `${section.kind === "chorus" ? "副歌" : "间奏"}节点；可自然冒泡一句，也可静默。${buildListenContext(scope.characterId)}` }); }
          }
        } else if (ownedAccount === scope.accountId) releaseListenPlayer();
      } catch { if (!disposed && track?.kugou) { audioRef.current?.pause(); updateListenSnapshot(null); } }
      finally { busy = false; }
    };
    let runId = crypto.randomUUID();
    const finish = (completed: boolean) => {
      if (!scope || !valid()) return;
      const session = runId;
      void sampling.then(() => finishOfficialListening(scope, session, completed)).then(() => syncOfficialListening(scope)).catch(() => undefined);
    };
    const audio = audioRef.current;
    const ended = () => { finish(true); runId = crypto.randomUUID(); counted = false; };
    const paused = () => { if (scope && valid()) void syncOfficialListening(scope).catch(() => undefined); };
    audio?.addEventListener("ended", ended);
    audio?.addEventListener("pause", paused);
    const onVisibility = () => {
      // Without a lifetime Web Lock, a suspended tab cannot retain an expiring lease safely.
      if (document.hidden && !navigator.locks?.request && track?.kugou) { audioRef.current?.pause(); releaseListenPlayer(); updateListenSnapshot(null); }
    };
    const timer = setInterval(() => { sampling = run(); }, 1000);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("active-account-changed", reset); window.addEventListener("storage", reset); window.addEventListener(LISTEN_UPDATED, refresh);
    return () => { disposed = true; finish(false); audio?.removeEventListener("ended", ended); audio?.removeEventListener("pause", paused); sync(); clearInterval(timer); clearInterval(syncTimer); window.removeEventListener("online", sync); document.removeEventListener("visibilitychange", onVisibility); window.removeEventListener("active-account-changed", reset); window.removeEventListener("storage", reset); window.removeEventListener(LISTEN_UPDATED, refresh); };
  }, [audioRef, track, stop]);
}

export async function recordListenLoop(track: MusicTrack): Promise<void> {
  if (!track.kugou || !track.listenScope) return;
  const cfg = await loadListenSettings(track.listenScope.accountId);
  if (!cfg.together || cfg.characterId !== track.listenScope.characterId) return;
  await recordListenTick({ scope: track.listenScope, track, owner: playerOwner, tick: `loop:${crypto.randomUUID()}`, start: Date.now(), end: Date.now(), play: false, loop: true });
}
