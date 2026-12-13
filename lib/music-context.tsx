// lib/music-context.tsx — Global music playback state & <audio> management
"use client";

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

// ── Types ──

export type PlayMode = "sequence" | "shuffle" | "repeat-one";

export type MusicState = {
    currentTrack: MusicTrack | null;
    isPlaying: boolean;
    currentTime: number;
    duration: number;
    playMode: PlayMode;
    queue: MusicTrack[];
    volume: number;
    showFullPlayer: boolean;
    floatDismissed: boolean;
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
const QUEUE_MAX_SIZE = 200;

function loadPersistedQueue(): MusicTrack[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(QUEUE_STORAGE_KEY);
        if (!raw) return [];
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr.slice(0, QUEUE_MAX_SIZE) : [];
    } catch { return []; }
}

function persistQueue(q: MusicTrack[]): void {
    try { kvSet(QUEUE_STORAGE_KEY, JSON.stringify(q.filter(t => !t.kugou).slice(0, QUEUE_MAX_SIZE))); } catch { /* ignore */ }
}

// ── Provider ──

export function MusicProvider({ children }: { children: ReactNode }) {
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const blobUrlRef = useRef<string | null>(null);
    const pendingAnalysis = useRef<{ track: KugouTrack; url: string; generation: number } | null>(null);
    const loadGeneration = useRef(0);
    const loadAbort = useRef<AbortController | null>(null);
    const loadFailure = useRef("");
    const kugouBackups = useRef<{ generation: number; urls: string[]; track: KugouTrack } | null>(null);

    const [currentTrack, setCurrentTrack] = useState<MusicTrack | null>(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [playMode, setPlayMode] = useState<PlayMode>("sequence");
    const [queue, setQueueRaw] = useState<MusicTrack[]>(() => loadPersistedQueue());
    const [volume, setVolumeState] = useState(0.8);
    const [showFullPlayer, setShowFullPlayer] = useState(false);
    const [floatDismissed, setFloatDismissed] = useState(false);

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
        const audio = new Audio();
        audio.volume = 0.8;
        audioRef.current = audio;

        audio.addEventListener("timeupdate", () => {
            setCurrentTime(audio.currentTime);
        });
        audio.addEventListener("loadedmetadata", () => {
            setDuration(audio.duration || 0);
            const pending = pendingAnalysis.current;
            if (!pending || pending.generation !== loadGeneration.current) return;
            pendingAnalysis.current = null;
            if (!Number.isFinite(audio.duration) || audio.duration <= 0 || (pending.track.duration > 45 && audio.duration + 5 < pending.track.duration * 0.85)) {
                ++loadGeneration.current; loadAbort.current?.abort(); audio.pause(); audio.src = "";
                setCurrentTrack(null); setIsPlaying(false); setCurrentTime(0); setDuration(0);
                window.dispatchEvent(new CustomEvent("music-playback-error", { detail: "返回的音频可能仅为试听片段，已停止。请检查主号 VIP 与歌曲版权。" }));
                return;
            }
            const scope = pending.track.listenScope;
            if (scope) void loadListenSettings(scope.accountId).then(cfg => {
                if (pending.generation === loadGeneration.current && cfg.together && cfg.characterId === scope.characterId) return ensureListenNote(scope, pending.track, pending.url);
            }).catch(() => undefined);
        });
        audio.addEventListener("error", () => {
            const backup = kugouBackups.current;
            if (backup && backup.generation === loadGeneration.current && backup.urls.length) {
                const url = backup.urls.shift()!;
                pendingAnalysis.current = { track: backup.track, url, generation: backup.generation };
                audio.src = url; void audio.play().catch(() => undefined);
                return;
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
        setCurrentTrack(prev => {
            setQueueRaw(q => {
                if (q.length === 0) return q;

                // Find current index
                const idx = prev ? q.findIndex(t => t.id === prev.id) : -1;

                let nextTrack: MusicTrack | null = null;
                // Read playMode from DOM to avoid stale closure
                const mode = playModeRef.current;

                if (mode === "repeat-one") {
                    nextTrack = prev;
                } else if (mode === "shuffle") {
                    const randomIdx = Math.floor(Math.random() * q.length);
                    nextTrack = q[randomIdx];
                } else {
                    // sequence
                    const nextIdx = idx + 1;
                    if (nextIdx < q.length) {
                        nextTrack = q[nextIdx];
                    }
                }

                if (nextTrack) {
                    // Defer to avoid state conflicts
                    setTimeout(() => { void loadAndPlay(nextTrack!).then(ok => {
                        if (ok && mode === "repeat-one" && !audioRef.current?.paused) void recordListenLoop(nextTrack!).catch(() => undefined);
                    }); }, 0);
                }
                return q;
            });
            return prev;
        });
    }, []);

    const playModeRef = useRef(playMode);
    useEffect(() => { playModeRef.current = playMode; }, [playMode]);

    const cleanupBlobUrl = useCallback(() => {
        if (blobUrlRef.current) {
            URL.revokeObjectURL(blobUrlRef.current);
            blobUrlRef.current = null;
        }
    }, []);

    const loadAndPlay = useCallback(async (track: MusicTrack): Promise<boolean> => {
        const generation = ++loadGeneration.current;
        loadAbort.current?.abort();
        const controller = new AbortController(); loadAbort.current = controller;
        loadFailure.current = "";
        kugouBackups.current = null;
        const audio = audioRef.current;
        if (!audio) return false;
        const current = () => generation === loadGeneration.current && !controller.signal.aborted;
        try {
            let source = "";
            let online = "";
            if (track.kugou) {
                const scope = track.listenScope;
                if (!scope) throw new Error("歌曲缺少账号上下文，请重新选歌");
                assertAccount(scope.accountId);
                const resolved = await resolveKugouAudio(scope, track as KugouTrack, controller.signal);
                if (!current()) return false;
                await claimListenPlayer(scope, controller.signal);
                if (!current()) return false;
                assertAccount(scope.accountId);
                source = resolved.url; online = source; track = resolved.track;
                kugouBackups.current = { generation, urls: resolved.urls.slice(1), track: resolved.track };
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
            audio.src = source;
            const playedAt = new Date().toISOString();
            if (!track.kugou && !track.id.startsWith("netease_")) void markTrackPlayed(track.id, playedAt).catch(() => undefined);
            setCurrentTrack({ ...track, lastPlayedAt: playedAt });
            setCurrentTime(0); setDuration(track.duration || 0);

            try { await audio.play(); } catch { /* Browser gesture required; resume remains available. */ }
            return current();
        } catch (error) {
            if (current()) {
                loadFailure.current = error instanceof Error ? error.message : "音乐加载失败";
                window.dispatchEvent(new CustomEvent("music-playback-error", { detail: loadFailure.current }));
            }
            return false;
        }
    }, [cleanupBlobUrl]);

    const playTrack = useCallback((track: MusicTrack) => {
        setFloatDismissed(false);
        void loadAndPlay(track);
    }, [loadAndPlay]);

    /** Play from a direct URL (for online streaming) */
    const playUrl = useCallback((url: string, track: MusicTrack) => {
        const audio = audioRef.current;
        if (!audio) return;
        ++loadGeneration.current; loadAbort.current?.abort(); pendingAnalysis.current = null;
        setFloatDismissed(false);
        cleanupBlobUrl();
        audio.pause();
        audio.src = url;
        setCurrentTrack(track);
        setCurrentTime(0);
        audio.play().catch(() => {});
    }, [cleanupBlobUrl]);

    const pause = useCallback(() => {
        ++loadGeneration.current; loadAbort.current?.abort();
        releaseListenPlayer();
        audioRef.current?.pause();
    }, []);

    const resume = useCallback(() => {
        const audio = audioRef.current;
        const generation = loadGeneration.current;
        const controller = new AbortController(); loadAbort.current?.abort(); loadAbort.current = controller;
        if (currentTrack?.kugou && currentTrack.listenScope) {
            void claimListenPlayer(currentTrack.listenScope, controller.signal).then(() => {
                if (generation === loadGeneration.current) return audio?.play();
            }).catch(error => window.dispatchEvent(new CustomEvent("music-playback-error", { detail: error instanceof Error ? error.message : "播放器忙碌" })));
        } else audio?.play().catch(() => {});
    }, [currentTrack]);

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
            nextIdx = Math.floor(Math.random() * queue.length);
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
            prevIdx = Math.floor(Math.random() * queue.length);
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
        if (audio) audio.currentTime = clamped;
    }, [duration]);

    const setVolume = useCallback((vol: number) => {
        const clamped = Math.max(0, Math.min(1, vol));
        setVolumeState(clamped);
        if (audioRef.current) audioRef.current.volume = clamped;
    }, []);

    const stop = useCallback(() => {
        releaseListenPlayer();
        ++loadGeneration.current; loadAbort.current?.abort(); pendingAnalysis.current = null;
        const audio = audioRef.current;
        if (audio) {
            audio.pause();
            audio.currentTime = 0;
        }
        cleanupBlobUrl();
        setCurrentTrack(null);
        setIsPlaying(false);
        setCurrentTime(0);
        setDuration(0);
        setShowFullPlayer(false);
    }, [cleanupBlobUrl]);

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
            if (disposed || generation !== loadGeneration.current || !cfg.together || cfg.characterId !== scope.characterId || !/^https?:\/\//.test(url)) return;
            if (!Number.isFinite(audio.duration) || audio.duration <= 0 || (currentTrack.duration > 45 && audio.duration + 5 < currentTrack.duration * 0.85)) return;
            await ensureListenNote(scope, currentTrack as KugouTrack, url);
        };
        const refresh = () => { void analyseJoinedSong().catch(() => undefined); };
        window.addEventListener(LISTEN_UPDATED, refresh);
        refresh();
        return () => { disposed = true; window.removeEventListener(LISTEN_UPDATED, refresh); };
    }, [currentTrack]);
    useEffect(() => {
        const clearAccountQueue = () => setQueueRaw(previous => previous.filter(t => !t.kugou));
        const refreshRoleQueue = () => {
            const account = loadActiveAccountId();
            if (!account) { clearAccountQueue(); return; }
            void loadListenSettings(account).then(cfg => {
                if (loadActiveAccountId() === account) setQueueRaw(previous => previous.filter(t => !t.kugou || (t.listenScope?.accountId === account && t.listenScope?.characterId === cfg.characterId)));
            }).catch(clearAccountQueue);
        };
        window.addEventListener("active-account-changed", clearAccountQueue);
        window.addEventListener("listen-together-updated", refreshRoleQueue);
        return () => { window.removeEventListener("active-account-changed", clearAccountQueue); window.removeEventListener("listen-together-updated", refreshRoleQueue); };
    }, []);


    const removeFromQueue = useCallback((trackId: string) => {
        setQueueRaw(prev => {
            const next = prev.filter(t => t.id !== trackId);
            persistQueue(next);
            return next;
        });
    }, []);

    const dismissFloat = useCallback(() => {
        audioRef.current?.pause();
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
        playResolvedTrack, playByQuery, addToQueue, pause, resume, stop, seek, next, prev, setPlayMode,
    ]);

    const controlsValue = useMemo<MusicControlsValue>(() => ({
        currentTrack, isPlaying, duration, playMode, queue, volume, showFullPlayer, floatDismissed,
        playTrack, playUrl, pause, resume, togglePlay, next, prev, seek,
        setPlayMode, setQueue, removeFromQueue, setVolume, stop, dismissFloat, openFullPlayer, closeFullPlayer,
    }), [
        currentTrack, isPlaying, duration, playMode, queue, volume, showFullPlayer, floatDismissed,
        playTrack, playUrl, pause, resume, togglePlay, next, prev, seek,
        setQueue, removeFromQueue, setVolume, stop, dismissFloat, openFullPlayer, closeFullPlayer,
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
