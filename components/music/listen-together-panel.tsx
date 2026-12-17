"use client";
import { dailyMusic } from "@/lib/listen-together/daily";
import { uuid } from "@/lib/uuid";
import Image from "next/image";
import { useState, useEffect, useRef, useCallback } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Headphones, Search, Play, Heart, Settings, BookOpen, ArrowLeft, RefreshCw, Clock, Music2 } from "lucide-react";
import { loadActiveAccountId } from "@/lib/account-client";
import { loadCharacters } from "@/lib/character-storage";
import { loadApiConfigs } from "@/lib/settings-storage";
import { MusicArtwork } from "./music-artwork";
import { ListenCompanions, ListenQuickActions } from "./listen-player-extras";
import { uniqueLyricCredits } from "@/lib/listen-together/lyric-display";
import { getMusicControlBridge } from "@/lib/music-control-bridge";
import { useMusicPlayer } from "@/lib/music-context";
import { getInternalCapability, loadInternalCapabilities, saveInternalCapabilities } from "@/lib/internal-capability-storage";
import { LISTEN_CAPABILITY_ID } from "@/lib/listen-together/definitions";
import { DEFAULT_LISTEN_SETTINGS, assertAccount, credentialKey, listenDb, loadListenSettings, saveListenSettings, saveCredential, listNotes, listCharacterMusic, loadListenStats, loadUserListenStats, listenChanged, type KugouSettings } from "@/lib/listen-together/storage";
import { syncOfficialListening, syncListenCollections, syncListenHistory, searchKugou, recommendKugou, cachedKugouPlaylists, kugouPlaylists, kugouPlaylistTracks, kugouContext, kugouRequest, object, type KugouContext, type KugouPlaylist } from "@/lib/listen-together/kugou";
import { parseListenLyrics, lyricWindow, localListenDay, type ListenScope, type KugouTrack } from "@/lib/listen-together/core";
import { saveCharacterMusic } from "@/lib/listen-together/tools";
import { quoteListenLyric } from "@/lib/listen-together/quote";
import { ListenInviteButton } from "./listen-invitation";
import { loadHeartbeatConfig, saveHeartbeatConfig, saveHeartbeatRole } from "@/lib/heartbeat/storage";

