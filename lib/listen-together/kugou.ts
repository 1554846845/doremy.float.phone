import { uuid as createUuid } from "@/lib/uuid";
import type { KugouTrack, ListenScope } from "./core";
import { scopeKey, parseListenLyrics } from "./core";
import { readKugouLyrics, readOfficialKrc } from "./lyric-content";
import { assertAccount, credentialKey, listenDb, loadListenSettings, saveCredential, validateCredential, withListenLock, type Credential } from "./storage";

type Data = Record<string, unknown>;
export const object = (value: unknown): Data => value && typeof value === "object" && !Array.isArray(value) ? value as Data : {};
const str = (v: unknown) => typeof v === "string" || typeof v === "number" ? String(v) : "";
const clean = (v: unknown) => str(v).replace(/<[^>]*>/g, "").trim();
export type KugouOwner = "user" | `character:${string}`;
export type KugouContext = { accountId: string; owner: KugouOwner; baseUrl: string; credential: Credential | null; revision: string; loginCookie?: string; fence?: () => Promise<void> };
export type KugouPlaylist = { id: string; globalId: string; name: string; count: number; createUser: string; favorite: boolean; coverUrl?: string };
export async function kugouContext(scope: ListenScope, owner: "user" | "character", anonymous = false): Promise<KugouContext> {
  assertAccount(scope.accountId);
  const cfg = await loadListenSettings(scope.accountId);
  if (!cfg.baseUrl) throw new Error("请先设置酷狗 API 地址");
  const identity: KugouOwner = owner === "user" ? "user" : `character:${scope.characterId}`;
  if (owner === "character" && !scope.characterId) throw new Error("缺少角色身份");
  const saved = await listenDb.credentials.get(credentialKey(scope.accountId, identity));
  const credential = saved?.baseUrl === cfg.baseUrl ? saved : null;
  if (credential) validateCredential(credential, scope.accountId, identity);
  if (!anonymous && !credential) throw new Error(owner === "user" ? "请先扫码登录用户酷狗主号" : "请先扫码登录该角色的独立酷狗账号");
  return { accountId: scope.accountId, owner: identity, baseUrl: cfg.baseUrl, credential, revision: credential?.revision || "anonymous" };
}
export async function assertKugouContext(ctx: KugouContext): Promise<void> {
  assertAccount(ctx.accountId);
  const cfg = await loadListenSettings(ctx.accountId);
  const cred = await listenDb.credentials.get(credentialKey(ctx.accountId, ctx.owner));
  if (cred?.baseUrl === ctx.baseUrl) validateCredential(cred, ctx.accountId, ctx.owner);
  if (cfg.baseUrl !== ctx.baseUrl || (cred?.baseUrl === ctx.baseUrl ? cred.revision : "anonymous") !== ctx.revision) throw new Error("酷狗身份或 API 已变更，本次请求已取消");
}
const ALLOWED = new Set(["/login/qr/key", "/login/qr/create", "/login/qr/check", "/user/playlist", "/search", "/everyday/recommend", "/song/url", "/song/url/auth/merge", "/register/dev", "/user/verify", "/search/lyric", "/lyric", "/playlist/track/all", "/playlist/track/all/new", "/playlist/add", "/playlist/tracks/add", "/playhistory/upload", "/user/listen/report", "/user/grade/info"]);
const userWriteTargets = new WeakMap<KugouContext, string>();
const WRITES = new Set(["/playlist/add", "/playlist/tracks/add"]);
export async function kugouRequest(ctx: KugouContext, path: string, params: Data = {}, signal?: AbortSignal): Promise<Data> {
  if (!ALLOWED.has(path) || Object.keys(params).some(k => /cookie|token|userid|auth|baseurl/i.test(k) && !k.startsWith("list_create_"))) throw new Error("不允许覆盖音乐账号上下文");
  if (WRITES.has(path) && (!ctx.credential || !ctx.owner.startsWith("character:") && !(ctx.owner === "user" && userWriteTargets.has(ctx) && (path === "/playlist/add" ? userWriteTargets.get(ctx) === "create" && params.name === "一起听收藏" : str(params.listid) === userWriteTargets.get(ctx))))) throw new Error("用户主号禁止歌单写操作");
  await assertKugouContext(ctx);
  await ctx.fence?.();
  const controller = new AbortController();
  const abort = () => controller.abort(); signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) controller.abort();
  const timer = setTimeout(abort, 18000);
  try {
    // Explicit JSON cookie, never ambient browser cookies, URL credentials, or a global cookie jar.
    const response = await fetch(`${ctx.baseUrl}${path}${path === "/user/listen/report" || path === "/user/grade/info" ? `?timestamp=${Date.now()}` : ""}`, { method: "POST", credentials: "omit", cache: "no-store", redirect: "error",
      headers: { "Content-Type": "application/json" }, signal: controller.signal,
      body: JSON.stringify({ ...params, timestamp: Date.now(), cookie: ctx.loginCookie || ctx.credential?.cookie || "userid=0; token=;" }) });
    const raw = object(await response.json()); const body = Object.keys(object(raw.body)).length ? object(raw.body) : raw;
    await assertKugouContext(ctx);
    await ctx.fence?.();
    const lyricSuccess = (path === "/search/lyric" || path === "/lyric") && Number(body.status) === 200 && Number(body.errcode) === 200;
    if (!response.ok || (body.error_code !== undefined && Number(body.error_code) !== 0) || (body.errcode !== undefined && Number(body.errcode) !== 0 && !lyricSuccess) || Number(body.status) === 0 && path !== "/login/qr/check") throw new Error(`酷狗请求失败（${path} · ${str(body.error_code || body.errcode || response.status)}），请检查账号授权或服务状态`);
    return body;
  } catch (e) {
    if (controller.signal.aborted) throw new Error("音乐请求已取消或超时");
    if (e instanceof TypeError) throw new Error("酷狗服务连接失败，请检查地址和跨域设置");
    throw e;
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", abort); }
}
export function findRows(value: unknown): Data[] {
  if (Array.isArray(value)) return value.map(object);
  const o = object(value);
  for (const key of ["lists", "info", "songs", "song_list", "files", "file_list", "list", "data", "candidates"]) {
    if (Array.isArray(o[key])) return (o[key] as unknown[]).map(object);
    const nested = object(o[key]);
    if (Object.keys(nested).length) { const rows = findRows(nested); if (rows.length) return rows; }
  }
  return [];
}
export function toKugouTrack(row: Data, scope?: ListenScope): KugouTrack | null {
  row = { ...row, ...object(row.fileinfo), ...object(row.file_info) };
  const audio = object(row.audio_info); const base = object(row.base); const album = object(row.album_info || row.albuminfo || row.album);
  const hash = str(row.hash || row.FileHash || audio.hash || base.hash).toUpperCase();
  if (!/^[A-F0-9]{32}$/.test(hash)) return null;
  const filename = clean(row.filename || row.FileName || row.name || base.name);
  const split = filename.split(" - ");
  const duration = Number(row.duration || row.Duration || row.timelen || audio.duration || 0);
  return { id: `kugou_${hash}`, title: clean(row.songname || row.SongName || row.song_name || base.songname) || split.slice(1).join(" - ") || filename || "未知歌曲",
    artist: clean(row.singername || row.SingerName || row.author_name || base.author_name) || (split.length > 1 ? split[0] : "未知歌手"),
    genre: clean(row.genre || row.style || row.genre_name || base.genre) || undefined,
    album: clean(row.album_name || row.AlbumName || album.album_name || album.name), duration: duration > 10000 ? duration / 1000 : duration,
    coverUrl: str(row.img || row.Image || row.cover || row.sizable_cover || row.imgurl || row.pic || album.sizable_cover || album.cover || object(row.trans_param).union_cover).replace(/\{size\}/g, "400").replace(/^http:\/\//, "https://") || undefined,
    liked: false, addedAt: new Date().toISOString(), listenScope: scope, kugou: { hash, albumId: str(row.album_id || row.AlbumID || album.album_id), audioId: str(row.album_audio_id || row.MixSongID || row.mixsongid || row.add_mixsongid || audio.album_audio_id) } };
}
export async function searchKugou(scope: ListenScope, query: string, signal?: AbortSignal): Promise<KugouTrack[]> {
  if (!query.trim()) return [];
  const ctx = await kugouContext(scope, "user");
  return findRows(await kugouRequest(ctx, "/search", { keywords: query.slice(0, 160), type: "song", pagesize: 30 }, signal)).map(r => toKugouTrack(r, scope)).filter((t): t is KugouTrack => !!t);
}
export async function recommendKugou(scope: ListenScope, owner: "user" | "character", signal?: AbortSignal): Promise<KugouTrack[]> {
  const ctx = await kugouContext(scope, owner);
  const tracks = findRows(await kugouRequest(ctx, "/everyday/recommend", {}, signal)).map(r => toKugouTrack(r, scope)).filter((t): t is KugouTrack => !!t);
  if (owner === "character") { await assertKugouContext(ctx); await listenDb.recommendations.put({ id: scopeKey(scope), tracks, at: Date.now() }); }
  return tracks;
}
export async function kugouPlaylists(scope: ListenScope, owner: "user" | "character", signal?: AbortSignal, allowCache = false): Promise<KugouPlaylist[]> {
  const ctx = await kugouContext(scope, owner);
  if (allowCache) {
    const cached = await listenDb.remotePlaylists.get(playlistCacheKey(ctx));
    if (cached && Date.now() - cached.at < 600000) {
      await assertKugouContext(ctx);
      return cached.lists;
    }
  }
  const all: KugouPlaylist[] = [];
  for (let page = 1; page <= 20; page++) {
    const rows = findRows(await kugouRequest(ctx, "/user/playlist", { page, pagesize: 100 }, signal));
    for (const r of rows) { const id = str(r.listid || r.list_id); if (id && !all.some(p => p.id === id)) all.push({ id, globalId: str(r.global_collection_id), name: clean(r.name || r.listname), count: Number(r.count || r.song_count || 0), createUser: str(r.list_create_userid || r.create_userid), coverUrl: str(r.img || r.image || r.cover || r.pic || r.sizable_cover || r.list_pic).replace(/\{size\}/g, "400").replace(/^http:\/\//, "https://") || undefined, favorite: Number(r.listid) === 1 || /我喜欢|红心/.test(str(r.name)) }); }
    if (rows.length < 100) break;
  }
  await assertKugouContext(ctx);
  if (signal?.aborted) throw new Error("音乐请求已取消");
  await listenDb.remotePlaylists.put({ id: playlistCacheKey(ctx), lists: all, at: Date.now() }).catch(() => undefined);
  return all;
}
const playlistCacheKey = (ctx: KugouContext) => JSON.stringify([ctx.accountId, ctx.owner, ctx.baseUrl, ctx.credential!.userid, ctx.revision]);
export async function cachedKugouPlaylists(scope: ListenScope, owner: "user" | "character"): Promise<KugouPlaylist[] | null> {
  const ctx = await kugouContext(scope, owner);
  const row = await listenDb.remotePlaylists.get(playlistCacheKey(ctx));
  await assertKugouContext(ctx);
  return row?.lists ?? null;
}
export async function kugouPlaylistTracks(scope: ListenScope, owner: "user" | "character", playlistId: string, signal?: AbortSignal): Promise<KugouTrack[]> {
  // Never accept arbitrary cross-account list IDs from tool arguments.
  const ctx = await kugouContext(scope, owner);
  const playlists = await kugouPlaylists(scope, owner, signal, true); const playlist = playlists.find(p => p.id === playlistId);
  if (!playlist) throw new Error("歌单不属于当前酷狗账号");
  const id = JSON.stringify(["list", playlistCacheKey(ctx), scope.characterId, playlist.id]);
  const cached = await listenDb.recommendations.get(id);
  await assertKugouContext(ctx);
  if (cached && Date.now() - cached.at < 600000 && (!playlist.count || playlist.count === cached.tracks.length)) return cached.tracks as KugouTrack[];
  const all: KugouTrack[] = [];
  for (let page = 1; page <= 50; page++) {
    let rows: Data[];
    try {
      rows = findRows(await kugouRequest(ctx, "/playlist/track/all/new", { listid: playlist.id, page, pagesize: 100 }, signal));
      if (!rows.length && playlist.count > all.length && playlist.globalId) throw new Error("尝试云歌单兼容接口");
    } catch (error) {
      if (signal?.aborted || !playlist.globalId) throw error;
      rows = findRows(await kugouRequest(ctx, "/playlist/track/all", { id: playlist.globalId, page, pagesize: 100 }, signal));
    }
    const next = rows.map(r => toKugouTrack(r, scope)).filter((t): t is KugouTrack => !!t);
    if (rows.length && !next.length) throw new Error("歌单歌曲格式暂不兼容，请更新酷狗 API");
    for (const t of next) if (!all.some(p => p.id === t.id)) all.push(t);
    if (rows.length < 100 || all.length >= playlist.count && playlist.count > 0) break;
  }
  await assertKugouContext(ctx);
  if (all.length && !signal?.aborted) await listenDb.recommendations.put({ id, tracks: all, at: Date.now() }).catch(() => undefined);
  return all;
}
export async function resolveKugouAudio(scope: ListenScope, track: KugouTrack, signal?: AbortSignal, fresh = false): Promise<{ url: string; urls: string[]; track: KugouTrack }> {
  let ctx = await kugouContext(scope, "user");
  if (!/dfid=([^;]+)/.test(ctx.credential!.cookie)) {
    await withListenLock(`device:${ctx.credential!.id}`, async () => {
      ctx = await kugouContext(scope, "user");
      if (/dfid=([^;]+)/.test(ctx.credential!.cookie)) return;
      const d = object((await kugouRequest(ctx, "/register/dev", {}, signal)).data); const dfid = str(d.dfid);
      if (!dfid || /[;\r\n]/.test(dfid)) throw new Error("酷狗设备验证失败");
      await saveCredential({ ...ctx.credential!, cookie: `${ctx.credential!.cookie}; dfid=${dfid}`, revision: createUuid() });
    });
    ctx = await kugouContext(scope, "user");
  }
  // Only the last signed source, scoped to this tab and login. Never persist cookies.
  const key = JSON.stringify([playlistCacheKey(ctx), scope.characterId, track.kugou.hash]);
  const slot = "listen:last-source";
  if (fresh) {
    try { sessionStorage.removeItem(slot); } catch { /* optional */ }
  } else {
    let hit;
    try { hit = JSON.parse(sessionStorage.getItem(slot) || "null"); } catch { /* optional */ }
    if (hit?.key === key && Date.now() - hit.at < 180000 && Array.isArray(hit.urls) && hit.urls.length &&
        hit.urls.every((v: unknown) => typeof v === "string" && v.startsWith("https://"))) {
      await assertKugouContext(ctx);
      return { url: hit.urls[0], urls: hit.urls, track: {
        ...track, lyrics: track.lyrics || hit.lyrics, officialTranslations: track.officialTranslations || hit.officialTranslations,
        coverUrl: track.coverUrl || hit.coverUrl, kugou: { ...track.kugou, audioId: track.kugou.audioId || hit.audioId },
      } };
    }
  }
  const params = { hash: track.kugou.hash, album_id: track.kugou.albumId || "", album_audio_id: track.kugou.audioId || "", quality: "320", free_part: 0 };
  let url = ""; let urls: string[] = []; let lastError = ""; let coverUrl = track.coverUrl; let audioId = track.kugou.audioId;
  // All fallbacks retain the user's identity and the exact song hash. Never use
  // the character's credentials or silently substitute another recording.
  for (const [path, quality] of [["/song/url/auth/merge", "320"], ["/song/url", "320"], ["/song/url", "128"]]) {
    if (signal?.aborted) throw new Error("点歌已取消");
    try {
      const body = await kugouRequest(ctx, path, { ...params, quality }, signal);
      const d = Object.keys(object(body.data)).length ? object(body.data) : body;
      audioId ||= str(d.mixsongid || d.album_audio_id);
      coverUrl ||= str(object(d.trans_param).union_cover || d.img || d.cover).replace(/\{size\}/g, "400").replace(/^http:\/\//, "https://") || undefined;
      if (Number(d.is_free_part) === 1 || Number(d.is_trial) === 1 || Number(d.status) === 2) throw new Error(Number(d.errcode) === 20028 ? "酷狗要求设备安全验证，请在官方 App 验证主号后重试" : "音源仅提供试听或需要额外授权");
      const sources = [d.url, d.backup_url, d.backupUrl, d.play_url].flatMap(v => Array.isArray(v) ? v : [v]);
      urls = [...new Set(sources.map(str).filter(v => /^https?:\/\//.test(v)).map(v => v.replace(/^http:\/\//, "https://")))];
      url = urls[0] || "";
      if (url) break;
      throw new Error("接口未返回完整播放地址");
    } catch (error) { await assertKugouContext(ctx); lastError = error instanceof Error ? error.message : "音源不可用"; }
  }
  if (!url) throw new Error(`没有完整音频直链：${lastError}；请确认主号 VIP、版权和设备验证状态`);
  const resolvedAt = Date.now();
  let lyrics = track.lyrics || "";
  let officialTranslations = track.officialTranslations;
  if (!track.lastPlayedAt && (!parseListenLyrics(lyrics).length || !officialTranslations)) try {
    const candidates = findRows(await kugouRequest(ctx, "/search/lyric", {
      hash: track.kugou.hash, album_audio_id: audioId || "", duration: Math.round(track.duration * 1000),
      keywords: `${track.artist} - ${track.title}`,
    }, signal));
    for (const candidate of candidates.slice(0, 3)) {
      if (signal?.aborted) break;
      try {
        const krc = readOfficialKrc(await kugouRequest(ctx, "/lyric", { id: candidate.id, accesskey: candidate.accesskey, fmt: "krc", decode: true }, signal));
        if (!krc) continue;
        if (!officialTranslations || Object.keys(krc.officialTranslations).length) {
          lyrics = krc.lyrics;
          officialTranslations = krc.officialTranslations;
        }
        if (Object.keys(krc.officialTranslations).length) break;
      } catch { /* Try the next candidate or plain LRC. */ }
    }
    if (!officialTranslations) for (const candidate of candidates.slice(0, 5)) {
      if (signal?.aborted) break;
      try {
        const result = await kugouRequest(ctx, "/lyric", { id: candidate.id, accesskey: candidate.accesskey, fmt: "lrc", decode: true }, signal);
        const fetched = readKugouLyrics(result);
        if (parseListenLyrics(fetched).length) { lyrics = fetched; break; }
      } catch { /* A failed candidate must not prevent trying the next recording. */ }
    }
  } catch { /* Playback remains usable without lyrics. */ }
  await assertKugouContext(ctx);
  if (!signal?.aborted) {
    try { sessionStorage.setItem(slot, JSON.stringify({ key, urls, at: resolvedAt, lyrics, officialTranslations, coverUrl, audioId })); } catch { /* optional */ }
  }
  return { url, urls, track: { ...track, lyrics, officialTranslations, coverUrl, kugou: { ...track.kugou, audioId } } };
}
export async function addCharacterKugouSong(scope: ListenScope, track: KugouTrack, playlistName: string, favorite: boolean, fence?: () => Promise<void>): Promise<void> {
  const ctx = await kugouContext(scope, "character");
  ctx.fence = fence;
  const lists = await kugouPlaylists(scope, "character");
  let target = favorite ? lists.find(p => p.favorite) : lists.find(p => p.name === playlistName && (!p.createUser || p.createUser === ctx.credential!.userid));
  if (!target && favorite) throw new Error("角色账号未找到红心歌单，本地备注已保留");
  if (!target) {
    const created = await kugouRequest(ctx, "/playlist/add", { name: playlistName.slice(0, 60), type: 0, is_pri: 1, list_create_userid: ctx.credential!.userid, list_create_listid: 0 });
    const id = str(object(created.data).listid || created.listid);
    if (!id) throw new Error("歌单创建结果待确认，请稍后刷新，避免重复创建");
    target = { id, globalId: "", name: playlistName, count: 0, createUser: ctx.credential!.userid, favorite: false };
  }
  const existing = await kugouPlaylistTracks(scope, "character", target.id);
  if (existing.some(t => t.id === track.id)) return;
  const data = `${track.title.replace(/[|,]/g, " ")}|${track.kugou.hash}|${track.kugou.albumId || ""}|${track.kugou.audioId || ""}`;
  await kugouRequest(ctx, "/playlist/tracks/add", { listid: target.id, data });
}

// Retry the same timestamp/count on failure; each identity retains its own credentials.
export async function syncListenHistory(scope: ListenScope): Promise<void> {
  await withListenLock(`history-sync:${scope.accountId}`, async guard => {
    const rows = await listenDb.historyUploads.where("accountId").equals(scope.accountId).filter(row => row.state === "pending").limit(50).toArray();
    for (const row of rows) {
      try {
        await guard();
        const characterId = row.owner.startsWith("character:") ? row.owner.slice(10) : scope.characterId;
        const ctx = await kugouContext({ ...scope, characterId }, row.owner === "user" ? "user" : "character");
        if (ctx.credential?.userid !== row.userid || ctx.baseUrl !== row.baseUrl) continue;
        const mxid = Number(row.track.kugou?.audioId);
        if (!Number.isSafeInteger(mxid) || mxid <= 0) throw new Error("歌曲缺少酷狗音乐 ID，记录已保留本地");
        await kugouRequest(ctx, "/playhistory/upload", { mxid, time: Math.floor(row.at / 1000), pc: 1 });
        await listenDb.historyUploads.update(row.id, { state: "synced", error: "" });
      } catch (error) {
        assertAccount(scope.accountId);
        await listenDb.historyUploads.update(row.id, { error: error instanceof Error ? error.message : "同步失败" });
      }
    }
  });
}

// Only this function can grant a user context access to the newly created list.
export async function syncUserCollection(scope: ListenScope, track: KugouTrack, expected?: { userid: string; baseUrl: string }): Promise<void> {
  const ctx = await kugouContext(scope, "user");
  if (expected && (ctx.baseUrl !== expected.baseUrl || ctx.credential!.userid !== expected.userid)) throw new Error("主号已切换，收藏同步已取消");
  const key = JSON.stringify([ctx.accountId, ctx.baseUrl, ctx.credential!.userid]);
  await withListenLock(`user-collection:${key}`, async fence => {
    ctx.fence = fence;
    let binding = await listenDb.userCollections.get(key);
    if (!binding?.listid) {
      if (binding?.creating) throw new Error("专属歌单创建结果待确认；为保护原歌单，已停止自动创建和写入");
      // Persist intent before the network call: an ambiguous timeout must never
      // cause name-based adoption of an existing user playlist.
      const before = await kugouPlaylists(scope, "user");
      await listenDb.userCollections.put({ id: key, creating: true });
      userWriteTargets.set(ctx, "create");
      const result = await kugouRequest(ctx, "/playlist/add", { name: "一起听收藏", type: 0, is_pri: 1, list_create_userid: ctx.credential!.userid, list_create_listid: 0 });
      const listid = str(object(result.data).listid || result.listid);
      if (!/^\d+$/.test(listid) || Number(listid) <= 1 || before.some(p => p.id === listid)) throw new Error("专属歌单创建结果待确认");
      binding = { id: key, listid, creating: false };
      await listenDb.userCollections.put(binding);
    }
    const lists = await kugouPlaylists(scope, "user");
    const target = lists.find(p => p.id === binding!.listid && !p.favorite && p.createUser === ctx.credential!.userid);
    if (!target) throw new Error("无法确认专属歌单所有权，已停止写入");
    const existing = await kugouPlaylistTracks(scope, "user", target.id);
    if (existing.some(t => t.kugou.hash === track.kugou.hash)) return;
    userWriteTargets.set(ctx, target.id);
    const data = `${track.title.replace(/[|,]/g, " ")}|${track.kugou.hash}|${track.kugou.albumId || ""}|${track.kugou.audioId || ""}`;
    await kugouRequest(ctx, "/playlist/tracks/add", { listid: target.id, data });
  });
}

export async function queueUserCollection(scope: ListenScope, track: KugouTrack): Promise<void> {
  const ctx = await kugouContext(scope, "user");
  const id = JSON.stringify([scope.accountId, ctx.baseUrl, ctx.credential!.userid, track.id]);
  if (!await listenDb.collectionUploads.get(id)) await listenDb.collectionUploads.put({ id, accountId: scope.accountId, baseUrl: ctx.baseUrl, userid: ctx.credential!.userid, track, state: "pending" });
}

export async function syncListenCollections(scope: ListenScope): Promise<void> {
  await withListenLock(`collection-sync:${scope.accountId}`, async fence => {
    const rows = await listenDb.collectionUploads.where("accountId").equals(scope.accountId).filter(r => r.state === "pending").limit(30).toArray();
    for (const row of rows) try {
      await fence();
      const ctx = await kugouContext(scope, "user");
      if (ctx.baseUrl !== row.baseUrl || ctx.credential!.userid !== row.userid) continue;
      await syncUserCollection(scope, row.track as KugouTrack, row);
      await listenDb.collectionUploads.update(row.id, { state: "synced", error: "" });
    } catch (e) {
      assertAccount(scope.accountId);
      await listenDb.collectionUploads.update(row.id, { error: e instanceof Error ? e.message : "歌单同步失败" });
    }
  });
}

// The timer is a scheduler, never a source of credited listening time.
export async function syncOfficialListening(scope: ListenScope): Promise<void> {
  await withListenLock(`official-sync:${scope.accountId}`, async fence => {
    const rows = await listenDb.officialUploads.where("accountId").equals(scope.accountId).toArray();
    for (const row of rows) {
      const duration = Math.floor((row.ms - row.consumed) / 1000) * 1000;
      if (row.started && duration < 1000 && (!row.finished || row.endSent)) continue;
      const diagnostics = row.diagnostics || [];
      const log = async (stage: string, ok: boolean, seconds?: number, message?: string) => {
        diagnostics.push({ at: Date.now(), stage, ok, seconds, message });
        await listenDb.officialUploads.update(row.id, { diagnostics: diagnostics.slice(-12), ...(message ? { error: message } : {}) });
      };
      try {
        await fence();
        const characterId = row.owner.startsWith("character:") ? row.owner.slice(10) : scope.characterId;
        const ctx = await kugouContext({ ...scope, characterId }, row.owner === "user" ? "user" : "character");
        ctx.fence = fence;
        if (ctx.baseUrl !== row.baseUrl || ctx.credential!.userid !== row.userid || ctx.revision !== row.revision) continue;
        const mixsongid = Number(row.track.kugou?.audioId);
        if (!Number.isSafeInteger(mixsongid) || mixsongid <= 0) throw new Error("缺少 mixsongid，无法上报官方时长");
        const deviceKey = `device:${JSON.stringify([ctx.accountId, ctx.baseUrl, row.owner, row.userid])}`;
        const cookie = Object.fromEntries(ctx.credential!.cookie.split(";").map(v => { const i = v.indexOf("="); return [v.slice(0, i).trim(), v.slice(i + 1).trim()]; }));
        const device = await listenDb.reportDevices.get(deviceKey);
        const uuid = (cookie.uuid || cookie.KUGOU_API_GUID || device?.uuid || createUuid()).replace(/-/g, "");
        if (!device) await listenDb.reportDevices.put({ id: deviceKey, uuid });
        const params = { uuid, mid: cookie.mid || cookie.KUGOU_API_MID || uuid, mixsongid };
        // Playback events must not depend on availability of the grade query.
        if (!row.started) {
          await listenDb.officialUploads.update(row.id, { started: true });
          try { await kugouRequest(ctx, "/user/listen/report", { ...params, event: "start" }); await log("start", true); }
          catch (e) { await log("start", false, undefined, e instanceof Error ? e.message : "开始上报失败"); }
        }
        if (row.finished && !row.endSent) {
          await listenDb.officialUploads.update(row.id, { endSent: true });
          try {
            await kugouRequest(ctx, "/user/listen/report", { ...params, event: "end", duration: Math.floor(row.ms), state: row.completed ? "完整播放" : "中途退出" });
            await listenDb.officialUploads.update(row.id, { playbackAccepted: true }); await log("end", true);
          } catch (e) { await log("end", false, undefined, e instanceof Error ? e.message : "结束上报失败"); }
        }
        if (duration < 1000) continue;
        let baseline: number;
        try {
          const data = object((await kugouRequest(ctx, "/user/grade/info", { uuid, mid: params.mid })).data);
          baseline = Number(data.d_sec);
          if (data.d_sec == null || !Number.isSafeInteger(baseline) || baseline < 0) throw new Error("官方累计秒数无效");
          await listenDb.officialUploads.update(row.id, { officialSeconds: baseline });
          await log("query", true, baseline);
        } catch (e) { await log("query", false, undefined, e instanceof Error ? e.message : "等级查询失败"); continue; }
        // d_sec is the new local cumulative total, diff_sec the measured increment.
        const target = baseline + duration / 1000;
        await fence();
        await listenDb.officialUploads.update(row.id, { consumed: row.consumed + duration, targetSeconds: target, gradeSynced: false });
        try {
          await kugouRequest(ctx, "/user/grade/info", { uuid, mid: params.mid, d_sec: target, diff_sec: duration / 1000 });
          await listenDb.officialUploads.update(row.id, { gradeSynced: true });
          await log("heartbeat", true, target);
          const data = object((await kugouRequest(ctx, "/user/grade/info", { uuid, mid: params.mid })).data);
          const seconds = Number(data.d_sec);
          if (data.d_sec == null || !Number.isSafeInteger(seconds) || seconds < 0) throw new Error("官方累计秒数读回无效");
          await listenDb.officialUploads.update(row.id, { officialSeconds: seconds, error: seconds > baseline ? "" : "时长请求已接收，官方累计秒数尚未增长，待后续查询确认" });
          await log("readback", seconds > baseline, seconds);
        } catch (e) { await log("heartbeat-or-readback", false, undefined, e instanceof Error ? e.message : "时长上报结果不明；不重复补报"); }
      } catch (e) {
        assertAccount(scope.accountId);
        await log("prepare", false, undefined, e instanceof Error ? e.message : "官方上报失败");
      }
    }
  });
}

/** Explicit user action: only a verified playlist owned by this user may be changed. */
export async function addUserKugouSong(scope: ListenScope, track: KugouTrack, listid: string): Promise<void> {
  const ctx = await kugouContext(scope, "user");
  const lists = await kugouPlaylists(scope, "user");
  const target = lists.find(list => list.id === listid && list.createUser === ctx.credential!.userid);
  if (!target) throw new Error("请选择当前主号自己创建的歌单");
  const existing = await kugouPlaylistTracks(scope, "user", listid);
  if (existing.some(song => song.kugou.hash === track.kugou.hash)) return;
  userWriteTargets.set(ctx, listid);
  const data = `${track.title.replace(/[|,]/g, " ")}|${track.kugou.hash}|${track.kugou.albumId || ""}|${track.kugou.audioId || ""}`;
  await kugouRequest(ctx, "/playlist/tracks/add", { listid, data });
}
