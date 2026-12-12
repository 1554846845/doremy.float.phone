"use client";
import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { loadActiveAccountId } from "../account-client";
import { LISTEN_UPDATED, listCharacterMusic, listNotes, loadListenSettings } from "./storage";
import { LISTEN_SNAPSHOT, getListenSnapshot } from "./runtime";
import { lyricWindow } from "./core";
import { scopeKey } from "./core";
import { listenDb } from "./storage";

export function useListenWidget() {
  const [account, setAccount] = useState(() => loadActiveAccountId());
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const refresh = () => { setAccount(loadActiveAccountId()); setRevision(r => r + 1); };
    window.addEventListener(LISTEN_SNAPSHOT, refresh); window.addEventListener(LISTEN_UPDATED, refresh); window.addEventListener("active-account-changed", refresh);
    return () => { window.removeEventListener(LISTEN_SNAPSHOT, refresh); window.removeEventListener(LISTEN_UPDATED, refresh); window.removeEventListener("active-account-changed", refresh); };
  }, []);
  const stored = useLiveQuery(async () => {
    if (!account) return null;
    try {
    const cfg = await loadListenSettings(account); if (!cfg.characterId) return null;
    const scope = { accountId: account, characterId: cfg.characterId };
    const [notes, songs, pick] = await Promise.all([listNotes(scope), listCharacterMusic(scope), listenDb.picks.get(scopeKey(scope))]);
    const latest = songs.sort((a, b) => b.at - a.at)[0]?.track;
    const favorite = notes.filter(n => n.favorite).sort((a, b) => b.createdAt - a.createdAt)[0]?.track;
    const recent = notes.sort((a, b) => (Date.parse(b.track.lastPlayedAt || "") || b.createdAt) - (Date.parse(a.track.lastPlayedAt || "") || a.createdAt))[0]?.track;
    return { scope, track: favorite || pick?.track || latest || recent || null };
    } catch { return null; }
  }, [account]);
  void revision;
  const live = getListenSnapshot(stored?.scope.characterId);
  return { track: stored?.scope.accountId === loadActiveAccountId() ? stored.track : null, lyric: live?.playing && live.track ? lyricWindow(live.track, live.seconds).current : "", words: live?.latestWords || "", active: !!live };
}
