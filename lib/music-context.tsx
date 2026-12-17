// lib/music-context.tsx — Global music playback state & <audio> management
"use client";

import { createMusicAudio, setMusicSource, type MusicAudio } from "./native-music";
import { createContext, useContext, useState, useRef, useCallback, useEffect, useMemo, type ReactNode } from "react";
import type { MusicTrack } from "./music-storage";
import { getAudioBlob, markTrackPlayed } from "./music-storage";
import { findPlayableMatch, getNeteaseLyrics, getNeteasePlayInfo, getNeteaseSongDetail } from "./music-service";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { loadActiveAccountId } from "./account-client";
import { resolveKugouAudio } from "./listen-together/kugou";
import { ensureListenNote } from "./listen-together/notes";
import { loadListenSettings, assertAccount, LISTEN_UPDATED } from "./listen-together/storage";
import { claimListenPlayer, releaseListenPlayer, useListenRuntime, recordListenLoop } from "./listen-together/player";
import type { KugouTrack } from "./listen-together/core";
import { registerMusicControlBridge } from "./music-control-bridge";
import { adjacentMusicIndex, playlistQueue, MAX_MUSIC_QUEUE } from "./music-queue";
import { useLyricTranslation } from "./music-lyric-translation";
import { loadMusicFloatEnabled, saveMusicFloatEnabled, MUSIC_FLOAT_CHANGED } from "./music-float-settings";

// ── Types ──

export type PlayMode = "sequence" | "shuffle" | "repeat-one";

export type MusicState = {
    lyricTranslation: ReturnType<typeof useLyricTranslation>;
    currentTrack: MusicTrack | null;
    isPlaying: boolean;
    currentTime: number;
    duration: number;
    playMode: PlayMode;
    queue: MusicTrack[];
    volume: number;
    showFullPlayer: boolean;
    floatDismissed: boolean;
    floatEnabled: boolean;
};

export type MusicActions = {
    playTrack: (track: MusicTrack) => void;
    playUrl: (url: string, track: MusicTrack) => void; // play from URL (online streams)
    pause: () => void;
    resume: () => void;
    togglePlay: () => void;
    next: () => void;
    prev: () => void;
    seek: (time: number) => void;
    setPlayMode: (mode: PlayMode) => void;
    setQueue: (tracks: MusicTrack[]) => void;
    removeFromQueue: (trackId: string) => void;
    setVolume: (vol: number) => void;
    stop: () => void;
    dismissFloat: () => void;
    setFloatEnabled: (enabled: boolean) => void;
    openFullPlayer: () => void;
    closeFullPlayer: () => void;
};

type MusicContextValue = MusicState & MusicActions;
export type MusicControlsValue = Omit<MusicContextValue, "currentTime">;

const MusicContext = createContext<MusicContextValue | null>(null);
const MusicControlsContext = createContext<MusicControlsValue | null>(null);

export function useMusicPlayer(): MusicContextValue {
    const ctx = useContext(MusicContext);
    if (!ctx) throw new Error("useMusicPlayer must be used within <MusicProvider>");
    return ctx;
}

// Optional: use in components that may render outside provider
export function useMusicPlayerOptional(): MusicContextValue | null {
    return useContext(MusicContext);
}

export function useMusicControls(): MusicControlsValue {
    const ctx = useContext(MusicControlsContext);
    if (!ctx) throw new Error("useMusicControls must be used within <MusicProvider>");
    return ctx;
}

export function useMusicControlsOptional(): MusicControlsValue | null {
    return useContext(MusicControlsContext);
}

// ── Queue persistence ──

const QUEUE_STORAGE_KEY = "ai_phone_music_queue_v1";
registerKvMigration(QUEUE_STORAGE_KEY);
const QUEUE_MAX_SIZE = MAX_MUSIC_QUEUE;
const playbackKey = (account: string) => `ai_phone_listen_playback_v1:${account}`;
function readPlayback() {
    try {
        const account = loadActiveAccountId();
        const key = playbackKey(account);
        const saved = JSON.parse(localStorage.getItem(key) || "null");
        const position = JSON.parse(localStorage.getItem(key + ":position") || "null");
        if (saved && position && position.id === saved.track?.id && position.stamp === saved.stamp) saved.seconds = position.seconds;
        const valid = (t: MusicTrack) => t?.kugou && t.listenScope?.accountId === account && typeof t.id === "string";
        if (!saved || !valid(saved.track) || !Array.isArray(saved.queue)) return null;
        return { track: saved.track as MusicTrack, queue: saved.queue.filter(valid).slice(0, MAX_MUSIC_QUEUE) as MusicTrack[],
            seconds: Number.isFinite(saved.seconds) ? Math.max(0, saved.seconds) : 0,
            mode: (["sequence", "shuffle", "repeat-one"].includes(saved.mode) ? saved.mode : "sequence") as PlayMode };
    } catch { return null; }
}

