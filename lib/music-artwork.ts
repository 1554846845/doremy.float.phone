export function normalizeMusicArtwork(src?: string | null): string {
  const value = src?.trim() || "";
  if (!value || /^(null|undefined)$/i.test(value)) return "";
  return value.replace(/\{size\}/g, "400").replace(/^http:\/\//i, "https://").replace(/^\/\//, "https://");
}
