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
