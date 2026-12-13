"use client";
import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Headphones, X } from "lucide-react";
import { loadActiveAccountId } from "@/lib/account-client";
import { loadCharacters } from "@/lib/character-storage";
import { loadChatSessions, resolveChatUserAvatar } from "@/lib/chat-storage";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { useMusicPlayer } from "@/lib/music-context";
import { getMusicControlBridge } from "@/lib/music-control-bridge";
import { DEFAULT_LISTEN_SETTINGS, loadListenSettings } from "@/lib/listen-together/storage";
import { LISTEN_INVITE, requestListenInvitation, acceptListenInvitation, exitTogether, type ListenInvitation } from "@/lib/listen-together/invitation";
import { guardMusicOverlayFocus, stopMusicOverlayEvent } from "@/lib/music-overlay-interaction";
import { MusicArtwork } from "./music-artwork";

export function ListenInviteButton(input: Omit<ListenInvitation, "accountId"> & { className?: string }) {
  const { className, ...request } = input;
  const account = loadActiveAccountId();
  const state = useLiveQuery(async () => {
    if (!account) return null;
    try { return { account, cfg: await loadListenSettings(account) }; } catch { return null; }
  }, [account]);
  const together = state?.account === account && state.cfg.together && (!input.characterId || input.characterId === state.cfg.characterId);
  return <button type="button" data-together={together} className={className || "lt-invite-button"} onPointerDown={stopMusicOverlayEvent} onClick={event => { stopMusicOverlayEvent(event); requestListenInvitation(request); }}><Headphones size={16} /><span>{together ? "双人连线 · 单独听设置" : "邀请一起听"}</span></button>;
}

