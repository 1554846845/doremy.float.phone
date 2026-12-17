"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { MusicTrack } from "@/lib/music-storage";
import { loadActiveAccountId } from "@/lib/account-client";
import { loadListenSettings } from "@/lib/listen-together/storage";
import { translateMusicLyrics } from "@/lib/listen-together/translation";

export type LyricMode = "original" | "bilingual" | "chinese";
const EMPTY_LINES: Record<string, string> = {};
const preferenceKey = "ai_phone_lyric_mode_v1";
function readMode(): LyricMode | null {
  try { const value = localStorage.getItem(preferenceKey); return value === "original" || value === "bilingual" || value === "chinese" ? value : null; } catch { return null; }
}
export function useLyricTranslation(track: MusicTrack | null) {
  const [preference, setModeState] = useState<LyricMode | null>(readMode);
  const setMode = useCallback((value: LyricMode) => {
    setModeState(value);
    try { localStorage.setItem(preferenceKey, value); } catch { /* keep preference for this session */ }
    window.dispatchEvent(new Event("music-lyric-mode-changed"));
  }, []);
  useEffect(() => {
    const refresh = () => setModeState(readMode());
    window.addEventListener("music-lyric-mode-changed", refresh); window.addEventListener("storage", refresh);
    return () => { window.removeEventListener("music-lyric-mode-changed", refresh); window.removeEventListener("storage", refresh); };
  }, []);
  const [result, setResult] = useState<{ account: string; id: string; original: string; lines: Record<string, string> } | null>(null);
  const [status, setStatus] = useState("");
  const account = loadActiveAccountId();
  const mode = track?.kugou && !preference ? "bilingual" : preference || "original";
  const enabled = mode !== "original" && !track?.kugou;
  useEffect(() => {
    if (!enabled || !track || !account) { setStatus(""); return; }
    const controller = new AbortController(); let alive = true;
    const cancel = () => { alive = false; controller.abort(); setResult(null); setStatus(""); };
    window.addEventListener("active-account-changed", cancel);
    setStatus("正在翻译，原文仍可正常查看…");
    void (async () => {
      const cfg = await loadListenSettings(account);
      const lines = await translateMusicLyrics({ accountId: account, characterId: track.listenScope?.characterId || cfg.characterId }, track, controller.signal);
      if (alive) { setResult({ account, id: track.id, original: track.lyrics || "", lines }); setStatus(""); }
    })().catch(error => { if (alive) setStatus(error instanceof Error ? error.message : "翻译失败，已保留原文"); });
    return () => { alive = false; controller.abort(); window.removeEventListener("active-account-changed", cancel); };
  }, [enabled, track, account]); // Same song's progress updates never translate again.
  const lines = track?.kugou ? track.officialTranslations || EMPTY_LINES : result?.account === account && result.id === track?.id && result.original === (track?.lyrics || "") ? result.lines : EMPTY_LINES;
  return useMemo(() => ({ mode, setMode, lines, status }), [mode, setMode, lines, status]);
}
