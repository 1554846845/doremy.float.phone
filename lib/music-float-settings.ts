import { kvGet, kvSet } from "./kv-db";
import { loadActiveAccountId } from "./account-client";

export const MUSIC_FLOAT_CHANGED = "music-float-preference-changed";
const key = (account: string) => JSON.stringify(["music-floating-controls", account]);
export function loadMusicFloatEnabled(): boolean {
  const account = loadActiveAccountId();
  if (!account) return false;
  try { return kvGet(key(account)) !== "off"; } catch { return true; }
}
export function saveMusicFloatEnabled(enabled: boolean): void {
  const account = loadActiveAccountId();
  if (account) kvSet(key(account), enabled ? "on" : "off");
  window.dispatchEvent(new Event(MUSIC_FLOAT_CHANGED));
}
