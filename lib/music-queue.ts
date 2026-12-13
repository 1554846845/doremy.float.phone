import type { MusicTrack } from "./music-storage";

export const MAX_MUSIC_QUEUE = 5000;
export function playlistQueue(tracks: MusicTrack[], startId: string): MusicTrack[] {
  const seen = new Set<string>();
  const result = tracks.filter(t => t.id && t.title && !seen.has(t.id) && !!seen.add(t.id));
  if (!result.some(t => t.id === startId)) throw new Error("点播歌曲不在当前歌单中，请重新打开歌单");
  if (result.length > MAX_MUSIC_QUEUE) throw new Error("歌单超过 5000 首，请拆分后播放");
  return result;
}
export function adjacentMusicIndex(length: number, index: number, mode: string, direction = 1, random = Math.random): number {
  if (!length) return -1;
  if (mode === "shuffle" && length > 1 && index >= 0) {
    const selected = Math.min(length - 2, Math.floor(Math.max(0, random()) * (length - 1)));
    return selected >= index ? selected + 1 : selected;
  }
  return ((index + direction) % length + length) % length;
}
