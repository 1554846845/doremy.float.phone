/** Remove repeated credit lines only from the displayed lyric list. */
export function uniqueLyricCredits<T extends { text: string }>(lines: T[]): T[] {
  const seen = new Set<string>();
  return lines.filter(line => {
    if (!/^(歌手|演唱|作词|作曲|词|曲|编曲|制作人|singer|artist|composer|lyrics?)\s*[:：]/i.test(line.text)) return true;
    const key = line.text.replace(/\s+/g, "").toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
