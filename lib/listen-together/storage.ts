import { uuid } from "@/lib/uuid";
import Dexie, { type Table } from "dexie";
import { loadActiveAccountId } from "../account-client";
import { scopeKey, splitListenInterval, type ListenScope, type ListenNote, type MusicTrack } from "./types";

export type KugouSettings = { baseUrl: string; characterId: string; together: boolean; noteApiId: string; audioMode: "off" | "gemini" | "openai" };
export type Credential = { id: string; accountId: string; owner: string; baseUrl: string; userid: string; token: string; cookie: string; revision: string; nickname: string };
export type PlaylistItem = { id: string; scope: string; track: MusicTrack; remark: string; playlistName: string; favorite: boolean; remote: "pending" | "synced"; at: number };
export type Stats = { id: string; scope: string; day: string; ms: number; plays: number; loops: number; title?: string };
export type HistoryUpload = { id: string; accountId: string; owner: string; userid: string; baseUrl: string; track: MusicTrack; at: number; state: "pending" | "synced"; error?: string };
export const userStatsKey = (account: string, userid: string, baseUrl: string) => JSON.stringify([account, "user", userid, baseUrl]);
export type OfficialUpload = { id: string; accountId: string; owner: string; userid: string; baseUrl: string; revision: string; track: MusicTrack; ms: number; consumed: number; started: boolean; session?: string; position?: number; finished?: boolean; completed?: boolean; endSent?: boolean; officialSeconds?: number; targetSeconds?: number; diagnostics?: { at: number; stage: string; ok: boolean; seconds?: number; message?: string }[]; error?: string; playbackAccepted?: boolean; gradeSynced?: boolean };
export type UserCollection = { id: string; listid?: string; creating: boolean };
export type CollectionUpload = { id: string; accountId: string; userid: string; baseUrl: string; track: MusicTrack; state: "pending" | "synced"; error?: string };
class ListenDatabase extends Dexie {
  reportDevices!: Table<{ id: string; uuid: string }, string>;
  officialUploads!: Table<OfficialUpload, string>;
  userCollections!: Table<UserCollection, string>;
  collectionUploads!: Table<CollectionUpload, string>;
  historyUploads!: Table<HistoryUpload, string>;
  settings!: Table<{ id: string; value: KugouSettings }, string>;
  credentials!: Table<Credential, string>;
  notes!: Table<ListenNote, string>;
  playlist!: Table<PlaylistItem, string>;
  stats!: Table<Stats, string>;
  leases!: Table<{ id: string; owner: string; until: number }, string>;
  markers!: Table<{ id: string; at: number }, string>;
  recommendations!: Table<{ id: string; tracks: MusicTrack[]; reasons?: string[]; at: number }, string>;
  picks!: Table<{ id: string; track: MusicTrack; at: number }, string>;
  remotePlaylists!: Table<{ id: string; lists: import("./kugou").KugouPlaylist[]; at: number }, string>;
  translations!: Table<{ id: string; scope: string; original: string; lines: Record<string, string>; at: number }, string>;
  constructor() {
    // Intentionally separate from chat, game and long-term memory databases.
    super("AiPhoneListenTogetherDB");
    this.version(1).stores({ settings: "id", credentials: "id", notes: "id,scope", playlist: "id,scope", stats: "id,scope", leases: "id", markers: "id,at", recommendations: "id", picks: "id" });
    this.version(2).stores({ remotePlaylists: "id" });
    this.version(3).stores({ translations: "id,scope" });
    this.version(4).stores({ historyUploads: "id,accountId,state" });
    this.version(5).stores({ reportDevices: "id", officialUploads: "id,accountId", userCollections: "id", collectionUploads: "id,accountId,state" });
  }
}
export const listenDb = new ListenDatabase();
export const DEFAULT_LISTEN_SETTINGS: KugouSettings = { baseUrl: "", characterId: "", together: false, noteApiId: "", audioMode: "off" };
export const LISTEN_UPDATED = "listen-together-updated";
export function listenChanged(): void { if (typeof window !== "undefined") window.dispatchEvent(new Event(LISTEN_UPDATED)); }
export function assertAccount(account: string): void {
  if (!account || loadActiveAccountId() !== account) throw new Error("账号已切换，本次音乐操作已取消");
  if (typeof localStorage !== "undefined") {
    const signal = localStorage.getItem("ai_phone_active_account_signal");
    if (signal !== null && signal !== account) throw new Error("其他窗口已切换账号");
  }
}
export async function loadListenSettings(account: string): Promise<KugouSettings> {
  assertAccount(account);
  const row = await listenDb.settings.get(account); assertAccount(account);
  return { ...DEFAULT_LISTEN_SETTINGS, ...row?.value };
}
export async function saveListenSettings(account: string, value: KugouSettings): Promise<void> {
  assertAccount(account);
  if (value.baseUrl) {
    const url = new URL(value.baseUrl);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("请填写不带账号、查询参数的 HTTP(S) API 地址");
    value = { ...value, baseUrl: url.href.replace(/\/+$/, "") };
  }
  await listenDb.settings.put({ id: account, value }); listenChanged();
}
export function credentialKey(account: string, owner: string): string { return JSON.stringify([account, owner]); }
export function validateCredential(value: Credential, account = value.accountId, owner = value.owner): void {
  const cookie = Object.fromEntries(value.cookie.split(";").map(part => { const i = part.indexOf("="); return i < 0 ? [part.trim(), ""] : [part.slice(0, i).trim(), part.slice(i + 1).trim()]; }));
  if (value.accountId !== account || value.owner !== owner || value.id !== credentialKey(account, owner)
    || !(owner === "user" || /^character:.+/.test(owner)) || !value.userid || !value.token || !value.revision
    || /[;\r\n]/.test(value.userid + value.token) || cookie.userid !== value.userid || cookie.token !== value.token) throw new Error("酷狗凭据身份校验失败，请重新登录该身份");
}
export async function saveCredential(value: Credential): Promise<void> {
  assertAccount(value.accountId);
  validateCredential(value);
  await listenDb.transaction("rw", listenDb.credentials, async () => {
    const all = await listenDb.credentials.toArray();
    if (all.some(c => c.accountId === value.accountId && c.id !== value.id && c.userid === value.userid && c.baseUrl === value.baseUrl)) throw new Error("该酷狗账号已绑定其他身份，请使用不同账号，避免串号");
    assertAccount(value.accountId); await listenDb.credentials.put(value);
  });
  listenChanged();
}
// IDB compare-and-set mutex works in WebViews without Web Locks. Expiring leases are fenced.
export async function claimLease(id: string, owner: string, ttl: number): Promise<boolean> {
  return listenDb.transaction("rw", listenDb.leases, async () => {
    const row = await listenDb.leases.get(id);
    if (row && row.owner !== owner && row.until > Date.now()) return false;
    await listenDb.leases.put({ id, owner, until: Date.now() + ttl }); return true;
  });
}
export async function releaseLease(id: string, owner: string): Promise<void> {
  await listenDb.transaction("rw", listenDb.leases, async () => { if ((await listenDb.leases.get(id))?.owner === owner) await listenDb.leases.delete(id); });
}
export async function withListenLock<T>(id: string, fn: (guard: () => Promise<void>) => Promise<T>): Promise<T> {
  const owner = uuid();
  if (!await claimLease(id, owner, 240000)) throw new Error("音乐任务正在处理中，请稍后重试");
  let lost = false;
  const guard = async () => {
    const row = await listenDb.leases.get(id);
    if (lost || row?.owner !== owner || row.until <= Date.now()) { lost = true; throw new Error("音乐任务互斥锁已失效，本次操作已停止"); }
  };
  const timer = setInterval(() => { void guard().then(() => claimLease(id, owner, 240000)).then(ok => { if (!ok) lost = true; }).catch(() => { lost = true; }); }, 60000);
  try { return await fn(guard); } finally { clearInterval(timer); await releaseLease(id, owner); }
}
export async function listNotes(scope: ListenScope): Promise<ListenNote[]> { assertAccount(scope.accountId); const rows = await listenDb.notes.where("scope").equals(scopeKey(scope)).toArray(); assertAccount(scope.accountId); return rows; }
export async function listCharacterMusic(scope: ListenScope): Promise<PlaylistItem[]> { assertAccount(scope.accountId); const rows = await listenDb.playlist.where("scope").equals(scopeKey(scope)).reverse().sortBy("at"); assertAccount(scope.accountId); return rows; }
export async function loadListenStats(scope: ListenScope): Promise<Stats[]> { assertAccount(scope.accountId); const rows = await listenDb.stats.where("scope").equals(scopeKey(scope)).toArray(); assertAccount(scope.accountId); return rows; }
export async function loadUserListenStats(account: string): Promise<Stats[]> {
  const cfg = await loadListenSettings(account);
  const credential = await listenDb.credentials.get(credentialKey(account, "user"));
  if (!credential || credential.baseUrl !== cfg.baseUrl) return [];
  const rows = await listenDb.stats.where("scope").equals(userStatsKey(account, credential.userid, cfg.baseUrl)).toArray();
  assertAccount(account); return rows;
}
export async function recordListenTick(input: { scope: ListenScope; track: MusicTrack; owner: string; tick: string; start: number; end: number; play: boolean; loop: boolean; session?: string; position?: number }): Promise<void> {
  const key = scopeKey(input.scope);
  await listenDb.transaction("rw", [listenDb.stats, listenDb.markers, listenDb.leases, listenDb.credentials, listenDb.settings, listenDb.historyUploads, listenDb.officialUploads, listenDb.collectionUploads], async () => {
    assertAccount(input.scope.accountId);
    const lease = await listenDb.leases.get(`player:${input.scope.accountId}`);
    if (lease?.owner !== input.owner || lease.until <= Date.now() || await listenDb.markers.get(input.tick)) return;
    const ms = Math.min(10000, Math.max(0, input.end - input.start));
    const cfg = (await listenDb.settings.get(input.scope.accountId))?.value;
    const identities = (await listenDb.credentials.toArray()).filter(c => c.accountId === input.scope.accountId && c.baseUrl === cfg?.baseUrl && (c.owner === "user" || c.owner === `character:${input.scope.characterId}`));
    const user = identities.find(c => c.owner === "user");
    const keys = [key, ...(user ? [userStatsKey(user.accountId, user.userid, user.baseUrl)] : [])];
    const add = async (key: string, day: string, amount: number, count = false) => {
      const id = JSON.stringify([key, day]);
      const row = await listenDb.stats.get(id) || { id, scope: key, day, ms: 0, plays: 0, loops: 0 };
      row.ms += amount; if (count) { row.plays += Number(input.play); row.loops += Number(input.loop); row.title = input.track.title; }
      await listenDb.stats.put(row);
    };
    for (const statsKey of keys) {
      for (const part of splitListenInterval(input.end - ms, input.end)) await add(statsKey, part.day, part.ms);
      await add(statsKey, "total", ms); await add(statsKey, `track:${input.track.id}`, ms, true);
    }
    if (ms > 0 && input.session) for (const identity of identities) {
      const id = JSON.stringify([input.session, identity.owner, identity.userid, identity.revision]);
      const row: OfficialUpload = await listenDb.officialUploads.get(id) || { id, accountId: identity.accountId, owner: identity.owner, userid: identity.userid, baseUrl: identity.baseUrl, revision: identity.revision, track: { ...input.track, lyrics: undefined }, ms: 0, consumed: 0, started: false };
      row.session = input.session; row.position = input.position;
      row.ms += ms;
      await listenDb.officialUploads.put(row);
    }
    if (input.play && user) {
      const id = JSON.stringify([user.accountId, user.baseUrl, user.userid, input.track.id]);
      if (!await listenDb.collectionUploads.get(id)) await listenDb.collectionUploads.put({ id, accountId: user.accountId, baseUrl: user.baseUrl, userid: user.userid, track: { ...input.track, lyrics: undefined }, state: "pending" });
    }
    if (input.play) for (const identity of identities) {
      const id = JSON.stringify([input.tick, identity.owner, identity.userid]);
      await listenDb.historyUploads.put({ id, accountId: identity.accountId, owner: identity.owner, userid: identity.userid, baseUrl: identity.baseUrl, track: { ...input.track, lyrics: undefined }, at: input.end, state: "pending" });
    }
    await listenDb.markers.put({ id: input.tick, at: Date.now() });
    await listenDb.markers.where("at").below(Date.now() - 86400000).delete();
  });
}

// Closing a playback run does not invent credit for its unobserved tail.
export async function finishOfficialListening(scope: ListenScope, session: string, completed: boolean): Promise<void> {
  assertAccount(scope.accountId);
  await listenDb.transaction("rw", listenDb.officialUploads, async () => {
    const rows = await listenDb.officialUploads.where("accountId").equals(scope.accountId).toArray();
    for (const row of rows.filter(r => r.session === session)) await listenDb.officialUploads.update(row.id, { finished: true, completed });
  });
}
