"use client";
import { useEffect, useState } from "react";
import type { MusicTrack } from "@/lib/music-storage";
import { loadActiveAccountId } from "@/lib/account-client";
import { loadListenSettings } from "@/lib/listen-together/storage";
import { translateMusicLyrics } from "@/lib/listen-together/translation";

export type LyricMode = "original" | "bilingual" | "chinese";
export function useLyricTranslation(track: MusicTrack | null) {
  const [mode, setMode] = useState<LyricMode>("original");
  const [result, setResult] = useState<{ account: string; id: string; original: string; lines: Record<string, string> } | null>(null);
  const [status, setStatus] = useState("");
  const account = loadActiveAccountId();
  const enabled = mode !== "original";
  useEffect(() => {
    if (!enabled || !track || !account) { setStatus(""); return; }
    const controller = new AbortController(); let alive = true;
    const cancel = () => { alive = false; controller.abort(); setResult(null); setMode("original"); setStatus(""); };
    window.addEventListener("active-account-changed", cancel);
    setStatus("正在翻译，原文仍可正常查看…");
    void (async () => {
      const cfg = await loadListenSettings(account);
      const lines = await translateMusicLyrics({ accountId: account, characterId: track.listenScope?.characterId || cfg.characterId }, track, controller.signal);
      if (alive) { setResult({ account, id: track.id, original: track.lyrics || "", lines }); setStatus(""); }
    })().catch(error => { if (alive) setStatus(error instanceof Error ? error.message : "翻译失败，已保留原文"); });
    return () => { alive = false; controller.abort(); window.removeEventListener("active-account-changed", cancel); };
  }, [enabled, track, account]); // Same song's progress updates never translate again.
  const lines = result?.account === account && result.id === track?.id && result.original === (track?.lyrics || "") ? result.lines : {};
  return { mode, setMode, lines, status };
}
