"use client";
import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { MusicArtwork } from "./music-artwork";
import { loadCharacters } from "@/lib/character-storage";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { loadActiveAccountId } from "@/lib/account-client";
import { loadListenStats } from "@/lib/listen-together/storage";
import { addUserKugouSong, kugouContext, kugouPlaylists, type KugouPlaylist } from "@/lib/listen-together/kugou";
import type { KugouTrack } from "@/lib/listen-together/core";
import { createDiaryEntry, loadDiaryEntries, updateDiaryEntry } from "@/lib/diary-entry-storage";
import type { DiaryEntry } from "@/lib/diary-entry-types";

export function ListenCompanions({ track }: { track: KugouTrack }) {
  const scope = track.listenScope!;
  const role = loadCharacters().find(c => c.id === scope.characterId);
  const user = resolveUserIdentity(scope.characterId, "chat");
  const stats = useLiveQuery(async () => {
    if (loadActiveAccountId() !== scope.accountId) return null;
    const rows = await loadListenStats(scope);
    return { key: JSON.stringify(scope), ms: rows.find(row => row.day === "total")?.ms || 0 };
  }, [scope.accountId, scope.characterId]);
  const ms = stats?.key === JSON.stringify(scope) ? stats.ms : 0;
  return <div className="lt-companions"><div className="lt-companion-faces"><MusicArtwork avatar src={user?.avatarUrl} alt={user?.name || "我"} /><MusicArtwork avatar src={role?.avatar} alt={role?.name || "角色"} /></div><span>我和{role?.name || "你"}</span><small>累计一起听了 {Math.floor(ms / 3600000)} 小时 {Math.floor(ms / 60000) % 60} 分钟</small></div>;
}

export function ListenQuickActions({ track }: { track: KugouTrack }) {
  const [picker, setPicker] = useState<"playlist" | "diary" | null>(null);
  const [lists, setLists] = useState<KugouPlaylist[]>([]);
  const [entries, setEntries] = useState<DiaryEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const generation = useRef(0);
  const scope = track.listenScope!;
  useEffect(() => {
    const requests = generation;
    const reset = () => { requests.current++; setPicker(null); setStatus(""); setBusy(false); };
    reset(); window.addEventListener("active-account-changed", reset);
    return () => { requests.current++; window.removeEventListener("active-account-changed", reset); };
  }, [track.id, scope.accountId, scope.characterId]);
  const run = async (work: (valid: () => boolean) => Promise<void>) => {
    const id = ++generation.current;
    const valid = () => id === generation.current && loadActiveAccountId() === scope.accountId;
    if (!valid()) return;
    setBusy(true); setStatus("");
    try { await work(valid); } catch (error) { if (valid()) setStatus(error instanceof Error ? error.message : "保存失败，请重试"); }
    finally { if (valid()) setBusy(false); }
  };
  const openLists = () => run(async valid => {
    const ctx = await kugouContext(scope, "user");
    const rows = await kugouPlaylists(scope, "user");
    if (valid()) { setLists(rows.filter(row => row.createUser === ctx.credential!.userid)); setPicker("playlist"); }
  });
  const saveDiary = (entry?: DiaryEntry) => run(async valid => {
    if (!valid()) return;
    if (entry) {
      if (entry.characterId !== scope.characterId || !updateDiaryEntry(entry.id, { music: track })) throw new Error("这篇日记已变更，请重新选择");
    } else {
      const role = loadCharacters().find(c => c.id === scope.characterId);
      createDiaryEntry({ characterId: scope.characterId, characterName: role?.name || "角色", title: `一起听 · ${track.title}`, body: `此刻的配乐：${track.title} — ${track.artist}`, blocks: [], music: track });
    }
    setPicker(null); setStatus("已保存日记配乐，可在日记中点击播放");
  });
  return <div className="lt-quick-actions">
    <div className="lt-quick-buttons"><button disabled={busy} onClick={() => void openLists()}>＋ 存入我的歌单</button><button disabled={busy} onClick={() => { setEntries(loadDiaryEntries().filter(entry => entry.characterId === scope.characterId)); setPicker("diary"); }}>♫ 存到日记</button></div>
    {picker && <section className="lt-save-picker" aria-label={picker === "playlist" ? "选择我的酷狗歌单" : "选择日记配乐"}><div className="lt-picker-heading"><strong>{picker === "playlist" ? "选择我的酷狗歌单" : "设为日记配乐"}</strong><button aria-label="关闭选择" disabled={busy} onClick={() => setPicker(null)}>×</button></div><div className="lt-picker-options">
      {picker === "playlist" ? lists.length ? lists.map(list => <button disabled={busy} key={list.id} onClick={() => void run(async valid => { await addUserKugouSong(scope, track, list.id); if (valid()) { setPicker(null); setStatus(`已存入「${list.name}」`); } })}>{list.name}<small>{list.count} 首</small></button>) : <p>当前主号没有可写入的自建歌单，请先在酷狗创建歌单。</p> : <><button disabled={busy} onClick={() => void saveDiary()}>＋ 新建一篇音乐日记</button>{entries.map(entry => <button disabled={busy} key={entry.id} onClick={() => void saveDiary(entry)}>{entry.title}<small>{entry.dateLabel}{entry.music ? " · 替换现有配乐" : ""}</small></button>)}</>}
    </div></section>}
    <small role="status">{busy ? "正在处理…" : status}</small>
  </div>;
}