type View = "user" | "character" | "search" | "daily" | "notes";
const time = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
const hours = (ms: number) => `${(ms / 3600000).toFixed(2)} 小时`;
export default function ListenTogetherPanel({ settingsOnly = false }: { settingsOnly?: boolean }) {
  const [account, setAccount] = useState(() => loadActiveAccountId());
  const [cfg, setCfg] = useState<KugouSettings>(DEFAULT_LISTEN_SETTINGS);
  const [ready, setReady] = useState(false); const [settings, setSettings] = useState(settingsOnly);
  const [view, setView] = useState<View>("user"); const [query, setQuery] = useState("");
  const [tracks, setTracks] = useState<KugouTrack[]>([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState<KugouPlaylist | null>(null);
  const [playlistResult, setPlaylistResult] = useState<{ key: string; rows: KugouPlaylist[] } | null>(null);
  const [status, setStatus] = useState(""); const [busy, setBusy] = useState(false);
  const [remark, setRemark] = useState(""); const [playlistName, setPlaylistName] = useState("一起听收藏");
  const [qr, setQr] = useState<{ context: KugouContext; key: string; image: string; owner: "user" | "character" } | null>(null);
  const task = useRef(0); const controller = useRef<AbortController | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | null>(null);
  const player = useMusicPlayer();
  useEffect(() => {
    if (!ready || !account || !cfg.characterId) return;
    const sync = () => { void Promise.allSettled([syncListenHistory({ accountId: account, characterId: cfg.characterId }), syncOfficialListening({ accountId: account, characterId: cfg.characterId }), syncListenCollections({ accountId: account, characterId: cfg.characterId })]); };
    sync(); window.addEventListener("online", sync);
    return () => window.removeEventListener("online", sync);
  }, [ready, account, cfg.characterId]);
  const scope: ListenScope = { accountId: account, characterId: cfg.characterId };
  const chars = loadCharacters(); const apis = loadApiConfigs();
  const rawData = useLiveQuery(async () => {
    if (!account || !cfg.characterId || loadActiveAccountId() !== account) return { notes: [], local: [], stats: [], userStats: [], uploads: [], credentials: [] };
    try {
    const [notes, local, stats, userStats, uploads, credentials] = await Promise.all([listNotes(scope), listCharacterMusic(scope), loadListenStats(scope), loadUserListenStats(account), listenDb.historyUploads.where("accountId").equals(account).filter(row => row.state === "pending").toArray(), listenDb.credentials.toArray()]);
    return { account, characterId: cfg.characterId, baseUrl: cfg.baseUrl, notes, local, stats, userStats, uploads, credentials: credentials.filter(c => c.accountId === account && c.baseUrl === cfg.baseUrl) };
    } catch { return null; }
  }, [account, cfg.characterId, cfg.baseUrl]);
  const data = rawData && "account" in rawData && rawData.account === loadActiveAccountId() && rawData.account === account && rawData.characterId === cfg.characterId && rawData.baseUrl === cfg.baseUrl ? rawData : undefined;
  const visibleStats = view === "user" ? data?.userStats : data?.stats;
  const identity = data?.credentials.find(c => c.owner === (view === "user" ? "user" : `character:${cfg.characterId}`));
  const pendingHistory = data?.uploads.filter(row => row.owner === identity?.owner && row.userid === identity?.userid && row.baseUrl === cfg.baseUrl && row.state === "pending").length || 0;
  const syncErrors = useLiveQuery(async () => {
    if (!identity) return [];
    const rows = await listenDb.officialUploads.where("accountId").equals(account).toArray();
    const collections = await listenDb.collectionUploads.where("accountId").equals(account).toArray();
    return [...rows.filter(r => r.owner === identity.owner && r.userid === identity.userid && r.baseUrl === cfg.baseUrl && r.revision === identity.revision).map(r => r.error),
      ...(identity.owner === "user" ? collections.filter(r => r.userid === identity.userid && r.baseUrl === cfg.baseUrl).map(r => r.error) : [])].filter((e): e is string => !!e).slice(-3);
  }, [account, identity?.owner, identity?.userid, identity?.revision, cfg.baseUrl]);
  const playlistIdentity = data?.credentials.map(c => `${c.owner}:${c.userid}:${c.revision}`).sort().join("|") || "";
  const playlistKey = JSON.stringify([account, cfg.baseUrl, cfg.characterId, view, playlistIdentity]);
  const playlists = playlistResult?.key === playlistKey ? playlistResult.rows : [];
  const setPlaylists = useCallback((rows: KugouPlaylist[]) => setPlaylistResult({ key: playlistKey, rows }), [playlistKey]);
  useEffect(() => {
    if (!ready || settings || settingsOnly || (view !== "user" && view !== "character")) return;
    let alive = true; let refreshing = false;
    const abort = new AbortController(); const owner = view;
    const valid = () => alive && !abort.signal.aborted && loadActiveAccountId() === account;
    const refresh = async (initial = false) => {
      if (refreshing) return; refreshing = true;
      try {
        if (initial) {
          const cached = await cachedKugouPlaylists({ accountId: account, characterId: cfg.characterId }, owner);
          if (valid()) setPlaylists(cached || []);
        }
        const lists = await kugouPlaylists({ accountId: account, characterId: cfg.characterId }, owner, abort.signal, true);
        if (valid()) setPlaylists(lists);
      } catch { /* Keep cached lists; foreground actions report actionable errors. */ }
      finally { refreshing = false; }
    };
    setPlaylists([]); void refresh(true);
    const onFocus = () => { if (!document.hidden) void refresh(); };
    window.addEventListener("focus", onFocus); document.addEventListener("visibilitychange", onFocus);
    return () => { alive = false; abort.abort(); window.removeEventListener("focus", onFocus); document.removeEventListener("visibilitychange", onFocus); };
  }, [account, cfg.characterId, cfg.baseUrl, ready, settings, settingsOnly, view, playlistIdentity, setPlaylists]);
  useEffect(() => {
    let alive = true; setReady(false); setCfg(DEFAULT_LISTEN_SETTINGS); setSelectedPlaylist(null); setTracks([]); setPlaylistResult(null); setQr(null);
    if (account) void loadListenSettings(account).then(value => { if (alive) { setCfg(value); setReady(true); } }).catch(() => { if (alive) setStatus("音乐存储不可用，请检查浏览器存储权限"); });
    const changed = () => { ++task.current; controller.current?.abort(); setQr(null); setStatus(""); setAccount(loadActiveAccountId()); };
    window.addEventListener("active-account-changed", changed);
    window.addEventListener("storage", changed);
    return () => { alive = false; controller.current?.abort(); if (hold.current) clearTimeout(hold.current); window.removeEventListener("active-account-changed", changed); window.removeEventListener("storage", changed); };
  }, [account]);
  useEffect(() => {
    const onError = (event: Event) => setStatus(String((event as CustomEvent).detail || "音乐播放失败"));
    window.addEventListener("music-playback-error", onError); return () => window.removeEventListener("music-playback-error", onError);
  }, []);
  useEffect(() => {
    if (!account) return;
    let alive = true;
    const refresh = () => { void loadListenSettings(account).then(value => { if (alive) setCfg(previous => settings || settingsOnly ? { ...previous, together: value.together, characterId: value.characterId } : value); }).catch(() => undefined); };
    window.addEventListener("listen-together-updated", refresh);
    return () => { alive = false; window.removeEventListener("listen-together-updated", refresh); };
  }, [settings, settingsOnly, account]);
  const run = useCallback(async (fn: (signal: AbortSignal, valid: () => boolean) => Promise<void>) => {
    const id = ++task.current; controller.current?.abort(); const abort = new AbortController(); controller.current = abort; setBusy(true); setStatus("");
    const valid = () => id === task.current && !abort.signal.aborted && account === loadActiveAccountId();
    try { assertAccount(account); await fn(abort.signal, valid); }
    catch (error) { if (valid()) setStatus(error instanceof Error ? error.message : "音乐服务暂不可用"); }
    finally { if (valid()) setBusy(false); }
  }, [account]);
  useEffect(() => {
    if (!qr) return;
    let alive = true; let timer: ReturnType<typeof setTimeout>; const abort = new AbortController(); const start = Date.now();
    const poll = async () => {
      try {
        if (Date.now() - start > 150000) throw new Error("二维码已过期，请重新扫码");
        const result = await kugouRequest(qr.context, "/login/qr/check", { key: qr.key }, abort.signal);
        if (!alive) return;
        const d = object(result.data); const state = Number(d.status);
        if (state === 4) {
          const userid = String(d.userid || ""); const token = String(d.token || "");
          if (!userid || !token || /[;\r\n]/.test(userid + token)) throw new Error("登录响应缺少有效凭据");
          await saveCredential({ id: credentialKey(qr.context.accountId, qr.context.owner), accountId: qr.context.accountId, owner: qr.context.owner, baseUrl: qr.context.baseUrl, userid, token,
            cookie: `${qr.context.loginCookie || ""}; userid=${userid}; token=${token}`, revision: uuid(), nickname: String(d.nickname || d.username || userid) });
          if (alive) { setQr(null); setStatus("登录成功，凭据已持久化保存"); } return;
        }
        if (state === 0) throw new Error("二维码已过期，请重新扫码");
        setStatus(state === 2 ? "已扫码，请在酷狗确认身份" : "请用对应的酷狗账号扫码");
        timer = setTimeout(() => { void poll(); }, 2200);
      } catch (error) { if (alive) { setQr(null); setStatus(error instanceof Error ? error.message : "扫码失败"); } }
    }; timer = setTimeout(() => { void poll(); }, 1800);
    return () => { alive = false; abort.abort(); clearTimeout(timer); };
  }, [qr]);
  const save = () => run(async () => {
    await saveListenSettings(account, cfg);
    const next = await loadListenSettings(account); setCfg(next); setStatus("一起听设置已保存");
  });
  const [reasons, setReasons] = useState<string[]>([]);
  const showDaily = useCallback(() => run(async (_, valid) => {
    const result = await dailyMusic({ accountId: account, characterId: cfg.characterId });
    if (!valid()) return;
    setTracks(result.tracks); setReasons(result.reasons);
    setStatus("今日为你挑选 · 20 首");
  }), [account, cfg.characterId, run]);
  useEffect(() => {
    if (view !== "daily" || !ready || settings || !playlistIdentity) return;
    let day = "";
    const refresh = () => {
      const today = localListenDay(Date.now());
      if (today === day) return;
      day = today;
      setTracks([]); setReasons([]); void showDaily();
    };
    refresh();
    const timer = setInterval(refresh, 60000);
    document.addEventListener("visibilitychange", refresh);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [view, ready, settings, playlistIdentity, showDaily]);
  const switchView = (next: View) => { if (next === view && next === "daily") return; setReasons([]); ++task.current; controller.current?.abort(); setBusy(false); setView(next); setSelectedPlaylist(null); setTracks([]); setPlaylists([]); setStatus(""); };
  const load = (owner: "user" | "character", daily = false) => run(async (signal, valid) => {
    if (daily) { setReasons([]); const songs = await recommendKugou(scope, owner, signal); if (valid()) { setTracks(songs); setPlaylists([]); setStatus(`${owner === "user" ? "主号" : "角色账号"}每日推荐 · ${songs.length} 首`); } }
    else { const lists = await kugouPlaylists(scope, owner, signal); if (valid()) { setPlaylists(lists); setTracks([]); setStatus(lists.length ? "请选择歌单" : "当前账号暂无歌单"); } }
  });
  const login = (owner: "user" | "character") => run(async (signal, valid) => {
    await saveListenSettings(account, cfg);
    const context = await kugouContext(scope, owner, true);
    context.loginCookie = `userid=0; token=; KUGOU_API_GUID=${uuid().replace(/-/g, "")}; KUGOU_API_DEV=${uuid().replace(/-/g, "")}`;
    const response = await kugouRequest(context, "/login/qr/key", {}, signal); const d = object(response.data);
    const key = String(d.qrcode || d.key || ""); if (!key) throw new Error("API 未返回二维码 key，请检查接口版本");
    const image = object((await kugouRequest(context, "/login/qr/create", { key, qrimg: true }, signal)).data).base64;
    if (typeof image !== "string" || !image.startsWith("data:image/")) throw new Error("API 未返回二维码图片");
    if (valid()) setQr({ context, key, image, owner });
  });
  const play = (track: KugouTrack, collection = [track]) => run(async (_signal, valid) => {
    const result = await getMusicControlBridge()?.playPlaylist(collection, track.id);
    if (!result?.ok) throw new Error(result?.message || "播放器尚未就绪");
    if (valid()) setStatus(`已载入《${track.title}》，若被浏览器拦截请点播放`);
  });
  const current = player.currentTrack?.kugou && player.currentTrack.listenScope?.accountId === account && player.currentTrack.listenScope?.characterId === cfg.characterId ? player.currentTrack as KugouTrack : null;
  const lyrics = uniqueLyricCredits(current ? parseListenLyrics(current.lyrics) : []);
  const translation = player.lyricTranslation;
  const translatedLyric = (text: string) => {
    const zh = translation.lines[text];
    return translation.mode === "original" || !zh || zh === text ? text : translation.mode === "chinese" ? zh : `${text}\n${zh}`;
  };
  const activeLyric = current ? lyricWindow(current, player.currentTime).current : "";
  if (!account || !ready) return <div className="lt-panel"><p>{status || "正在准备独立听歌空间…"}</p></div>;
  if (settings || settingsOnly) return <section className="lt-panel lt-settings">
    <header><div><span className="lt-eyebrow">LISTEN TOGETHER</span><h2>一起听 · 设置</h2></div>{!settingsOnly && <button aria-label="返回音乐" onClick={() => { setSettings(false); setQr(null); }}><ArrowLeft size={18} /></button>}</header>
    <label>酷狗 API 地址<input placeholder="https://你的酷狗API地址" value={cfg.baseUrl} onChange={e => { ++task.current; controller.current?.abort(); setBusy(false); setQr(null); setCfg({ ...cfg, baseUrl: e.target.value }); }} /></label>
    <p className="lt-muted">兼容 MakcRe/KuGouMusicApi，服务需允许跨域 POST。凭据仅发送到此地址。</p>
    <label>一起听的角色<select value={cfg.characterId} onChange={e => { ++task.current; controller.current?.abort(); setQr(null); setSelectedPlaylist(null); setTracks([]); setPlaylists([]); setCfg({ ...cfg, characterId: e.target.value }); }}><option value="">请选择角色</option>{chars.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}</select></label>
    <div className="lt-session-mode"><span>{cfg.together ? "双人一起听已开启" : "当前为单独听歌"}</span><ListenInviteButton characterId={cfg.characterId} /></div>
    <label className="lt-check"><input type="checkbox" checked={player.floatEnabled} onChange={event => player.setFloatEnabled(event.target.checked)} />显示音乐悬浮球／悬浮条（关闭后不再随切歌出现）</label>
    <button className="lt-primary" disabled={busy || !cfg.characterId} onClick={() => void save()}>保存设置</button>
    {(["user", "character"] as const).map(owner => {
      const identity = owner === "user" ? "user" : `character:${cfg.characterId}`; const credential = data?.credentials.find(c => c.owner === identity);
      return <article className="lt-account" key={owner}><h3>{owner === "user" ? "我的酷狗主号 · VIP 音源" : "角色独立酷狗号"}</h3><p>{owner === "user" ? "读取真实歌单、推荐、搜索与完整音频。" : "只维护自己的红心、专属歌单与独立推荐。"}</p><span>{credential ? `已登录 · ${credential.nickname}` : "尚未登录"}</span><div className="lt-actions"><button disabled={busy || !!qr || !cfg.baseUrl || !cfg.characterId} onClick={() => void login(owner)}>{credential ? "重新扫码" : "扫码登录"}</button>{credential && <button onClick={() => void run(async () => { await listenDb.credentials.delete(credential.id); setStatus("已清除该身份的登录凭据"); })}>退出此账号</button>}</div></article>;
    })}
    {qr && <div className="lt-qr"><strong>{qr.owner === "user" ? "用户主号" : "角色独立号"}扫码</strong><Image unoptimized src={qr.image} width={190} height={190} alt="酷狗登录二维码" /><button onClick={() => setQr(null)}>取消扫码</button></div>}
    <label>听歌笔记模型<select value={cfg.noteApiId} onChange={e => setCfg({ ...cfg, noteApiId: e.target.value })}><option value="">使用角色聊天模型生成歌词笔记</option><option value="__disabled__">不调用模型，仅缓存歌词与歌曲信息</option>{apis.map(api => <option value={api.id} key={api.id}>{api.name || api.defaultModel} · {api.provider}</option>)}</select></label>
    <label>模型音频能力<select value={cfg.audioMode} onChange={e => setCfg({ ...cfg, audioMode: e.target.value as KugouSettings["audioMode"] })}><option value="off">仅根据完整歌词生成笔记</option><option value="gemini">Gemini 原生完整音频理解</option><option value="openai">OpenAI 兼容 input_audio（需模型支持）</option></select></label>
    <p className="lt-muted">首次播放时后台分析整首音频（单独听同样保留独立笔记）；不支持音频、下载失败或超限时降级歌词分析。缓存按账号、角色和歌曲隔离，重播复用。</p>
    <div className="lt-actions"><button onClick={() => void run(async () => { saveInternalCapabilities(loadInternalCapabilities().map(c => c.id === LISTEN_CAPABILITY_ID ? { ...c, enabled: !getInternalCapability(LISTEN_CAPABILITY_ID)?.enabled } : c)); setStatus(getInternalCapability(LISTEN_CAPABILITY_ID)?.enabled ? "角色音乐工具已启用" : "角色音乐工具已关闭"); })}>切换角色音乐工具</button><button disabled={!cfg.characterId} onClick={() => void run(async () => { const config = await loadHeartbeatConfig(account); await saveHeartbeatConfig(account, { ...config, enabled: true }); await saveHeartbeatRole(account, cfg.characterId, { enabled: true, listenTogether: true }); setStatus("心跳节拍互动已启用，遵守心跳冷却、安静时段和额度设置"); })}>启用心跳节拍互动</button></div>
    <p role="status" className="lt-status">{status}</p>
  </section>;
  return <section className="lt-panel">
    <header><div><span className="lt-eyebrow">A SONG, TWO HEARTS</span><h2><Headphones size={22} />一起听</h2><p className="lt-muted">{chars.find(c => c.id === cfg.characterId)?.name || "选择一位角色"} · {cfg.together ? "双人一起听 · 共享此刻" : "单独听歌"}</p><ListenInviteButton characterId={cfg.characterId} /></div><button aria-label="一起听设置" onClick={() => setSettings(true)}><Settings size={19} /></button></header>
    <div className="lt-stats"><div><Clock size={15} /><span>今日一起听</span><strong>{hours(visibleStats?.find(s => s.day === localListenDay(Date.now()))?.ms || 0)}</strong></div><div><Music2 size={15} /><span>累计陪伴</span><strong>{hours(visibleStats?.find(s => s.day === "total")?.ms || 0)}</strong></div></div>
    {current && <article className="lt-now"><ListenCompanions track={current} /><span className="lt-eyebrow">{player.isPlaying ? "NOW PLAYING" : "PAUSED"}</span><div className="lt-now-heading"><div className="lt-vinyl"><MusicArtwork src={current.coverUrl} alt={`${current.title}封面`} className="lt-now-cover" /></div><div className="lt-now-info"><h3>{current.title}</h3><p>{current.artist}</p></div></div><div className="lt-live-lyric">{translatedLyric(activeLyric) || "让音乐慢慢流淌"}</div><input aria-label="共享播放进度" type="range" min={0} max={player.duration || current.duration || 1} step={0.1} value={player.currentTime} onChange={e => player.seek(Number(e.target.value))} /><div className="lt-transport"><span>{time(player.currentTime)} / {time(player.duration || current.duration)}</span><button onClick={player.prev} aria-label="上一首">‹</button><button className="lt-primary" onClick={player.togglePlay}>{player.isPlaying ? "暂停" : "播放"}</button><button onClick={player.next} aria-label="下一首">›</button><button onClick={() => player.setPlayMode(player.playMode === "sequence" ? "shuffle" : player.playMode === "shuffle" ? "repeat-one" : "sequence")}>{player.playMode === "repeat-one" ? "单曲循环" : player.playMode === "shuffle" ? "随机播放" : "顺序播放"}</button></div>
      <ListenQuickActions track={current} />
      <div className="lt-translation-controls"><label>歌词显示<select aria-label="歌词显示模式" value={translation.mode} onChange={event => translation.setMode(event.target.value as typeof translation.mode)}><option value="original">原文</option><option value="bilingual">双语对照</option><option value="chinese">中文翻译</option></select></label><small role="status">{translation.status}</small></div>
      <details><summary>完整歌词 · 长按引用</summary><div className="lt-lyrics">{lyrics.length ? lyrics.map((line, i) => <button key={`${line.at}:${i}`} className={line.text === activeLyric ? "active" : ""} onPointerDown={() => { hold.current = setTimeout(() => quoteListenLyric(scope, current, line.text, line.at), 550); }} onPointerUp={() => { if (hold.current) clearTimeout(hold.current); }} onPointerCancel={() => { if (hold.current) clearTimeout(hold.current); }} onPointerLeave={() => { if (hold.current) clearTimeout(hold.current); }} onContextMenu={e => { e.preventDefault(); quoteListenLyric(scope, current, line.text, line.at); }} onKeyDown={e => { if (e.key === "Enter") quoteListenLyric(scope, current, line.text, line.at); }}>{translatedLyric(line.text)}</button>) : <p>暂无可对齐歌词，播放仍可继续。</p>}</div></details>
      <details><summary><Heart size={14} />收藏到角色歌单</summary><input aria-label="角色歌单名称" value={playlistName} onChange={e => setPlaylistName(e.target.value)} /><textarea placeholder="角色本地收藏备注" value={remark} onChange={e => setRemark(e.target.value)} /><div className="lt-actions">{[false, true].map(favorite => <button key={String(favorite)} disabled={busy} onClick={() => void run(async () => { const row = await saveCharacterMusic(scope, current, remark, playlistName, favorite); setStatus(row.remote === "synced" ? "已同步角色酷狗账号和本地备注" : "本地备注已保留，远端待同步；可点击重试"); })}>{favorite ? "收藏红心" : "收藏 / 重试同步"}</button>)}</div></details>
    </article>}
    <nav className="lt-tabs">{([["user", "我的酷狗歌单"], ["character", "角色账号与歌单"], ["search", "搜索歌曲"], ["daily", "每日推荐"], ["notes", "听歌笔记库"]] as [View, string][]).map(([id, title]) => <button key={id} data-active={view === id} onClick={() => switchView(id)}>{title}</button>)}</nav>
    {!cfg.baseUrl && <p>先在设置中连接酷狗 API，并分别扫码登录两套账号。</p>}
    {view === "search" && <form className="lt-search" onSubmit={e => { e.preventDefault(); void run(async (signal, valid) => { const results = await searchKugou(scope, query, signal); if (valid()) { setTracks(results); setStatus(results.length ? `找到 ${results.length} 首` : "未找到歌曲"); } }); }}><input aria-label="搜索歌曲或歌手" placeholder="想和你听哪一首？" value={query} onChange={e => setQuery(e.target.value)} /><button aria-label="搜索" disabled={busy}><Search size={18} /></button></form>}
    {!selectedPlaylist && (view === "user" || view === "character") && <div className="lt-actions"><button disabled={busy} onClick={() => void load(view === "user" ? "user" : "character")}><RefreshCw size={14} />读取{view === "user" ? "我的" : "角色"}酷狗歌单</button>{view === "character" && <button disabled={busy} onClick={() => void load("character", true)}>刷角色独立推荐</button>}</div>}
    {view === "daily" && <div className="lt-actions">
      <button disabled={busy} onClick={() => void showDaily()}>{chars.find(c => c.id === cfg.characterId)?.name || "角色"}的每日 20 首</button>
      <button disabled={busy} onClick={() => void load("user", true)}>查看主号每日推荐</button>
    </div>}
    <p role="status" className="lt-status">{busy ? "正在连接音乐…" : status}</p>
    {!selectedPlaylist && !!playlists.length && <section className="lt-playlists"><h3>歌单 <small>{playlists.length}</small></h3><div className="lt-playlist-rail">{playlists.map(list => <button className="lt-playlist-card" key={list.id} disabled={busy} onClick={() => void run(async (signal, valid) => { const rows = await kugouPlaylistTracks(scope, view === "user" ? "user" : "character", list.id, signal); if (valid()) { setTracks(rows); setSelectedPlaylist(list); setStatus(""); } })}><MusicArtwork src={list.coverUrl} alt={`${list.name}封面`} className="lt-playlist-cover" /><strong>{list.name}</strong><small>{list.count} 首{list.favorite ? " · 红心" : ""}</small></button>)}</div></section>}
    {selectedPlaylist && <section className="lt-playlist-detail"><button className="lt-detail-back" onClick={() => { setSelectedPlaylist(null); setTracks([]); setStatus(""); }}><ArrowLeft size={16} />返回歌单</button><div className="lt-detail-hero"><MusicArtwork src={selectedPlaylist.coverUrl || tracks[0]?.coverUrl} alt={`${selectedPlaylist.name}封面`} className="lt-detail-cover" /><div><span className="lt-eyebrow">PLAYLIST</span><h3>{selectedPlaylist.name}</h3><p>{tracks.length} 首歌曲</p></div></div><button className="lt-primary lt-play-all" disabled={busy || !tracks.length} onClick={() => void play(tracks[0], tracks)}><Play size={16} fill="currentColor" />播放全部</button><h3 className="lt-track-heading">歌曲 <small>{tracks.length}</small></h3></section>}
    {tracks.map((track, index) => <div className="lt-list" key={track.id}><button className="lt-song" disabled={busy} onClick={() => void play(track, tracks)}><MusicArtwork src={track.coverUrl} alt={`${track.title}封面`} className="lt-track-cover" /><span><strong>{track.title}</strong><small>{track.artist} · {time(track.duration)}</small>{view === "daily" && reasons[index] && <small style={{ whiteSpace: "normal", lineHeight: 1.5 }}>{reasons[index]}</small>}</span></button><button aria-label={`将${track.title}加入共享队列`} title="加入共享队列" onClick={() => void getMusicControlBridge()?.addToQueue([track])}>＋</button></div>)}
    {view === "character" && !selectedPlaylist && <><h3>角色本地收藏与备注</h3>{data?.local.map(row => <article className="lt-note" key={row.id}><button onClick={() => void play(row.track as KugouTrack)}>{row.track.title}</button><small>{row.remote === "synced" ? "酷狗已同步" : "酷狗待同步，本地已保存"}</small><p>{row.remark || "暂无备注"}</p>{row.remote === "pending" && <button disabled={busy} onClick={() => void run(async () => { const saved = await saveCharacterMusic(scope, row.track as KugouTrack, row.remark, row.playlistName || "一起听收藏", row.favorite); setStatus(saved.remote === "synced" ? "角色歌单已同步" : "酷狗仍不可用，已保留本地备注"); })}>重试同步</button>}</article>)}</>}
    {view === "notes" && <><p className="lt-muted"><BookOpen size={14} />独立存储，不占用日常长期记忆与游戏记忆。</p>{!data?.notes.length && <p>首次播放新歌后，会在这里留下笔记。</p>}{data?.notes.map(note => <article className="lt-note" key={note.id}><h3>{note.track.title}</h3><small>{note.source === "audio" ? "完整音频理解" : note.source === "lyrics" ? "完整歌词分析" : "歌曲信息兜底"}</small><p>{note.mood}</p><p>{note.impression}</p><div className="lt-chips">{note.sections.map((s, i) => <span key={i}>{time(s.at)} {s.kind === "chorus" ? "副歌" : s.kind === "intro" ? "前奏" : "间奏"}</span>)}</div><button onClick={() => void listenDb.notes.update(note.id, { favorite: !note.favorite }).then(listenChanged)}>{note.favorite ? "♥ 最喜欢" : "♡ 设为喜欢"}</button></article>)}</>}
    {!!visibleStats?.filter(s => s.day.startsWith("track:")).length && <details><summary>{view === "user" ? "主号共同听歌足迹" : "角色共同听歌足迹"}</summary><p>本机记录真实播放时长，并向双方酷狗账号提交播放记录与时长；官方累计分钟数以酷狗实际入账为准。{pendingHistory ? `待同步 ${pendingHistory} 条，联网后自动重试。` : ""}</p>{syncErrors?.map((error, index) => <p role="status" key={index}>{error}</p>)}{visibleStats!.filter(s => s.day.startsWith("track:")).map(row => <p key={row.id}>{row.title} · 播放 {row.plays} 次 · 单曲循环 {row.loops} 次 · {hours(row.ms)}</p>)}</details>}
  </section>;
}