export default function ListenInvitationOverlay() {
  const player = useMusicPlayer();
  const [request, setRequest] = useState<ListenInvitation | null>(null);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const epoch = useRef(0); const loading = useRef(false); const dialog = useRef<HTMLDivElement>(null);
  const account = request?.accountId || "";
  const cfg = useLiveQuery(async () => {
    if (!account || account !== loadActiveAccountId()) return null;
    try { const value = await loadListenSettings(account); return { account, value }; } catch { return null; }
  }, [account]);
  const settings = cfg?.account === account ? cfg.value : DEFAULT_LISTEN_SETTINGS;
  const characters = request ? loadCharacters() : [];
  const character = characters.find(c => c.id === selected);
  const connected = !!request && cfg?.account === account && settings.together && settings.characterId === selected;
  const sharedTrack = connected && player.currentTrack?.listenScope?.accountId === account && player.currentTrack.listenScope.characterId === selected ? player.currentTrack : null;
  const track = sharedTrack || request?.track || player.currentTrack;
  const identity = request ? resolveUserIdentity(selected || undefined, "chat") : null;
  const session = request?.sessionId ? loadChatSessions().find(s => s.id === request.sessionId) : null;
  const userAvatar = request ? resolveChatUserAvatar(session, identity?.avatarUrl) : "";
  const close = () => {
    ++epoch.current;
    if (loading.current && request?.accountId === loadActiveAccountId()) getMusicControlBridge()?.pause();
    loading.current = false; setBusy(false); setRequest(null); guardMusicOverlayFocus();
  };
  useEffect(() => {
    const open = (event: Event) => {
      const input = (event as CustomEvent<ListenInvitation>).detail;
      if (!input || input.accountId !== loadActiveAccountId()) return;
      const id = ++epoch.current; loading.current = false; setBusy(false); setError("");
      setRequest(input); setSelected(input.characterId || input.track?.listenScope?.characterId || "");
      void loadListenSettings(input.accountId).then(value => {
        if (epoch.current === id) setSelected(input.characterId || input.track?.listenScope?.characterId || value.characterId);
      }).catch(() => { if (epoch.current === id) setError("音乐存储暂不可用"); });
      guardMusicOverlayFocus();
    };
    const switched = () => { ++epoch.current; loading.current = false; setRequest(null); setBusy(false); };
    const storage = () => { if (request?.accountId !== loadActiveAccountId()) switched(); };
    window.addEventListener(LISTEN_INVITE, open); window.addEventListener("active-account-changed", switched); window.addEventListener("storage", storage);
    return () => { window.removeEventListener(LISTEN_INVITE, open); window.removeEventListener("active-account-changed", switched); window.removeEventListener("storage", storage); };
  }, [request?.accountId]);
  useEffect(() => {
    if (!request) return;
    dialog.current?.focus({ preventScroll: true });
  }, [request]);
  useEffect(() => () => { ++epoch.current; }, []);
  if (!request || account !== loadActiveAccountId()) return null;
  const join = async () => {
    const id = ++epoch.current; setBusy(true); setError("");
    try {
      if (!character) throw new Error("请选择有效的角色");
      await acceptListenInvitation(request, selected, () => epoch.current === id && account === loadActiveAccountId(), () => { loading.current = true; });
    } catch (e) { if (epoch.current === id) setError(e instanceof Error ? e.message : "暂时无法连线，请稍后重试"); }
    finally { if (epoch.current === id) { loading.current = false; setBusy(false); } }
  };
  const leave = async () => {
    const id = ++epoch.current; setBusy(true); setError("");
    try { await exitTogether(account); }
    catch (e) { if (epoch.current === id) setError(e instanceof Error ? e.message : "退出失败，请重试"); }
    finally { if (epoch.current === id) setBusy(false); }
  };
  return <div className="lt-invite-overlay" data-swipe-back-ignore onPointerDown={event => { event.stopPropagation(); guardMusicOverlayFocus(); }} onClick={event => { event.stopPropagation(); }}>
    <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby="lt-invite-title" tabIndex={-1} className="lt-invite-dialog" onKeyDown={event => {
      event.stopPropagation();
      if (event.key === "Escape") { event.preventDefault(); close(); }
      if (event.key === "Tab") {
        const nodes = [...(dialog.current?.querySelectorAll<HTMLElement>("button:not(:disabled),select:not(:disabled)") || [])];
        const index = nodes.indexOf(document.activeElement as HTMLElement);
        if (nodes.length) { event.preventDefault(); nodes[(index + (event.shiftKey ? -1 : 1) + nodes.length) % nodes.length].focus(); }
      }
    }}>
      <button type="button" className="lt-invite-close" aria-label={busy ? "取消连线" : "关闭邀请界面"} onPointerDown={stopMusicOverlayEvent} onClick={event => { stopMusicOverlayEvent(event); close(); }}><X size={20} /></button>
      <span className="lt-eyebrow">ONE SONG · TWO HEADPHONES</span>
      <h2 id="lt-invite-title">{connected ? "我们正在一起听" : "邀请一起听"}</h2>
      <p>{connected ? "共享同一首歌、同一进度" : "确认邀请后，才会开启双人一起听"}</p>
      <div className="lt-headphone-pair" data-connected={connected && !!sharedTrack}>
        <div><MusicArtwork avatar src={userAvatar} alt={identity?.name || "我"} className="lt-invite-avatar" /><Headphones size={25} /><strong>{identity?.name || "我"}</strong></div>
        <span className="lt-headphone-wire"><i /><Headphones size={22} /><i /></span>
        <div><MusicArtwork avatar src={character?.avatar} alt={character?.name || "待选择角色"} className="lt-invite-avatar" /><Headphones size={25} /><strong>{character?.name || "待选择角色"}</strong></div>
      </div>
      <div className="lt-invite-connection" role="status">{busy ? "正在连接…" : connected ? sharedTrack ? player.isPlaying ? "已连线 · 正在播放" : "已连线 · 已暂停" : "已加入 · 等待歌曲" : "尚未连线 · 单独听歌"}</div>
      {!connected && <label className="lt-invite-select">邀请对象<select value={selected} disabled={busy} onChange={event => setSelected(event.target.value)}><option value="">选择角色</option>{characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
      <article className="lt-invite-song"><MusicArtwork src={track?.coverUrl} className="lt-invite-cover" /><div><strong>{request.title && !sharedTrack ? request.title : track?.title || "请先选择歌曲"}</strong><span>{request.artist && !sharedTrack ? request.artist : track?.artist || ""}</span>{sharedTrack && <small>{Math.floor(player.currentTime / 60)}:{String(Math.floor(player.currentTime % 60)).padStart(2, "0")} / {Math.floor(player.duration / 60)}:{String(Math.floor(player.duration % 60)).padStart(2, "0")}</small>}</div></article>
      {error && <p role="alert" className="lt-invite-error">{error}</p>}
      {connected ? <button type="button" disabled={busy} className="lt-invite-primary" onClick={() => void leave()}>退出一起听，继续单独听歌</button> : <button type="button" disabled={busy || !character} className="lt-invite-primary" onClick={() => void join()}>{busy ? "连接中…" : "确认一起听"}</button>}
      <button type="button" className="lt-invite-secondary" onPointerDown={stopMusicOverlayEvent} onClick={event => { stopMusicOverlayEvent(event); close(); }}>{busy ? "取消连线" : connected ? "收起连线界面" : "暂时单独听歌"}</button>
    </section>
  </div>;
}