function loadPersistedQueue(): MusicTrack[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(QUEUE_STORAGE_KEY);
        if (!raw) return [];
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr.filter(t => !t.kugou).slice(0, 200) : [];
    } catch { return []; }
}

function persistQueue(q: MusicTrack[]): void {
    try { kvSet(QUEUE_STORAGE_KEY, JSON.stringify(q.filter(t => !t.kugou).slice(0, 200))); } catch { /* ignore */ }
}

// ── Provider ──

export function MusicProvider({ children }: { children: ReactNode }) {
    const [restored] = useState(readPlayback);
    const audioRef = useRef<MusicAudio | null>(null);
    const resumePosition = useRef<{ generation: number; seconds: number } | null>(null);
    const blobUrlRef = useRef<string | null>(null);
    const pendingAnalysis = useRef<{ track: KugouTrack; url: string; generation: number } | null>(null);
    const loadGeneration = useRef(0);
    const loadAbort = useRef<AbortController | null>(null);
    const loadFailure = useRef("");
    const loadingTrack = useRef(false);
    const kugouBackups = useRef<{ generation: number; retried: boolean; urls: string[]; track: KugouTrack } | null>(null);

    const [currentTrack, setCurrentTrack] = useState<MusicTrack | null>(restored?.track ?? null);
    const lyricTranslation = useLyricTranslation(currentTrack);
    const [isPlaying, setIsPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(restored?.seconds ?? 0);
    const [duration, setDuration] = useState(restored?.track.duration ?? 0);
    const [playMode, setPlayMode] = useState<PlayMode>(restored?.mode ?? "sequence");
    const [queue, setQueueRaw] = useState<MusicTrack[]>(() => restored?.queue ?? loadPersistedQueue());
    const [volume, setVolumeState] = useState(0.8);
    const [showFullPlayer, setShowFullPlayer] = useState(false);
    const [floatDismissed, setFloatDismissed] = useState(false);
    const [floatEnabled, setFloatEnabledState] = useState(loadMusicFloatEnabled);
    const playback = useRef({ queue, currentTrack, playMode, currentTime });
    playback.current = { queue, currentTrack, playMode, currentTime };
    const loader = useRef<(track: MusicTrack, seconds?: number, fresh?: boolean) => Promise<boolean>>(async () => false);
    const setFloatEnabled = useCallback((enabled: boolean) => {
        setFloatEnabledState(enabled); setFloatDismissed(!enabled);
        try { saveMusicFloatEnabled(enabled); } catch { /* Current window still closes immediately if storage is full. */ }
    }, []);
    useEffect(() => {
        const refresh = () => setFloatEnabledState(loadMusicFloatEnabled());
        refresh(); const timer = setTimeout(refresh, 1200);
        window.addEventListener(MUSIC_FLOAT_CHANGED, refresh); window.addEventListener("active-account-changed", refresh); window.addEventListener("storage", refresh);
        return () => { clearTimeout(timer); window.removeEventListener(MUSIC_FLOAT_CHANGED, refresh); window.removeEventListener("active-account-changed", refresh); window.removeEventListener("storage", refresh); };
    }, []);

    // Persist queue on change.
    useEffect(() => {
        persistQueue(queue);
    }, [queue]);

    /** Wrapped setQueue with max size enforcement */
    const setQueue = useCallback((tracks: MusicTrack[]) => {
        setQueueRaw(tracks.slice(0, QUEUE_MAX_SIZE));
    }, []);

    // Initialize audio element once
    useEffect(() => {
        const audio = createMusicAudio();
        audio.volume = 0.8;
        audioRef.current = audio;

        audio.addEventListener("timeupdate", () => {
            setCurrentTime(audio.currentTime);
        });
        audio.addEventListener("loadedmetadata", () => {
            setDuration(audio.duration || 0);
            const position = resumePosition.current;
            if (position?.generation === loadGeneration.current && Number.isFinite(audio.duration)) {
                audio.currentTime = Math.min(position.seconds, Math.max(0, audio.duration - 0.1));
                setCurrentTime(audio.currentTime); resumePosition.current = null;
            }
            const pending = pendingAnalysis.current;
            if (!pending || pending.generation !== loadGeneration.current) return;
            pendingAnalysis.current = null;
            if (!Number.isFinite(audio.duration) || audio.duration <= 0 || (pending.track.duration > 45 && audio.duration + 5 < pending.track.duration * 0.85)) {
                ++loadGeneration.current; loadAbort.current?.abort(); audio.pause(); audio.removeAttribute("src");
                releaseListenPlayer();
                setIsPlaying(false); setCurrentTime(position?.seconds || 0); setDuration(pending.track.duration);
                window.dispatchEvent(new CustomEvent("music-playback-error", { detail: "返回的音频可能仅为试听片段，已停止。请检查主号 VIP 与歌曲版权。" }));
                return;
            }
            const scope = pending.track.listenScope;
            if (scope) void loadListenSettings(scope.accountId).then(cfg => {
                if (pending.generation === loadGeneration.current && cfg.characterId === scope.characterId) return ensureListenNote(scope, pending.track, pending.url);
            }).catch(() => undefined);
        });
        audio.addEventListener("error", () => {
            const backup = kugouBackups.current;
            if (backup && backup.generation === loadGeneration.current) {
                const seconds = resumePosition.current?.seconds ?? (audio.currentTime || playback.current.currentTime);
                if (!backup.urls.length) {
                    audio.removeAttribute("src");
                    setIsPlaying(false);
                    setCurrentTime(seconds);
                    if (!backup.retried) {
                        void loader.current(backup.track, seconds, true);
                        return;
                    }
                    window.dispatchEvent(new CustomEvent("music-playback-error", { detail: "音源连接失败，可点击播放继续" }));
                } else {
                    resumePosition.current = { generation: backup.generation, seconds };
                    const url = backup.urls.shift()!;
                    pendingAnalysis.current = { track: backup.track, url, generation: backup.generation };
                    setMusicSource(audio, url, backup.track);
                    void audio.play().catch(() => undefined);
                    return;
                }
            }
            setIsPlaying(false); audio.pause();
            if (backup?.generation === loadGeneration.current) releaseListenPlayer();
            if (audio.src) window.dispatchEvent(new CustomEvent("music-playback-error", { detail: "音频无法解码或直链已失效，请重新选歌" }));
        });
        audio.addEventListener("ended", () => {
            handleTrackEnd();
        });
        audio.addEventListener("pause", () => setIsPlaying(false));
        audio.addEventListener("play", () => setIsPlaying(true));

        return () => {
            releaseListenPlayer();
            audio.pause();
            audio.src = "";
            if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current);
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const handleTrackEnd = useCallback(() => {
        if (loadingTrack.current) return;
        const { queue: songs, currentTrack: track, playMode: mode } = playback.current;
        if (!track || !songs.length) return;
        const index = songs.findIndex(t => t.id === track.id);
        const nextTrack = mode === "repeat-one" ? track : mode === "shuffle"
            ? songs[adjacentMusicIndex(songs.length, index, mode)] : songs[index + 1];
        if (!nextTrack) return;
        void loader.current(nextTrack).then(ok => {
            if (ok && mode === "repeat-one" && !audioRef.current?.paused) void recordListenLoop(nextTrack).catch(() => undefined);
        });
    }, []);

    const cleanupBlobUrl = useCallback(() => {
        if (blobUrlRef.current) {
            URL.revokeObjectURL(blobUrlRef.current);
            blobUrlRef.current = null;
        }
    }, []);

    const loadAndPlay = useCallback(async (track: MusicTrack, startAt = 0, fresh = false): Promise<boolean> => {
        const generation = ++loadGeneration.current;
        loadAbort.current?.abort();
        const controller = new AbortController(); loadAbort.current = controller;
        loadFailure.current = "";
        kugouBackups.current = null;
        const audio = audioRef.current;
        if (!audio) return false;
        loadingTrack.current = true;
        const current = () => generation === loadGeneration.current && !controller.signal.aborted;
        try {
            let source = "";
            let online = "";
            if (track.kugou) {
                const scope = track.listenScope;
                if (!scope) throw new Error("歌曲缺少账号上下文，请重新选歌");
                assertAccount(scope.accountId);
                const resolved = await resolveKugouAudio(scope, track as KugouTrack, controller.signal, fresh);
                if (!current()) return false;
                await claimListenPlayer(scope, controller.signal);
                if (!current()) return false;
                assertAccount(scope.accountId);
                source = resolved.url; online = source; track = resolved.track;
                kugouBackups.current = { generation, retried: fresh, urls: resolved.urls.slice(1), track: resolved.track };
            } else if (track.id.startsWith("netease_")) {
                const nid = parseInt(track.id.replace("netease_", ""), 10);
                const info = await getNeteasePlayInfo(nid);
                if (!info.url) throw new Error(info.reason || "没有找到可播放的音乐");
                const [detail, lyrics] = await Promise.all([getNeteaseSongDetail(nid).catch(() => null), getNeteaseLyrics(nid).catch(() => "")]);
                source = info.url;
                track = { ...track, title: detail?.name || track.title, artist: detail?.artists || track.artist, coverUrl: detail?.coverUrl || track.coverUrl, lyrics: lyrics || track.lyrics };
            } else {
                const blob = await getAudioBlob(track.id);
                if (!current() || !blob) return false;
                source = URL.createObjectURL(blob);
            }
            if (!current() || !source) return false;
            cleanupBlobUrl(); audio.pause();
            if (!track.kugou) releaseListenPlayer();
            if (source.startsWith("blob:")) blobUrlRef.current = source;
            pendingAnalysis.current = online ? { track: track as KugouTrack, url: online, generation } : null;
            resumePosition.current = { generation, seconds: startAt };
            setMusicSource(audio, source, track);
            const playedAt = new Date().toISOString();
            if (!track.kugou && !track.id.startsWith("netease_")) void markTrackPlayed(track.id, playedAt).catch(() => undefined);
            const nextTrack = { ...track, lastPlayedAt: playedAt };
            playback.current.currentTrack = nextTrack; setCurrentTrack(nextTrack);
            setCurrentTime(startAt); setDuration(track.duration || 0);

            try { await audio.play(); } catch { /* Browser gesture required; resume remains available. */ }
            return current();
        } catch (error) {
            if (current()) {
                if (fresh) releaseListenPlayer();
                loadFailure.current = error instanceof Error ? error.message : "音乐加载失败";
                window.dispatchEvent(new CustomEvent("music-playback-error", { detail: loadFailure.current }));
            }
            return false;
        } finally { if (generation === loadGeneration.current) loadingTrack.current = false; }
    }, [cleanupBlobUrl]);

    loader.current = loadAndPlay;

    const playTrack = useCallback((track: MusicTrack) => {
        setFloatDismissed(false);
        void loadAndPlay(track);
    }, [loadAndPlay]);

    /** Play from a direct URL (for online streaming) */
    const playUrl = useCallback((url: string, track: MusicTrack) => {
        loadingTrack.current = false;
        const audio = audioRef.current;
        if (!audio) return;
        ++loadGeneration.current; loadAbort.current?.abort(); pendingAnalysis.current = null;
        setFloatDismissed(false);
        cleanupBlobUrl();
        audio.pause();
        setMusicSource(audio, url, track);
        setCurrentTrack(track);
        setCurrentTime(0);
        audio.play().catch(() => {});
    }, [cleanupBlobUrl]);

    const pause = useCallback(() => {
        loadingTrack.current = false;
        ++loadGeneration.current; loadAbort.current?.abort();
        releaseListenPlayer();
        audioRef.current?.pause();
    }, []);

    const resume = useCallback(() => {
        const audio = audioRef.current;
        if (currentTrack?.kugou && (!audio?.getAttribute("src") || (typeof HTMLAudioElement !== "undefined" && audio instanceof HTMLAudioElement && audio.error))) {
            void loadAndPlay(currentTrack, playback.current.currentTime); return;
        }
        const generation = loadGeneration.current;
        const controller = new AbortController(); loadAbort.current?.abort(); loadAbort.current = controller;
        if (currentTrack?.kugou && currentTrack.listenScope) {
            if (kugouBackups.current?.track.id === currentTrack.id) kugouBackups.current.generation = generation;
            if (resumePosition.current) resumePosition.current.generation = generation;
            void claimListenPlayer(currentTrack.listenScope, controller.signal).then(() => {
                if (generation === loadGeneration.current) return audio?.play();
            }).catch(error => window.dispatchEvent(new CustomEvent("music-playback-error", { detail: error instanceof Error ? error.message : "播放器忙碌" })));
        } else audio?.play().catch(() => {});
    }, [currentTrack, loadAndPlay]);

    const togglePlay = useCallback(() => {
        const audio = audioRef.current;
        if (!audio) return;
        if (audio.paused) resume();
        else pause();
    }, [resume, pause]);

    const next = useCallback(() => {
        if (queue.length === 0 || !currentTrack) return;
        const idx = queue.findIndex(t => t.id === currentTrack.id);
        let nextIdx: number;
        if (playMode === "shuffle") {
            nextIdx = adjacentMusicIndex(queue.length, idx, "shuffle");
        } else {
            nextIdx = (idx + 1) % queue.length;
        }
        loadAndPlay(queue[nextIdx]);
    }, [queue, currentTrack, playMode, loadAndPlay]);

    const prev = useCallback(() => {
        if (queue.length === 0 || !currentTrack) return;
        const audio = audioRef.current;
        // If more than 3s into the song, restart it
        if (audio && audio.currentTime > 3) {
            audio.currentTime = 0;
            return;
        }
        const idx = queue.findIndex(t => t.id === currentTrack.id);
        let prevIdx: number;
        if (playMode === "shuffle") {
            prevIdx = adjacentMusicIndex(queue.length, idx, "shuffle", -1);
        } else {
            prevIdx = (idx - 1 + queue.length) % queue.length;
        }
        loadAndPlay(queue[prevIdx]);
    }, [queue, currentTrack, playMode, loadAndPlay]);

    const seek = useCallback((time: number) => {
        const audio = audioRef.current;
        const maxDuration = Number.isFinite(audio?.duration) && audio!.duration > 0
            ? audio!.duration
            : duration;
        const clamped = Math.max(0, Math.min(time, maxDuration > 0 ? maxDuration : time));
        setCurrentTime(clamped);
        if (audio?.getAttribute("src")) audio.currentTime = clamped;
    }, [duration]);

    const setVolume = useCallback((vol: number) => {
        const clamped = Math.max(0, Math.min(1, vol));
        setVolumeState(clamped);
        if (audioRef.current) audioRef.current.volume = clamped;
    }, []);

    const stop = useCallback(() => {
        loadingTrack.current = false;
        try {
            const scope = playback.current.currentTrack?.listenScope;
            if (scope?.accountId === loadActiveAccountId()) {
                const key = playbackKey(scope.accountId);
                localStorage.removeItem(key);
                localStorage.removeItem(key + ":position");
            }
        } catch { /* unavailable storage */ }
        releaseListenPlayer();
        ++loadGeneration.current; loadAbort.current?.abort(); pendingAnalysis.current = null;
        const audio = audioRef.current;
        if (audio) {
            audio.pause();
            audio.removeAttribute("src");
        }
        cleanupBlobUrl();
        setCurrentTrack(null);
        setIsPlaying(false);
        setCurrentTime(0);
        setDuration(0);
        setShowFullPlayer(false);
    }, [cleanupBlobUrl]);

    // Store large metadata once per change. Progress updates stay small even for large queues.
    const stamp = useRef(0);
    useEffect(() => {
        const account = loadActiveAccountId();
        if (!currentTrack?.kugou || currentTrack.listenScope?.accountId !== account) return;
        const key = playbackKey(account);
        stamp.current = Date.now();
        const compact = (t: MusicTrack) => ({ ...t, lyrics: undefined, officialTranslations: undefined });
        const snapshot = { track: currentTrack, mode: playMode, stamp: stamp.current, seconds: playback.current.currentTime,
            queue: queue.filter(t => t.kugou && t.listenScope?.accountId === account).map(compact) };
        try { localStorage.setItem(key, JSON.stringify(snapshot)); }
        catch {
            try { localStorage.setItem(key, JSON.stringify({ ...snapshot, track: compact(currentTrack), queue: [compact(currentTrack)] })); }
            catch { /* Storage is disabled or full. */ }
        }
    }, [currentTrack, queue, playMode]);

    const progressSecond = Math.floor(currentTime);
    const notificationInterval = Math.floor(currentTime / 10);
    // Flush the media clock before the page is suspended.
    useEffect(() => {
        const save = () => {
            const account = loadActiveAccountId();
            if (!currentTrack?.kugou || currentTrack.listenScope?.accountId !== account) return;
            const audio = audioRef.current;
            const pending = resumePosition.current;
            const seconds = pending?.generation === loadGeneration.current && (audio?.readyState ?? 0) < 1 ? pending.seconds :
                audio?.getAttribute("src") ? audio.currentTime : playback.current.currentTime;
            try { localStorage.setItem(playbackKey(account) + ":position", JSON.stringify({ id: currentTrack.id, stamp: stamp.current, seconds })); }
            catch { /* optional */ }
        };
        const leaving = (event: PageTransitionEvent) => {
            save();
            if (!event.persisted) releaseListenPlayer();
        };
        save(); window.addEventListener("pagehide", leaving);
        const visibility = () => { if (document.hidden) save(); };
        document.addEventListener("visibilitychange", visibility);
        return () => { window.removeEventListener("pagehide", leaving); document.removeEventListener("visibilitychange", visibility); };
    }, [currentTrack, queue, progressSecond, playMode, isPlaying]);

    useEffect(() => {
        const shell = (window as Window & { AndroidShell?: { updateMusic?: (state: string) => void } }).AndroidShell;
        if (!shell?.updateMusic) return;
        const control = (event: Event) => {
            switch ((event as CustomEvent<string>).detail) {
                case "play": resume(); break;
                case "pause": pause(); break;
                case "next": next(); break;
                case "prev": prev(); break;
                case "stop": stop(); break;
            }
        };
        window.addEventListener("shell-music", control);
        return () => window.removeEventListener("shell-music", control);
    }, [resume, pause, next, prev, stop]);

    useEffect(() => {
        const shell = (window as Window & { AndroidShell?: { updateMusic?: (state: string) => void } }).AndroidShell;
        if (shell && "nativeMusic" in shell) return;
        shell?.updateMusic?.(JSON.stringify(currentTrack ? {
            title: currentTrack.title, artist: currentTrack.artist, playing: isPlaying,
            position: Math.round((audioRef.current?.currentTime || 0) * 1000),
            duration: Math.round(duration * 1000),
        } : {}));
    }, [currentTrack, isPlaying, duration, notificationInterval]);

    useListenRuntime(audioRef, currentTrack, isPlaying, currentTime, duration, stop);
    // Joining a song that already loaded in solo mode must still create its
    // independent listening note. Metadata will not fire again on invitation.
    useEffect(() => {
        let disposed = false;
        const analyseJoinedSong = async () => {
            const scope = currentTrack?.listenScope;
            const audio = audioRef.current;
            if (!currentTrack?.kugou || !scope || !audio || audio.readyState < 1) return;
            const generation = loadGeneration.current;
            const url = audio.currentSrc || audio.src;
            const cfg = await loadListenSettings(scope.accountId);
            if (disposed || generation !== loadGeneration.current || cfg.characterId !== scope.characterId || !/^https?:\/\//.test(url)) return;
            if (!Number.isFinite(audio.duration) || audio.duration <= 0 || (currentTrack.duration > 45 && audio.duration + 5 < currentTrack.duration * 0.85)) return;
            await ensureListenNote(scope, currentTrack as KugouTrack, url);
        };
        const refresh = () => { void analyseJoinedSong().catch(() => undefined); };
        window.addEventListener(LISTEN_UPDATED, refresh);
        refresh();
        return () => { disposed = true; window.removeEventListener(LISTEN_UPDATED, refresh); };
    }, [currentTrack]);
    useEffect(() => {
        let alive = true;
        const clearAccountQueue = () => { if (alive) setQueueRaw(previous => previous.filter(t => !t.kugou)); };
        let playbackAccount = loadActiveAccountId();
        const restoreAccount = () => {
            const nextAccount = loadActiveAccountId();
            if (nextAccount === playbackAccount) return;
            playbackAccount = nextAccount;
            ++loadGeneration.current; loadAbort.current?.abort(); releaseListenPlayer();
            const audio = audioRef.current; if (audio) { audio.pause(); audio.removeAttribute("src"); audio.load(); }
            resumePosition.current = null; pendingAnalysis.current = null; kugouBackups.current = null;
            const saved = readPlayback();
            setCurrentTrack(saved?.track ?? null); setIsPlaying(false); setCurrentTime(saved?.seconds ?? 0);
            setDuration(saved?.track.duration ?? 0); setPlayMode(saved?.mode ?? "sequence");
            setQueueRaw(saved?.queue ?? loadPersistedQueue()); setFloatDismissed(false);
        };
        const refreshRoleQueue = () => {
            const account = loadActiveAccountId();
            if (!account) { clearAccountQueue(); return; }
            void loadListenSettings(account).then(cfg => {
                if (alive && loadActiveAccountId() === account) {
                    setQueueRaw(previous => {
                        const filtered = previous.filter(t => !t.kugou || (t.listenScope?.accountId === account && t.listenScope?.characterId === cfg.characterId));
                        return filtered.length === previous.length ? previous : filtered;
                    });
                    const track = playback.current.currentTrack;
                    if (track?.kugou && (track.listenScope?.accountId !== account || track.listenScope.characterId !== cfg.characterId)) stop();
                }
            }).catch(() => undefined);
        };
        refreshRoleQueue();
        window.addEventListener("active-account-changed", restoreAccount);
        window.addEventListener("listen-together-updated", refreshRoleQueue);
        return () => { alive = false; window.removeEventListener("active-account-changed", restoreAccount); window.removeEventListener("listen-together-updated", refreshRoleQueue); };
    }, [stop]);


    const removeFromQueue = useCallback((trackId: string) => {
        setQueueRaw(prev => {
            const next = prev.filter(t => t.id !== trackId);
            persistQueue(next);
            return next;
        });
    }, []);

    const dismissFloat = useCallback(() => {
        setFloatDismissed(true);
    }, []);

    const openFullPlayer = useCallback(() => { setFloatDismissed(false); setShowFullPlayer(true); }, []);
    const closeFullPlayer = useCallback(() => setShowFullPlayer(false), []);

    const playResolvedTrack = useCallback(async (track: MusicTrack): Promise<{ ok: boolean; message: string; track?: MusicTrack }> => {
        setFloatDismissed(false);
        setQueueRaw(prev => prev.some(item => item.id === track.id) ? prev : [track, ...prev]);

        const ok = await loadAndPlay(track);
        return { ok, message: ok ? `已载入《${track.title}》，播放以播放器状态为准` : loadFailure.current || "点歌已取消或播放器尚未就绪", track: ok ? track : undefined };
    }, [loadAndPlay]);

    const playByQuery = useCallback(async (query: string, artist?: string): Promise<{ ok: boolean; message: string; track?: MusicTrack }> => {
        loadingTrack.current = false;
        const generation = ++loadGeneration.current; loadAbort.current?.abort();
        const found = await findPlayableMatch(query, artist);
        if (generation !== loadGeneration.current) return { ok: false, message: "已取消过期点歌请求" };
        if (!found) return { ok: false, message: "没有找到可播放的音乐" };
        const { result, playUrl: onlineUrl } = found;
        if (result.source === "local" && result.localTrack) {
            return playResolvedTrack(result.localTrack);
        }
        if (result.source === "netease" && result.neteaseResult && onlineUrl) {
            const r = result.neteaseResult;
            const [detail, lyrics] = await Promise.all([
                getNeteaseSongDetail(r.id).catch(() => null),
                getNeteaseLyrics(r.id).catch(() => ""),
            ]);
            if (generation !== loadGeneration.current) return { ok: false, message: "已取消过期点歌请求" };
            const track: MusicTrack = {
                id: `netease_${r.id}`,
                title: detail?.name || r.name,
                artist: detail?.artists || r.artists,
                duration: r.duration / 1000,
                coverUrl: detail?.coverUrl || r.coverUrl,
                lyrics,
                liked: false,
                addedAt: new Date().toISOString(),
            };
            setFloatDismissed(false);
            setQueueRaw(prev => prev.some(item => item.id === track.id) ? prev : [track, ...prev]);
            playUrl(onlineUrl, track);
            return { ok: true, message: `正在播放「${track.title}」`, track };
        }
        return { ok: false, message: "没有找到可播放的音乐" };
    }, [playResolvedTrack, playUrl]);

    const addToQueue = useCallback(async (
        tracksToAdd: MusicTrack[],
        options?: { replace?: boolean; playFirst?: boolean },
    ): Promise<{ ok: boolean; message: string; queue: MusicTrack[] }> => {
        const account = loadActiveAccountId();
        const cfg = tracksToAdd.some(t => t.kugou) ? await loadListenSettings(account).catch(() => null) : null;
        const cleanTracks = tracksToAdd.filter(track => track.id && track.title && (!track.kugou || (cfg && track.listenScope?.accountId === account && track.listenScope.characterId === cfg.characterId)));
        if (tracksToAdd.some(t => t.kugou)) assertAccount(account);
        if (cleanTracks.length === 0) return { ok: false, message: "没有可加入播放列表的歌曲", queue };

        const base = options?.replace ? [] : queue;
        const seen = new Set(base.map(track => track.id));
        const merged = [...base];
        for (const track of cleanTracks) {
            if (seen.has(track.id)) continue;
            seen.add(track.id);
            merged.push(track);
        }
        const nextQueue = merged.slice(0, QUEUE_MAX_SIZE);
        setQueueRaw(previous => {
            const base = options?.replace ? [] : previous;
            const ids = new Set(base.map(t => t.id));
            return [...base, ...cleanTracks.filter(t => { if (ids.has(t.id)) return false; ids.add(t.id); return true; })].slice(0, QUEUE_MAX_SIZE);
        });

        if (options?.playFirst) {
            await playResolvedTrack(cleanTracks[0]);
        }

        return {
            ok: true,
            message: options?.replace ? `已替换播放列表，共 ${cleanTracks.length} 首` : `已加入播放列表，共 ${cleanTracks.length} 首`,
            queue: nextQueue.length > 0 ? nextQueue : cleanTracks,
        };
    }, [playResolvedTrack, queue]);

    const playPlaylist = useCallback(async (tracks: MusicTrack[], startId: string) => {
        const generation = ++loadGeneration.current; loadAbort.current?.abort();
        loadingTrack.current = true;
        try {
            const account = loadActiveAccountId();
            const songs = playlistQueue(tracks, startId);
            if (songs.some(t => t.kugou)) {
                const cfg = await loadListenSettings(account);
                assertAccount(account);
                if (songs.some(t => t.kugou && (t.listenScope?.accountId !== account || t.listenScope.characterId !== cfg.characterId))) throw new Error("歌单账号或角色已切换，请重新选择");
            }
            if (generation !== loadGeneration.current) return { ok: false, message: "歌单点播已取消" };
            playback.current.queue = songs; setQueueRaw(songs);
            return await playResolvedTrack(songs.find(t => t.id === startId)!);
        } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "歌单载入失败" }; }
        finally { if (generation === loadGeneration.current) loadingTrack.current = false; }
    }, [playResolvedTrack]);

    useEffect(() => {
        registerMusicControlBridge({
            getState: () => ({
                currentTrack,
                isPlaying,
                currentTime,
                duration,
                playMode,
                queue,
                volume,
            }),
            playTrack: playResolvedTrack,
            playPlaylist,
            playByQuery,
            addToQueue,
            pause,
            resume,
            stop,
            seek,
            next,
            prev,
            setPlayMode,
        });
        return () => registerMusicControlBridge(null);
    }, [
        currentTrack, isPlaying, currentTime, duration, playMode, queue, volume,
        playResolvedTrack, playPlaylist, playByQuery, addToQueue, pause, resume, stop, seek, next, prev, setPlayMode,
    ]);

    const controlsValue = useMemo<MusicControlsValue>(() => ({
        lyricTranslation, currentTrack, isPlaying, duration, playMode, queue, volume, showFullPlayer, floatDismissed, floatEnabled,
        playTrack, playUrl, pause, resume, togglePlay, next, prev, seek,
        setPlayMode, setQueue, removeFromQueue, setVolume, stop, dismissFloat, setFloatEnabled, openFullPlayer, closeFullPlayer,
    }), [
        lyricTranslation, currentTrack, isPlaying, duration, playMode, queue, volume, showFullPlayer, floatDismissed, floatEnabled,
        playTrack, playUrl, pause, resume, togglePlay, next, prev, seek,
        setQueue, removeFromQueue, setVolume, stop, dismissFloat, setFloatEnabled, openFullPlayer, closeFullPlayer,
    ]);

    const value = useMemo<MusicContextValue>(() => ({
        ...controlsValue,
        currentTime,
    }), [controlsValue, currentTime]);

    return (
        <MusicControlsContext.Provider value={controlsValue}>
            <MusicContext.Provider value={value}>
                {children}
            </MusicContext.Provider>
        </MusicControlsContext.Provider>
    );
}
