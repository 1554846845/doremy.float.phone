import type { MusicTrack } from "../music-storage";

export type ListenScope = { accountId: string; characterId: string };
export type KugouTrack = MusicTrack & { kugou: { hash: string; albumId?: string; audioId?: string } };
export type ListenNote = {
  id: string; scope: string; track: MusicTrack; source: "audio" | "lyrics" | "metadata";
  mood: string; impression: string; favorite: boolean; createdAt: number;
  sections: { at: number; kind: "intro" | "chorus" | "interlude"; label: string }[];
};
export type ListenSnapshot = {
  scope: ListenScope; track: MusicTrack | null; playing: boolean; seconds: number;
  duration: number; updatedAt: number; latestWords?: string;
};
export function scopeKey(scope: ListenScope): string {
  if (!scope.accountId || !scope.characterId) throw new Error("请先登录小手机并选择一起听的角色");
  return JSON.stringify([scope.accountId, scope.characterId]);
}
export function parseListenLyrics(lyrics = ""): { at: number; text: string }[] {
  const offset = Number(lyrics.match(/\[offset:([+-]?\d+)\]/i)?.[1] || 0) / 1000;
  return lyrics.split(/\r?\n/).flatMap(line => {
    const text = line.replace(/\[[^\]]*\]/g, "").trim();
    return [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)]
      .map(m => ({ at: Math.max(0, Number(m[1]) * 60 + Number(m[2]) - offset), text }));
  }).filter(l => l.text).sort((a, b) => a.at - b.at);
}
export function lyricWindow(track: MusicTrack, seconds: number): { current: string; nearby: string } {
  const lines = parseListenLyrics(track.lyrics);
  const next = lines.findIndex(l => l.at > seconds);
  const i = next < 0 ? lines.length - 1 : next - 1;
  return { current: lines[i]?.text || "", nearby: lines.slice(Math.max(0, i - 2), Math.max(0, i + 3)).map(l => `${l.at.toFixed(1)}s ${l.text}`).join("\n") };
}
// Only evidenced labels/repeated timed lyrics become event nodes; never duration percentages.
export function lyricSections(track: MusicTrack): ListenNote["sections"] {
  const lines = parseListenLyrics(track.lyrics);
  const sections: ListenNote["sections"] = [];
  if (lines[0]?.at > 5) sections.push({ at: 0, kind: "intro", label: "首句歌词前（歌词推断）" });
  lines.forEach((l, i) => {
    if (/副歌|chorus/i.test(l.text) || lines.slice(0, i).some(p => p.text === l.text && l.at - p.at > 25)) {
      if (!sections.some(s => s.kind === "chorus" && Math.abs(s.at - l.at) < 25)) sections.push({ at: l.at, kind: "chorus", label: "重复段落（歌词推断）" });
    } else if (/间奏|interlude|instrumental/i.test(l.text)) sections.push({ at: l.at, kind: "interlude", label: "歌词标记间奏" });
  });
  return sections;
}
export function localListenDay(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function splitListenInterval(start: number, end: number): { day: string; ms: number }[] {
  const result: { day: string; ms: number }[] = [];
  while (start < end) {
    const next = new Date(start); next.setHours(24, 0, 0, 0);
    const stop = Math.min(end, next.getTime());
    result.push({ day: localListenDay(start), ms: stop - start }); start = stop;
  }
  return result;
}
