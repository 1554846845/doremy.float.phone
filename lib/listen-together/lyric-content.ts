import { parseListenLyrics } from "./core";

/** Accept decoded LRC and the base64 LRC returned by compatible lyric APIs. */
export function readKugouLyrics(value: unknown): string {
  if (typeof value === "string") return parseListenLyrics(value).length ? value : "";
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const row = value as Record<string, unknown>;
  for (const key of ["decodeContent", "decode_content", "lyric", "lyrics", "data", "body"]) {
    const text = readKugouLyrics(row[key]);
    if (text) return text;
  }
  if (typeof row.content === "string") {
    if (parseListenLyrics(row.content).length) return row.content;
    try {
      const text = new TextDecoder().decode(Uint8Array.from(atob(row.content.replace(/\s/g, "")), char => char.charCodeAt(0)));
      if (parseListenLyrics(text).length) return text;
    } catch { /* Malformed or compressed content is not a usable LRC timeline. */ }
  }
  return "";
}

// Kugou KRC stores translation rows in the same order as the timed originals.
export function readOfficialKrc(result: unknown) {
  const data = result as { decodeContent?: string; data?: { decodeContent?: string } };
  const raw = data?.decodeContent ?? data?.data?.decodeContent;
  if (typeof raw !== "string") return;
  const rows = [...raw.matchAll(/^\[(\d+),\d+\](.*)$/gm)];
  if (!rows.length) return;
  let translated: unknown[] = [];
  try {
    const encoded = raw.match(/\[language:([^\]]+)\]/)?.[1];
    if (encoded) {
      const meta = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(encoded), c => c.charCodeAt(0))));
      const lines = meta.content.find((entry: {type:number}) => entry.type === 1)?.lyricContent;
      if (Array.isArray(lines)) translated = lines;
    }
  } catch { /* Keep the timed original if the optional translation is damaged. */ }
  const officialTranslations: Record<string,string> = Object.create(null);
  const lyrics = rows.map(([, start, words], index) => {
    const ms = Number(start);
    const text = words.replace(/<\d+,\d+,-?\d+>/g, "").trim();
    const line = translated[index];
    const zh = Array.isArray(line) ? line.filter(x => typeof x === "string").join("").trim() : "";
    if (text && zh && zh !== text) officialTranslations[text] = zh;
    return "[" + Math.floor(ms / 60000) + ":" + ((ms % 60000) / 1000).toFixed(3).padStart(6,"0") + "]" + text;
  }).join("\n");
  if (parseListenLyrics(lyrics).length) return { lyrics, officialTranslations };
}
