import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import { randomUUID } from "node:crypto";
import ts from "typescript";
import Dexie from "dexie";
const require = createRequire(import.meta.url);
let idb;
try { idb = require(process.env.LISTEN_TEST_IDB || "fake-indexeddb"); }
catch { idb = require("../../recovery-tools/idb-test/node_modules/fake-indexeddb"); }
Dexie.dependencies.indexedDB = idb.indexedDB; Dexie.dependencies.IDBKeyRange = idb.IDBKeyRange;
globalThis.CustomEvent ||= class extends Event { constructor(type, init = {}) { super(type); this.detail = init.detail; } };
let account = "phone-a";
const storageSignal = new Map();
const window = new EventTarget();
const localStorage = { getItem: key => storageSignal.get(key) ?? null, setItem: (key, value) => storageSignal.set(key, value), removeItem: key => storageSignal.delete(key) };
let transport = async () => new Response(JSON.stringify({ status: 1, data: {} }));
function load(file, mocks = {}, extra = {}) {
  mocks = { "@/lib/uuid": { uuid: randomUUID }, ...mocks };
  const compiled = ts.transpileModule(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { module, exports: module.exports, require: name => { assert.ok(name in mocks, `unexpected import: ${name}`); return mocks[name]; },
    console, crypto: { randomUUID }, Event, CustomEvent, window, localStorage, Date, setTimeout, clearTimeout, setInterval, clearInterval, AbortController, URL, Response, btoa,
    fetch: (...args) => transport(...args), ...extra }, { filename: file });
  return module.exports;
}
const core = load("lib/listen-together/core.ts");
const queueHelpers = load("lib/music-queue.ts");
const artworkHelpers = load("lib/music-artwork.ts");
const db = load("lib/listen-together/storage.ts", { dexie: Dexie, "../account-client": { loadActiveAccountId: () => account }, "./types": core });
const runtime = load("lib/listen-together/runtime.ts", { "../account-client": { loadActiveAccountId: () => account }, "./core": core });
const lyricContent = load("lib/listen-together/lyric-content.ts", { "./core": core }, { atob, TextDecoder });
const lyricDisplay = load("lib/listen-together/lyric-display.ts");
const api = load("lib/listen-together/kugou.ts", { "./core": core, "./storage": db, "./lyric-content": lyricContent });
const scope = { accountId: account, characterId: "mio" };
const other = { accountId: account, characterId: "other" };
const cfg = { ...db.DEFAULT_LISTEN_SETTINGS, baseUrl: "https://music.test", characterId: "mio", together: true };
const hash = "A".repeat(32);
const track = api.toKugouTrack({ hash, songname: "夜行", singername: "Test", duration: 200 }, scope);
const secondTrack = { ...track, id: "second" }; const thirdTrack = { ...track, id: "third" };
const songQueue = queueHelpers.playlistQueue([track, secondTrack, thirdTrack, track], "second");
assert.deepEqual(Array.from(songQueue, t => t.id), [track.id, "second", "third"]);
assert.equal(songQueue[queueHelpers.adjacentMusicIndex(3, 1, "sequence")].id, "third");
for (const random of [0, 0.2, 0.5, 0.99]) assert.notEqual(queueHelpers.adjacentMusicIndex(3, 1, "shuffle", 1, () => random), 1, "shuffle cannot immediately repeat the current song");
assert.throws(() => queueHelpers.playlistQueue([track], "missing"), /不在/);
track.lyrics = "[00:08.00]开场\n[00:30.00]想听这一句\n[00:33.00]第二句\n[01:10.00]想听这一句\n[01:13.00]第二句";
const credential = (owner, userid) => ({ id: db.credentialKey(account, owner), accountId: account, owner, baseUrl: cfg.baseUrl, userid, token: `token-${userid}`, cookie: `userid=${userid};token=token-${userid};dfid=device-${userid}`, revision: randomUUID(), nickname: userid });
await db.listenDb.delete();
await db.listenDb.open();
await db.saveListenSettings(account, cfg);
await db.saveCredential(credential("user", "11"));
await db.saveCredential(credential("character:mio", "22"));
await db.saveCredential(credential("character:other", "33"));
await assert.rejects(db.saveCredential(credential("character:duplicate", "11")), /不同账号/);
assert.notEqual(core.scopeKey(scope), core.scopeKey(other));
assert.equal(core.lyricWindow(track, 31).current, "想听这一句");
assert.ok(core.lyricWindow(track, 31).nearby.includes("第二句"));
assert.equal(core.parseListenLyrics("[offset:1000]\n[00:02]歌词")[0].at, 1);
assert.equal(core.lyricSections({ ...track, lyrics: "[00:01]不重复\n[00:05]下一句" }).filter(n => n.kind === "chorus").length, 0);

{
  let fetches = 0;
  const catalog = Array.from({length: 28}, (_,i) => api.toKugouTrack({ hash: i.toString(16).padStart(32,"0"), songname: "歌" + i, singername: "歌手" + i, genre: i === 27 ? "爵士" : "流行" }, scope));
  const mocks = {
    "./core": core, "./storage": { ...db, loadUserListenStats: async () => [{day:"track:" + catalog[27].id, plays:100, loops:2, ms:500000}] },
    "./kugou": { ...api, recommendKugou: async () => { fetches++; return catalog; } },
    "../character-storage": { loadCharacters: () => [{id:"mio", name:"Mio"}] },
    "../settings-storage": { loadBindingConfig: () => ({}), resolveBinding: () => ({}), loadApiConfigs: () => [] },
    "../llm-provider-adapter": {}, "../llm-http": {},
  };
  let date = core.localListenDay(Date.now());
  mocks["./core"] = { ...core, localListenDay: () => date };
  const daily = () => load("lib/listen-together/daily.ts", mocks).dailyMusic(scope);
  const result = await daily();
  assert.equal(new Set(result.tracks.map(t => t.id)).size, 20);
  assert.equal(result.tracks[0].id, catalog[27].id);
  assert.equal(result.reasons.filter(Boolean).length, 20);
  assert.equal(JSON.stringify(await daily()), JSON.stringify(result));
  assert.equal(fetches, 1, "daily picks survive module restart");
  date = "2099-01-01";
  let prompt;
  mocks["../settings-storage"].loadApiConfigs = () => [{apiKey:"mock", defaultModel:"mock"}];
  mocks["../llm-provider-adapter"] = {
    buildProviderRequest: (_, __, messages) => { prompt = messages[0].content; return {}; },
    parseProviderResponse: () => ({content: JSON.stringify(catalog.slice(0,20).map((_,i) => "角色推荐" + i))}),
  };
  mocks["../llm-http"].fetchLlmPayload = async () => Response.json({});
  const tomorrow = await daily();
  assert.match(prompt, /Mio/);
  assert.equal(tomorrow.reasons[19], "角色推荐19");
  assert.equal(fetches, 2, "a new calendar day generates another set");
  assert.equal((await daily()).reasons[19], "角色推荐19");
}

// Explicit cookies and endpoint role restrictions; no ambient credentials or arbitrary overrides.
const calls = [];
transport = async (url, init) => { calls.push({ url, init, body: JSON.parse(init.body) }); return Response.json({ status: 1, data: { lists: [{ hash, songname: "夜行", duration: 200 }] } }); };
await api.searchKugou(scope, "夜行"); await api.recommendKugou(scope, "character");
assert.match(calls[0].body.cookie, /userid=11/); assert.match(calls[1].body.cookie, /userid=22/);
assert.ok(calls.every(c => c.init.credentials === "omit" && !c.url.includes("token")));
const user = await api.kugouContext(scope, "user");
await assert.rejects(api.kugouRequest(user, "/playlist/add", { name: "bad" }), /禁止/);
await assert.rejects(api.kugouRequest(user, "/search", { cookie: "other" }), /覆盖/);
await assert.rejects(api.kugouRequest(user, "/arbitrary"), /覆盖/);
const count = calls.length;
await assert.rejects(api.kugouPlaylistTracks(scope, "character", "not-owned"), /不属于/);
assert.equal(calls.length, count + 1, "unowned playlist must never reach tracks endpoint");
let release;
transport = () => new Promise(resolve => { release = resolve; });
const oldRequest = api.kugouRequest(user, "/search", {});
while (!release) await new Promise(resolve => setTimeout(resolve, 1));
account = "phone-b"; release(Response.json({ status: 1, data: {} }));
await assert.rejects(oldRequest, /账号已切换/); account = "phone-a";
await db.saveCredential(credential("user", "11"));
await assert.rejects(api.kugouRequest(user, "/search"), /身份或 API/);
storageSignal.set("ai_phone_active_account_signal", "other-phone");
await assert.rejects(db.loadListenSettings(account), /其他窗口/); storageSignal.clear();

// Real cloud-list field names, account-bound durable caches and audio fallback.
assert.equal(api.toKugouTrack({ hash, name: "Artist - Title", mixsongid: 456, timelen: 176000 }, scope).kugou.audioId, "456");
transport = async (_url, init) => Response.json({ status: 1, data: { info: [{ listid: 7, name: JSON.parse(init.body).cookie.includes("userid=11") ? "User list" : "Role list", count: 1, global_collection_id: "collection-7" }] } });
await api.kugouPlaylists(scope, "user"); await api.kugouPlaylists(scope, "character");
assert.equal((await api.cachedKugouPlaylists(scope, "user"))[0].name, "User list");
assert.equal((await api.cachedKugouPlaylists(scope, "character"))[0].name, "Role list");
assert.equal(await api.cachedKugouPlaylists(other, "character"), null);
transport = async () => { throw new TypeError("offline"); };
await assert.rejects(api.kugouPlaylists(scope, "user"));
assert.equal((await api.cachedKugouPlaylists(scope, "user"))[0].name, "User list", "offline refresh preserves cache");
await db.saveCredential(credential("user", "11"));
assert.equal(await api.cachedKugouPlaylists(scope, "user"), null, "replaced login cannot reuse the old credential cache");
const audioCalls = [];
transport = async (url, init) => {
  const body = JSON.parse(init.body); audioCalls.push({ url, body });
  if (url.endsWith("/user/playlist")) return Response.json({ status: 1, data: { info: [{ listid: 7, count: 1, global_collection_id: "collection-7" }] } });
  if (url.endsWith("/playlist/track/all/new")) return Response.json({ status: 0, error_code: 20001 }, { status: 502 });
  if (url.endsWith("/playlist/track/all")) { assert.equal(body.id, "collection-7"); return Response.json({ status: 1, data: { songs: [{ hash, name: "Artist - Title", mixsongid: 456, timelen: 176000 }] } }); }
  if (url.endsWith("/song/url/auth/merge")) return Response.json({ status: 1, data: { url: [] } });
  if (url.endsWith("/song/url") && body.quality === "320") return Response.json({ status: 1, url: ["https://trial.test/x"], is_trial: 1 });
  if (url.endsWith("/song/url")) return Response.json({ status: 1, url: [], backupUrl: ["http://cdn.test/full.mp3"] });
  return Response.json({ status: 1, data: {} });
};
assert.equal((await api.kugouPlaylistTracks(scope, "user", "7"))[0].kugou.audioId, "456");
const afterList = audioCalls.length;
await api.kugouPlaylistTracks(scope, "user", "7");
assert.equal(audioCalls.length, afterList, "fresh playlist metadata avoids both network calls");
const tabApi = load("lib/listen-together/kugou.ts", { "./core": core, "./storage": db, "./lyric-content": lyricContent }, { sessionStorage: localStorage });
await tabApi.resolveKugouAudio(scope, track);
const afterSource = audioCalls.length;
await tabApi.resolveKugouAudio(scope, track);
assert.equal(audioCalls.length, afterSource, "same tab can resume a recent signed source");
await tabApi.resolveKugouAudio(scope, track, undefined, true);
assert.ok(audioCalls.length > afterSource, "expired source recovery bypasses cache");
assert.equal((await api.resolveKugouAudio(scope, track)).url, "https://cdn.test/full.mp3");
assert.ok(audioCalls.every(c => c.body.cookie.includes("userid=11")), "fallback never borrows character credentials");

// Missing/invalid lyrics must recover through the real fetch -> parse path.
const originalLrc = "[00:00.00]作曲：Test\n[00:00.50]作曲：Test\n[00:01.00]Hello\n[00:02.00]Hello\n[00:03.00]また会おう";
for (const response of [{ decodeContent: originalLrc }, { data: { decodeContent: originalLrc } }, { content: Buffer.from(originalLrc).toString("base64") }]) {
  const lyricCalls = [];
  transport = async (url, init) => {
    const body = JSON.parse(init.body); lyricCalls.push({ url, body });
    if (url.endsWith("/song/url/auth/merge")) return Response.json({ status: 1, data: { url: "https://cdn.test/full.mp3" } });
    if (url.endsWith("/search/lyric")) return Response.json({ status: 200, errcode: 200, errmsg: "OK", candidates: [{ id: "bad", accesskey: "key" }, { id: "good", accesskey: "key" }] });
    if (url.endsWith("/lyric")) return Response.json(body.id === "bad" ? { status: 1, decodeContent: "" } : { status: 200, error_code: 0, ...response });
    throw new Error("Unexpected lyric request");
  };
  const resolved = await api.resolveKugouAudio(scope, { ...track, lyrics: "[ar:Test]" });
  assert.equal(resolved.track.lyrics, originalLrc);
  const timeline = core.parseListenLyrics(resolved.track.lyrics);
  assert.equal(timeline.length, 5, "translation receives every original timestamp");
  assert.equal(lyricDisplay.uniqueLyricCredits(timeline).length, 4, "only repeated credits are hidden");
  assert.equal(lyricDisplay.uniqueLyricCredits(timeline).filter(line => line.text === "Hello").length, 2, "repeated song lyrics survive");
  assert.deepEqual(lyricCalls.filter(call => new URL(call.url).pathname === "/lyric").map(c => c.body.fmt), ["krc","krc","lrc","lrc"]);
  assert.ok(lyricCalls.every(call => call.body.cookie.includes("userid=11")));
}

// The user's existing same-name list and favorites must never be adopted.
const collectionCalls = []; let dedicatedCreated = false; let hasSong = false;
transport = async (url, init) => {
  const body = JSON.parse(init.body); collectionCalls.push({ url, body });
  if (url.endsWith("/user/playlist")) return Response.json({ status: 1, data: { info: [
    { listid: 1, name: "我喜欢", list_create_userid: 11 },
    { listid: 7, name: "一起听收藏", list_create_userid: 11 },
    ...(dedicatedCreated ? [{ listid: 8, name: "一起听收藏", list_create_userid: 11 }] : [])
  ] } });
  if (url.endsWith("/playlist/add")) { dedicatedCreated = true; return Response.json({ status: 1, data: { listid: 8 } }); }
  if (url.endsWith("/playlist/track/all/new")) return Response.json({ status: 1, data: { songs: hasSong ? [{ hash, songname: "夜行" }] : [] } });
  if (url.endsWith("/playlist/tracks/add")) { assert.equal(body.listid, "8"); hasSong = true; }
  return Response.json({ status: 1 });
};
await api.syncUserCollection(scope, track);
await api.syncUserCollection(scope, track);
assert.equal(collectionCalls.filter(c => c.url.endsWith("/playlist/add")).length, 1);
assert.equal(collectionCalls.filter(c => c.url.endsWith("/playlist/tracks/add")).length, 1);
assert.ok(collectionCalls.every(c => c.body.cookie.includes("userid=11")));
await assert.rejects(api.kugouRequest(await api.kugouContext(scope, "user"), "/playlist/tracks/add", { listid: 7, data: "bad" }), /禁止/);

// Manual collection only grants access to an explicitly selected owned playlist.
const manualAdds = [];
transport = async (url, init) => {
  const body = JSON.parse(init.body);
  if (url.endsWith("/user/playlist")) return Response.json({ status: 1, data: { info: [
    { listid: 21, name: "我的歌单", list_create_userid: 11, count: 0 },
    { listid: 22, name: "收藏的别人歌单", list_create_userid: 999, count: 0 },
  ] } });
  if (url.endsWith("/playlist/track/all/new")) return Response.json({ status: 1, data: { songs: [] } });
  if (url.endsWith("/playlist/tracks/add")) { manualAdds.push(body); return Response.json({ status: 1 }); }
  throw new Error("Unexpected manual collection request");
};
await assert.rejects(api.addUserKugouSong(scope, track, "22"), /自己创建/);
assert.equal(manualAdds.length, 0);
await api.addUserKugouSong(scope, track, "21");
assert.equal(manualAdds[0].listid, "21");
assert.ok(manualAdds[0].cookie.includes("userid=11"));
await assert.rejects(api.kugouRequest(await api.kugouContext(scope, "user"), "/playlist/tracks/add", { listid: "21", data: "bad" }), /禁止/);

// Both official identities consume only measured intervals, with uncached queries.
for (const [owner, userid] of [["user", "11"], ["character:mio", "22"]]) {
  const cred = await db.listenDb.credentials.get(db.credentialKey(account, owner));
  await db.listenDb.officialUploads.put({ id: `official-${userid}`, accountId: account, owner, userid, baseUrl: cfg.baseUrl, revision: cred.revision,
    track: { ...track, kugou: { ...track.kugou, audioId: "456" } }, ms: 30400, consumed: 0, started: false });
}
const officialCalls = []; const totals = new Map();
transport = async (url, init) => {
  const body = JSON.parse(init.body); officialCalls.push({ url, body });
  const uid = body.cookie.includes("userid=11") ? "11" : "22";
  if (url.includes("/user/grade/info?")) {
    if (body.diff_sec != null) totals.set(uid, body.d_sec);
    return Response.json({ status: 1, data: { d_sec: totals.get(uid) || 1200 } });
  }
  return Response.json({ status: 1 });
};
await api.syncOfficialListening(scope);
const beats = officialCalls.filter(c => c.body.diff_sec != null);
assert.equal(beats.length, 2);
assert.ok(beats.every(c => c.body.diff_sec === 30 && c.body.d_sec === 1230));
assert.equal(officialCalls.filter(c => c.body.event === "start").length, 2);
assert.equal(officialCalls.filter(c => c.body.event === "end").length, 0, "heartbeats cannot fabricate song ends");
assert.ok(officialCalls.every(c => c.url.includes("?timestamp=") && c.body.uuid.length === 32));
assert.notEqual(beats[0].body.uuid, beats[1].body.uuid);
assert.ok(beats.some(c => c.body.cookie.includes("userid=11")) && beats.some(c => c.body.cookie.includes("userid=22")));
assert.equal((await db.listenDb.officialUploads.get("official-11")).officialSeconds, 1230);
const sent = officialCalls.length;
await api.syncOfficialListening(scope);
assert.equal(officialCalls.length, sent);
await db.listenDb.officialUploads.update("official-11", { finished: true, completed: true });
await api.syncOfficialListening(scope);
const ends = officialCalls.filter(c => c.body.event === "end");
assert.equal(ends.length, 1);
assert.equal(ends[0].body.duration, 30400);
assert.equal(ends[0].body.state, "完整播放");
await api.syncOfficialListening(scope);
assert.equal(officialCalls.filter(c => c.body.event === "end").length, 1);
await db.listenDb.officialUploads.update("official-11", { ms: 35400 });
transport = async (url, init) => {
  const body = JSON.parse(init.body);
  if (url.includes("/user/grade/info?") && body.diff_sec == null) return Response.json({ status: 1, data: { d_sec: 1230 } });
  throw new Error("ambiguous timeout");
};
await api.syncOfficialListening(scope);
assert.equal((await db.listenDb.officialUploads.get("official-11")).consumed, 35000, "uncertain POST is not retried");
await api.syncOfficialListening(scope);
// CSCC start/end survive failure of the independent cumulative-time query.
await db.listenDb.officialUploads.update("official-11", { started: false, finished: true, endSent: false });
const isolatedEvents = [];
transport = async (url, init) => {
  if (url.includes("/user/grade/info?")) throw Error("grade unavailable");
  isolatedEvents.push(JSON.parse(init.body).event);
  return Response.json({ status: 1 });
};
await api.syncOfficialListening(scope);
assert.deepEqual(isolatedEvents, ["start", "end"]);
await db.listenDb.officialUploads.update("official-11", { ms: 36400 });
await api.syncOfficialListening(scope);
assert.equal((await db.listenDb.officialUploads.get("official-11")).consumed, 35000, "query failures never discard unsubmitted credit");
await db.listenDb.officialUploads.update("official-11", { ms: 35400 });
// A credential replacement never receives a previous login's intervals.
const oldOfficial = await db.listenDb.officialUploads.get("official-22");
await db.listenDb.officialUploads.update(oldOfficial.id, { ms: 60400 });
const replacement = await db.listenDb.credentials.get(db.credentialKey(account, "character:mio"));
await db.saveCredential({ ...replacement, revision: randomUUID() });
let staleCalls = 0;
transport = async () => { staleCalls++; throw Error("must not send"); };
await api.syncOfficialListening(scope);
assert.equal(staleCalls, 0);
await db.saveCredential(replacement);
// Creation results cannot redirect writes into an existing list.
await db.listenDb.userCollections.clear();
let unsafeAdds = 0;
transport = async (url) => {
  if (url.endsWith("/user/playlist")) return Response.json({ status: 1, data: { info: [{ listid: 7, name: "一起听收藏", list_create_userid: 11 }] } });
  if (url.endsWith("/playlist/add")) return Response.json({ status: 1, data: { listid: 7 } });
  unsafeAdds++; return Response.json({ status: 1 });
};
await assert.rejects(api.syncUserCollection(scope, track), /待确认/);
await assert.rejects(api.syncUserCollection(scope, track), /待确认/);
assert.equal(unsafeAdds, 0);
await db.listenDb.userCollections.clear();
await db.listenDb.officialUploads.clear();

// Atomic IDB leases: separate callers cannot both become owner; fencing rejects old stats writes.
const claims = await Promise.all([db.claimLease("test-lock", "one", 10000), db.claimLease("test-lock", "two", 10000)]);
assert.equal(claims.filter(Boolean).length, 1);
await db.releaseLease("test-lock", "two"); assert.equal(await db.claimLease("test-lock", "three", 10000), false);
await db.releaseLease("test-lock", "one"); assert.equal(await db.claimLease("test-lock", "three", 10000), true);
await db.claimLease(`player:${account}`, "player-one", 10000);
const midnight = new Date(2026, 11, 14, 0, 0, 1).getTime();
const tick = { scope, track, owner: "player-one", tick: "same-tick", session: "real-session", start: midnight - 2000, end: midnight, play: true, loop: false };
await Promise.all([db.recordListenTick(tick), db.recordListenTick(tick)]);
const stats = await db.loadListenStats(scope);
assert.equal(stats.find(s => s.day === "total").ms, 2000);
assert.equal((await db.loadUserListenStats(account)).find(s => s.day === "total").ms, 2000);
assert.equal((await db.listenDb.historyUploads.toArray()).length, 2, "one durable cloud history record per identity");
const measuredOfficial = await db.listenDb.officialUploads.toArray();
assert.equal(measuredOfficial.length, 2, "same real sampling transaction queues both official identities");
assert.ok(measuredOfficial.every(r => r.ms === 2000 && r.consumed === 0), "duplicate ticks cannot inflate official seconds");
assert.equal((await db.listenDb.collectionUploads.toArray()).length, 1, "co-listened song is durably queued for the user collection");
assert.equal(stats.find(s => s.day === core.localListenDay(midnight - 2000)).ms, 1000);
assert.equal(stats.find(s => s.day === core.localListenDay(midnight)).ms, 1000);
assert.equal(stats.find(s => s.day === `track:${track.id}`).plays, 1);
const pendingUploads = await db.listenDb.historyUploads.toArray();
for (const row of pendingUploads) await db.listenDb.historyUploads.update(row.id, { track: { ...row.track, kugou: { ...row.track.kugou, audioId: "456" } } });
const historyCalls = [];
transport = async (url, init) => { historyCalls.push({ url, body: JSON.parse(init.body) }); return Response.json({ status: 1 }); };
transport = async () => { throw new TypeError("offline"); };
await api.syncListenHistory(scope);
assert.equal((await db.listenDb.historyUploads.where("state").equals("pending").toArray()).length, 2, "offline history remains available for retry");
transport = async (url, init) => { historyCalls.push({ url, body: JSON.parse(init.body) }); return Response.json({ status: 1 }); };
await api.syncListenHistory(scope); await api.syncListenHistory(scope);
assert.equal(historyCalls.length, 2, "successful uploads are never resent");
assert.ok(historyCalls.some(c => c.body.cookie.includes("userid=11")));
assert.ok(historyCalls.some(c => c.body.cookie.includes("userid=22")));
assert.ok(historyCalls.every(c => c.url.endsWith("/playhistory/upload") && c.body.mxid === 456));
await db.recordListenTick({ ...tick, tick: "wrong-owner", owner: "player-two" });
assert.equal((await db.loadListenStats(scope)).find(s => s.day === "total").ms, 2000);
assert.equal((await db.loadListenStats(other)).length, 0);
await db.recordListenTick({ ...tick, tick: "loop", start: midnight, end: midnight, play: false, loop: true });
assert.equal((await db.loadListenStats(scope)).find(s => s.day === `track:${track.id}`).loops, 1);

// Notes: full audio attachment, one analysis under contention, replay cache, scoped fallback.
let modelCalls = 0; let modelMode = "ok"; let payloadSeen;
const configs = [{ id: "model", apiKey: "test-key", defaultModel: "test-audio" }];
const notes = load("lib/listen-together/notes.ts", {
  "../settings-storage": { loadApiConfigs: () => configs, loadBindingConfig: () => ({}), resolveBinding: () => ({ apiConfigId: "model" }) },
  "../llm-provider-adapter": { buildProviderRequest: (_config, _preset, messages) => ({ providerKind: "openai-compatible", body: { testPrompt: messages } }), parseProviderResponse: (_kind, value) => ({ content: value.content }) },
  "../llm-http": { fetchLlmPayload: async payload => { modelCalls++; payloadSeen = payload; if (modelMode === "fail-audio" && JSON.stringify(payload).includes("input_audio")) return new Response("", { status: 400 }); return Response.json({ content: JSON.stringify({ mood: "温柔流行", impression: "想和你再听一遍", sections: [{ at: 30, kind: "chorus", label: "听感" }] }) }); } },
  "./core": core, "./storage": db, "./runtime": runtime, "./kugou": api,
});
await db.saveListenSettings(account, { ...cfg, noteApiId: "model", audioMode: "openai" });
transport = async () => new Response(new Uint8Array([1, 2, 3, 4]), { headers: { "content-type": "audio/mpeg" } });
const both = await Promise.all([notes.ensureListenNote(scope, track, "https://audio.test/track.mp3"), notes.ensureListenNote(scope, track, "https://audio.test/track.mp3")]);
assert.equal(modelCalls, 1); assert.equal(both.filter(Boolean).length, 1);
assert.equal((await notes.ensureListenNote(scope, track, "https://audio.test/track.mp3")).source, "audio");
assert.equal(modelCalls, 1, "replays must not spend model quota");
assert.equal(payloadSeen.body.messages[0].content[1].input_audio.data, "AQIDBA==", "entire audio must reach the audio model");
modelMode = "fail-audio";
const fallback = await notes.ensureListenNote(other, { ...track, listenScope: other }, "https://audio.test/track.mp3");
assert.equal(fallback.source, "lyrics"); assert.equal(modelCalls, 3);
assert.notEqual(fallback.id, both.find(Boolean).id);
assert.equal((await db.listNotes(scope)).length, 1); assert.equal((await db.listNotes(other)).length, 1);
await db.saveListenSettings(account, { ...cfg, noteApiId: "", audioMode: "off" });
const textOnlyTrack = { ...track, id: `kugou_${"B".repeat(32)}`, kugou: { hash: "B".repeat(32) } };
const textOnly = await notes.ensureListenNote(scope, textOnlyTrack, "");
assert.equal(textOnly.source, "lyrics"); assert.equal(modelCalls, 4, "missing audio model must reuse the role-bound text model");
assert.ok(payloadSeen.body.testPrompt[0].content.includes(track.lyrics), "text fallback includes all lyrics");
await db.saveListenSettings(account, { ...cfg, noteApiId: "__disabled__", audioMode: "off" });
await notes.ensureListenNote(scope, { ...textOnlyTrack, id: `kugou_${"C".repeat(32)}` }, "");
assert.equal(modelCalls, 4, "explicitly disabled analysis must not spend quota");

// Diary music survives normalization and replacement without changing diary text.
const diaryValues = new Map();
const diaryTypes = load("lib/diary-entry-types.ts");
const diaryStorage = load("lib/diary-entry-storage.ts", {
  "./kv-db": { kvGet: key => diaryValues.get(key), kvSet: (key, value) => diaryValues.set(key, value), kvRemove: key => diaryValues.delete(key), registerKvMigration() {} },
  "./life/life-storage": { loadVirtualLifeState: () => ({ settings: {} }) }, "./diary-entry-types": diaryTypes,
});
const musicDiary = diaryStorage.createDiaryEntry({ characterId: scope.characterId, characterName: "Mio", title: "一起听", body: "原来的正文", blocks: [], music: track });
assert.equal(diaryStorage.loadDiaryEntries()[0].music.id, track.id);
diaryStorage.updateDiaryEntry(musicDiary.id, { music: secondTrack });
assert.equal(diaryStorage.loadDiaryEntries()[0].music.id, secondTrack.id);
assert.equal(diaryStorage.loadDiaryEntries()[0].body, "原来的正文");
assert.equal(diaryStorage.loadDiaryEntries()[0].createdAt, musicDiary.createdAt);

// Explicit lyric translation: exact row alignment, durable replay and cancellation.
let translationCalls = 0; let translationReply;
const translator = load("lib/listen-together/translation.ts", {
  "../settings-storage": { loadApiConfigs: () => configs, loadBindingConfig: () => ({}), resolveBinding: () => ({ apiConfigId: "model" }) },
  "../llm-provider-adapter": { buildProviderRequest: (_config, _preset, messages) => ({ providerKind: "openai-compatible", body: { messages } }), parseProviderResponse: (_kind, value) => ({ content: value.content }) },
  "../llm-http": { fetchLlmPayload: async payload => {
    translationCalls++;
    if (translationReply) return translationReply(payload);
    const input = JSON.parse(payload.body.messages[0].content.split("\n").at(-1));
    return Response.json({ content: JSON.stringify({ lines: input.map(row => ({ index: row.index, zh: `译文${row.index}` })) }) });
  } }, "./core": core, "./storage": db,
});
await db.saveListenSettings(account, { ...cfg, together: false });
const language = Buffer.from(JSON.stringify({content:[{type:0,lyricContent:[["roman"]]},{type:1,lyricContent:[["你好"],[""]]}]})).toString("base64");
const krc = lyricContent.readOfficialKrc({decodeContent: "[language:" + language + "]\n[1250,500]<0,200,0>Hel<200,300,0>lo\n[2100,100]World"});
assert.equal(core.parseListenLyrics(krc.lyrics)[0].at, 1.25);
assert.equal(krc.officialTranslations.Hello, "你好");
assert.equal(krc.officialTranslations.World, undefined);
assert.equal((await translator.translateMusicLyrics(scope, {...track,...krc})).Hello, "你好");
assert.equal(Object.keys(await translator.translateMusicLyrics(scope, track)).length, 0);
assert.equal(translationCalls, 0);
const foreignTrack = { ...track, kugou: undefined, lyrics: "[00:01]Hello\n[00:02]こんにちは\n[00:03]Hello" };
const translated = await translator.translateMusicLyrics(scope, foreignTrack);
assert.equal(translated.Hello, "译文0"); assert.equal(translated["こんにちは"], "译文1");
await translator.translateMusicLyrics(scope, foreignTrack); assert.equal(translationCalls, 1, "replay uses translation cache");
await assert.rejects(translator.translateMusicLyrics(other, foreignTrack), /变更/);
let finishTranslation; let startedTranslation;
const translationStarted = new Promise(resolve => { startedTranslation = resolve; });
translationReply = () => new Promise(resolve => { finishTranslation = resolve; startedTranslation(); });
const cancelledTranslation = new AbortController();
const lateTrack = { ...foreignTrack, id: "late-translation" };
const lateTranslation = translator.translateMusicLyrics(scope, lateTrack, cancelledTranslation.signal);
await translationStarted; cancelledTranslation.abort(); finishTranslation(Response.json({ content: JSON.stringify({ lines: [{ index: 0, zh: "晚到" }, { index: 1, zh: "晚到" }] }) }));
await assert.rejects(lateTranslation, /取消/);
assert.equal(await db.listenDb.translations.get(translator.translationId(scope, lateTrack)), undefined);
translationReply = async () => Response.json({ content: JSON.stringify({ lines: [{ index: 0, zh: "漏行" }] }) });
await assert.rejects(translator.translateMusicLyrics(scope, lateTrack), /行数/);
assert.equal(await db.listenDb.translations.get(translator.translationId(scope, lateTrack)), undefined);
await db.saveListenSettings(account, { ...cfg, noteApiId: "__disabled__" });

runtime.updateListenSnapshot({ scope, track, playing: true, seconds: 31, duration: 200, updatedAt: Date.now() });
assert.match(runtime.buildListenContext("mio"), /31.0秒/); assert.equal(runtime.buildListenContext("other"), "");
runtime.cacheListenNote({ ...both.find(Boolean), impression: "LONG_PRIVATE_NOTE_DO_NOT_INJECT", mood: "LONG_MOOD" });
assert.ok(!runtime.buildListenContext("mio").includes("LONG_PRIVATE_NOTE"));
assert.ok(runtime.buildListenContext("mio").length < 600);
assert.ok(!runtime.buildListenContext("mio").includes("歌词"));
assert.ok(!runtime.buildListenContext("mio").includes("想听这一句"));
runtime.updateListenSnapshot({ scope, track: {...track, genre:"爵士"}, playing:true, seconds:32, duration:200, updatedAt:Date.now() });
assert.match(runtime.buildListenContext("mio"), /爵士/);
runtime.updateListenSnapshot({ scope, track, playing:true, seconds:32, duration:200, updatedAt:Date.now()-30000 });
assert.equal(runtime.buildListenContext("mio"), "", "stale playback is excluded");
runtime.updateListenSnapshot({ scope, track, playing: false, seconds: 31, duration: 200, updatedAt: Date.now() });
assert.equal(runtime.buildListenContext("mio"), "");
runtime.updateListenSnapshot(null); assert.equal(runtime.buildListenContext("mio"), "", "solo mode carries no music context");
runtime.updateListenSnapshot({ scope, track, playing: true, seconds: 31, duration: 200, updatedAt: Date.now() });
account = "phone-b"; assert.equal(runtime.getListenSnapshot(), null); account = "phone-a";

// Character writes degrade to local pending remarks; never claim a failed remote write succeeded.
const definitions = load("lib/listen-together/definitions.ts");
const tool = load("lib/listen-together/tools.ts", {
  "../internal-capability-storage": { getInternalCapability: () => ({ enabled: true, mode: "auto" }) },
  "../account-client": { loadActiveAccountId: () => account }, "../music-control-bridge": { getMusicControlBridge: () => null },
  "../chat-storage": { loadChatSessions: () => [{ id: "s", characterId: "mio" }], resolveSessionCharacterId: s => s.characterId, pushChatMessage: () => {} },
  "../character-storage": { loadCharacters: () => [{ id: "mio", name: "百百木澪" }] }, "./definitions": definitions, "./storage": db, "./core": core,
  "./runtime": runtime, "./kugou": { ...api, addCharacterKugouSong: async () => { throw Error("offline"); } },
});
const pending = await tool.saveCharacterMusic(scope, track, "留在自己的独立收藏里");
assert.equal(pending.remote, "pending"); assert.equal((await db.listCharacterMusic(other)).length, 0);
assert.equal((await db.listCharacterMusic(scope))[0].remark, "留在自己的独立收藏里");
const denied = await tool.executeListenTool({ name: "share_music_to_user", args: {} }, { appId: "chat", characterId: "mio", sessionId: "other-session" });
assert.equal(denied.success, false);
const quotes = load("lib/listen-together/quote.ts", {
  "./storage": db, "../chat-storage": { loadChatSessions: () => [{ id: "quote-session", characterId: "mio", updatedAt: "2026-12-13" }, { id: "foreign-session", characterId: "other" }], resolveSessionCharacterId: s => s.characterId },
});
quotes.quoteListenLyric(scope, track, "想听这一句", 30);
assert.equal(quotes.consumeListenQuote("foreign-session"), "");
assert.match(quotes.consumeListenQuote("quote-session"), /想听这一句.*夜行/);
assert.equal(quotes.consumeListenQuote("quote-session"), "", "quotes are consumed once");
quotes.quoteListenLyric(scope, track, "想听这一句", 30); account = "phone-b";
assert.equal(quotes.consumeListenQuote("quote-session"), "", "account switch discards a pending quote"); account = "phone-a";

// Invitations do not opt the listener in until confirmed; exit keeps audio intact.
let inviteTrack = track; let plays = 0; let pauses = 0; let delayedPlay;
const inviteBridge = { getState: () => ({ currentTrack: inviteTrack }), pause: () => { pauses++; }, stop: () => { inviteTrack = null; }, playTrack: async next => { plays++; inviteTrack = next; if (delayedPlay) await delayedPlay; return { ok: true, track: next }; } };
const invitations = load("lib/listen-together/invitation.ts", {
  "../account-client": { loadActiveAccountId: () => account }, "../music-control-bridge": { getMusicControlBridge: () => inviteBridge },
  "./kugou": { searchKugou: async () => [track] }, "./storage": db, "./runtime": runtime,
});
assert.equal(db.DEFAULT_LISTEN_SETTINGS.together, false);
await db.saveListenSettings(account, { ...cfg, together: false });
await invitations.acceptListenInvitation({ accountId: account, track }, "mio", () => true, () => {});
assert.equal((await db.loadListenSettings(account)).together, true);
assert.equal(plays, 0, "joining the current song preserves its playback progress");
await invitations.exitTogether(account);
assert.equal((await db.loadListenSettings(account)).together, false);
assert.equal(pauses, 0, "exit together does not pause solo playback");
await assert.rejects(invitations.acceptListenInvitation({ accountId: account, track }, "mio", () => false, () => {}), /取消/);
assert.equal((await db.loadListenSettings(account)).together, false);
let completePlay; let startedPlay;
const started = new Promise(resolve => { startedPlay = resolve; });
delayedPlay = new Promise(resolve => { completePlay = resolve; });
inviteTrack = null; let validInvitation = true;
const pendingInvite = invitations.acceptListenInvitation({ accountId: account, track }, "mio", () => validInvitation, () => startedPlay());
await started;
await assert.rejects(invitations.acceptListenInvitation({ accountId: account, track }, "other", () => true, () => {}), /正在处理/);
validInvitation = false; completePlay();
await assert.rejects(pendingInvite, /取消/);
assert.equal((await db.loadListenSettings(account)).together, false, "late playback cannot revive a cancelled invitation");
assert.equal(pauses, 1);
delayedPlay = null;
await db.saveListenSettings(account, cfg);
await assert.rejects(invitations.acceptListenInvitation({ accountId: account, track }, "other", () => true, () => {}), /先退出/);
await invitations.exitTogether(account);
await invitations.acceptListenInvitation({ accountId: account, track }, "other", () => true, () => {});
assert.equal(inviteTrack.listenScope.characterId, "other");
assert.equal((await db.loadListenSettings(account)).characterId, "other");
await invitations.exitTogether(account);
await db.saveListenSettings(account, cfg);

// Overlay focus guard blocks accidental restoration, but honors deliberate typing.
const focusDocument = new EventTarget();
class FocusElement extends EventTarget { matches() { return true; } blur() { this.blurred = true; focusDocument.activeElement = null; } }
const input = new FocusElement(); focusDocument.activeElement = input;
const overlay = load("lib/music-overlay-interaction.ts", {}, { document: focusDocument, HTMLElement: FocusElement });
let prevented = 0; let stopped = 0;
overlay.stopMusicOverlayEvent({ preventDefault: () => prevented++, stopPropagation: () => stopped++ });
assert.equal(prevented, 1); assert.equal(stopped, 1); assert.ok(input.blurred);
function focusEvent(type) { const event = new Event(type); Object.defineProperty(event, "target", { value: input }); focusDocument.dispatchEvent(event); }
input.blurred = false; focusDocument.activeElement = input; focusEvent("focusin");
assert.ok(input.blurred, "an accidental focus return is blurred during an overlay gesture");
input.blurred = false; focusEvent("pointerdown"); focusDocument.activeElement = input; focusEvent("focusin");
assert.equal(input.blurred, false, "an intentional tap on the composer remains usable");

// Broken remote artwork becomes an icon; changing songs can load a fresh cover.
let failedArtwork = "";
const jsx = { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) };
const artwork = load("components/music/music-artwork.tsx", {
  "@/lib/music-artwork": artworkHelpers,
  react: { useState: () => [failedArtwork, value => { failedArtwork = value; }] },
  "react/jsx-runtime": jsx, "lucide-react": { Music2: () => null, UserRound: () => null },
});
let cover = artwork.MusicArtwork({ src: "http://cover.test/{size}/broken.jpg" });
assert.equal(cover.type, "img"); assert.equal(cover.props.src, "https://cover.test/400/broken.jpg");
assert.equal(cover.props.referrerPolicy, "no-referrer");
cover.props.onError();
assert.equal(artwork.MusicArtwork({ src: "http://cover.test/{size}/broken.jpg" }).type, "span");
assert.equal(artwork.MusicArtwork({ src: "https://cover.test/next.jpg" }).type, "img");
assert.equal(artwork.MusicArtwork({ src: "" }).type, "span");
assert.equal(artworkHelpers.normalizeMusicArtwork("//cover.test/{size}/x.jpg"), "https://cover.test/400/x.jpg");

// Permanent close survives song changes/reload and is scoped to this phone account.
const floatPrefs = new Map();
const floatSettings = load("lib/music-float-settings.ts", { "./kv-db": { kvGet: key => floatPrefs.get(key), kvSet: (key, value) => floatPrefs.set(key, value) }, "./account-client": { loadActiveAccountId: () => account } });
floatSettings.saveMusicFloatEnabled(false); assert.equal(floatSettings.loadMusicFloatEnabled(), false);
account = "phone-b"; assert.equal(floatSettings.loadMusicFloatEnabled(), true);
account = "phone-a"; assert.equal(floatSettings.loadMusicFloatEnabled(), false);
floatSettings.saveMusicFloatEnabled(true); assert.equal(floatSettings.loadMusicFloatEnabled(), true);

// A lifetime Web Lock survives a throttled tab's IDB lease expiry.
await db.releaseLease(`player:${account}`, "player-one");
const locks = new Set();
const navigator = { locks: { request: async (name, _options, callback) => {
  if (locks.has(name)) return callback(null);
  locks.add(name); try { return await callback({ name }); } finally { locks.delete(name); }
} } };
const playerModule = (extra = {}, storage = db, effects = []) => load("lib/listen-together/player.ts", {
  react: { useEffect: fn => effects.push(fn) }, "../heartbeat/events": { notifyHeartbeatEvent: () => {} },
  "./core": core, "./storage": storage, "./runtime": runtime, "./kugou": { syncListenHistory: async () => {}, syncOfficialListening: async () => {}, syncListenCollections: async () => {} },
}, { navigator, ...extra });
const firstPlayer = playerModule(); const secondPlayer = playerModule();
await firstPlayer.claimListenPlayer(scope);
const abortedClaim = new AbortController(); abortedClaim.abort();
await assert.rejects(firstPlayer.claimListenPlayer(scope, abortedClaim.signal), /取消/);
assert.ok(locks.has(`ai-phone-listen-player:${account}`), "cancelled replacement must not release a playing owner's lock");
await db.listenDb.leases.update(`player:${account}`, { until: 0 });
await assert.rejects(secondPlayer.claimListenPlayer(scope), /另一窗口/);
firstPlayer.releaseListenPlayer(); await new Promise(resolve => setTimeout(resolve, 15));
await secondPlayer.claimListenPlayer(scope); secondPlayer.releaseListenPlayer(); await new Promise(resolve => setTimeout(resolve, 15));

let finishClaim; let enteredClaim;
const entered = new Promise(resolve => { enteredClaim = resolve; });
const blocked = new Promise(resolve => { finishClaim = resolve; });
const stoppingPlayer = playerModule({}, { ...db, claimLease: async (...args) => { enteredClaim(); await blocked; return db.claimLease(...args); } });
const inFlightClaim = stoppingPlayer.claimListenPlayer(scope);
await entered; stoppingPlayer.releaseListenPlayer(); finishClaim();
await assert.rejects(inFlightClaim, /取消/);
await new Promise(resolve => setTimeout(resolve, 15));
await secondPlayer.claimListenPlayer(scope); secondPlayer.releaseListenPlayer(); await new Promise(resolve => setTimeout(resolve, 15));
const cancelled = new AbortController(); cancelled.abort();
await assert.rejects(firstPlayer.claimListenPlayer(scope, cancelled.signal), /取消/);
await new Promise(resolve => setTimeout(resolve, 15));
await secondPlayer.claimListenPlayer(scope); secondPlayer.releaseListenPlayer(); await new Promise(resolve => setTimeout(resolve, 15));

// Real runtime sampling: pause, seeking and stalls do not add listening time.
let clock = Date.now();
class PlayerClock extends Date { static now() { return clock; } }
const doc = new EventTarget(); doc.hidden = false;
const effects = []; const interval = []; const samples = [];
const audio = Object.assign(new EventTarget(), { currentTime: 0, duration: 200, paused: false, seeking: false, readyState: 4, pause() { this.paused = true; } });
const sampledPlayer = playerModule({ navigator: {}, document: doc, Date: PlayerClock, setInterval: fn => { interval.push(fn); return interval.length; }, clearInterval: () => {} }, { ...db, recordListenTick: async input => { samples.push(input); await db.recordListenTick(input); } }, effects);
await sampledPlayer.claimListenPlayer(scope);
sampledPlayer.useListenRuntime({ current: audio }, track, true, 0, 200, () => audio.pause());
const cleanup = effects.map(fn => fn());
const advance = async (seconds, patch = {}) => { clock += 1000; Object.assign(audio, { currentTime: seconds }, patch); interval.at(-1)(); await new Promise(resolve => setTimeout(resolve, 25)); };
await advance(1); assert.equal(samples.length, 1); assert.equal(samples[0].play, true);
await advance(2, { paused: true }); assert.equal(samples.length, 1);
await advance(80, { paused: false, seeking: true }); assert.equal(samples.length, 1);
await advance(80, { seeking: false }); assert.equal(samples.length, 1);
await advance(81); assert.equal(samples.length, 2); assert.equal(samples[1].play, false);
doc.hidden = true; doc.dispatchEvent(new Event("visibilitychange")); assert.equal(audio.paused, false, "hiding a WebView keeps music playing");
cleanup.forEach(fn => fn?.()); sampledPlayer.releaseListenPlayer();

// Exercise the real MusicProvider callbacks with an event-driven audio element.
const hooks = []; let hookIndex = 0; let effectsToRun = []; let liveBridge; let realAudio; let soloNotes = 0;
const reactHarness = {
  createContext: () => ({ Provider: "provider" }), useContext: () => null,
  useState: initial => { const index = hookIndex++; if (!(index in hooks)) hooks[index] = typeof initial === "function" ? initial() : initial; return [hooks[index], next => { hooks[index] = typeof next === "function" ? next(hooks[index]) : next; }]; },
  useRef: initial => { const index = hookIndex++; return hooks[index] ||= { current: initial }; },
  useCallback: fn => fn, useMemo: fn => fn(),
  useEffect: (fn, dependencies) => {
    const index = hookIndex++; const old = hooks[index];
    if (!old || dependencies?.some((value, i) => !Object.is(value, old.dependencies?.[i]))) {
      hooks[index] = { dependencies, cleanup: old?.cleanup };
      effectsToRun.push(() => { hooks[index].cleanup?.(); hooks[index].cleanup = fn(); });
    }
  },
};
class QueueAudio {
  constructor() { realAudio = this; this.handlers = new Map(); this.paused = true; this.currentTime = 0; this.duration = 200; this.readyState = 1; this.src = ""; }
  get currentSrc() { return this.src; }
  getAttribute(name) { return name === "src" ? this.src || null : null; }
  removeAttribute(name) { if (name === "src") this.src = ""; }
  load() {}
  addEventListener(name, fn) { this.handlers.set(name, fn); }
  play() { this.paused = false; this.handlers.get("play")?.(); return Promise.resolve(); }
  pause() { this.paused = true; this.handlers.get("pause")?.(); }
}
const native = load("lib/native-music.ts", {"./uuid": {uuid: randomUUID}}, {Audio: QueueAudio, EventTarget, location:{href:"https://test.invalid/"}});
{ const sent = [];
window.AndroidShell = {nativeMusic: json => sent.push(JSON.parse(json))};
const media = native.createMusicAudio();
media.src = "https://audio.test/full.mp3";
await media.play();
const state = (event, playing, position) => window.dispatchEvent(new CustomEvent("native-music-state", {detail:{id:sent[0].id,event,playing,position,duration:200000}}));
state("play",true,0);
state("progress",false,34000);
assert.equal(media.paused,false);
assert.equal(media.currentTime,34);
state("pause",false,35000);
state("progress",true,35000);
assert.equal(media.paused,true);
assert.deepEqual(sent.map(c=>c.action),["open"]);
media.src = "";
delete window.AndroidShell; }
const musicProvider = load("lib/music-context.tsx", {
  "./native-music": native,
  react: reactHarness, "react/jsx-runtime": jsx,
  "./music-lyric-translation": { useLyricTranslation: () => ({ mode: "original", lines: {}, status: "", setMode: () => {} }) },
  "./music-storage": { getAudioBlob: async () => null, markTrackPlayed: async () => {} },
  "./music-service": {}, "./kv-db": { kvGet: () => null, kvSet: () => {}, registerKvMigration: () => {} },
  "./account-client": { loadActiveAccountId: () => account },
  "./listen-together/kugou": { resolveKugouAudio: async (_scope, song) => ({ track: song, url: "https://audio.test/full.mp3", urls: ["https://audio.test/full.mp3"] }) },
  "./listen-together/notes": { ensureListenNote: async () => { soloNotes++; } },
  "./listen-together/storage": db,
  "./listen-together/player": { claimListenPlayer: async () => {}, releaseListenPlayer: () => {}, useListenRuntime: () => {}, recordListenLoop: async () => {} },
  "./music-control-bridge": { registerMusicControlBridge: bridge => { liveBridge = bridge; } },
  "./music-queue": queueHelpers, "./music-float-settings": floatSettings,
}, { Audio: QueueAudio, document: doc });
let controls;
function renderMusic() {
  hookIndex = 0; effectsToRun = [];
  controls = musicProvider.MusicProvider({ children: null }).props.value;
  effectsToRun.forEach(fn => fn());
}
await db.saveListenSettings(account, { ...cfg, together: false });
renderMusic();
assert.equal((await liveBridge.playPlaylist([track, secondTrack, thirdTrack], "second")).ok, true);
renderMusic();
assert.deepEqual(Array.from(liveBridge.getState().queue, song => song.id), [track.id, "second", "third"]);
assert.equal(liveBridge.getState().currentTrack.id, "second");
realAudio.handlers.get("loadedmetadata")();
await new Promise(resolve => setTimeout(resolve, 20)); assert.ok(soloNotes > 0, "solo playback still generates independent notes");
realAudio.handlers.get("ended")(); await new Promise(resolve => setTimeout(resolve, 20)); renderMusic();
assert.equal(liveBridge.getState().currentTrack.id, "third", "the audio ended event advances through the full playlist");
controls.setPlayMode("shuffle"); renderMusic();
liveBridge.next(); await new Promise(resolve => setTimeout(resolve, 20)); renderMusic();
assert.notEqual(liveBridge.getState().currentTrack.id, "third", "actual shuffle next never repeats the current track");
controls.setFloatEnabled(false); renderMusic();
assert.equal(controls.floatEnabled, false); assert.equal(realAudio.paused, false, "permanent overlay close keeps music playing");
await liveBridge.playTrack(track); renderMusic(); assert.equal(controls.floatEnabled, false, "a new song does not reopen disabled floating controls");
// A cold restart restores the entire playlist and position without fetching/playing audio.
realAudio.currentTime = 65; realAudio.handlers.get("timeupdate")(); controls.setPlayMode("repeat-one"); renderMusic();
realAudio.currentTime = 67;
window.dispatchEvent(new Event("pagehide")); // Last media advancement before React renders again.
for (const hook of hooks) hook?.cleanup?.();
hooks.length = 0; renderMusic();
assert.equal(controls.currentTrack.id, track.id);
assert.equal(controls.playMode, "repeat-one");
assert.equal(liveBridge.getState().currentTime, 67);
assert.equal(controls.queue.length, 3);
assert.equal(realAudio.src, ""); assert.equal(realAudio.paused, true); assert.equal(controls.isPlaying, false);
liveBridge.resume(); await new Promise(resolve => setTimeout(resolve, 20));
realAudio.handlers.get("loadedmetadata")(); renderMusic();
assert.equal(realAudio.currentTime, 67, "explicit resume resolves a fresh URL and seeks to the saved position");
assert.equal(realAudio.paused, false);
realAudio.handlers.get("error")();
await new Promise(resolve => setTimeout(resolve, 20));
realAudio.handlers.get("loadedmetadata")(); renderMusic();
assert.equal(realAudio.currentTime, 67, "refreshing a failed stream preserves progress");
assert.equal(realAudio.paused, false);
account = "phone-b"; window.dispatchEvent(new Event("active-account-changed")); renderMusic();
assert.equal(controls.currentTrack, null); assert.equal(realAudio.paused, true);
account = "phone-a"; window.dispatchEvent(new Event("active-account-changed")); renderMusic();
assert.equal(controls.currentTrack.id, track.id); assert.equal(controls.isPlaying, false);
assert.equal(liveBridge.getState().currentTime, 67);
for (const hook of hooks) hook?.cleanup?.();
// The lyric preference survives player unmount, and new tracks translate automatically.
hooks.length = 0; let translatedSongs = [];
const lyricsHook = load("lib/music-lyric-translation.ts", {
  react: reactHarness,
  "@/lib/account-client": { loadActiveAccountId: () => account },
  "@/lib/listen-together/storage": db,
  "@/lib/listen-together/translation": { translateMusicLyrics: async (_scope, song) => { translatedSongs.push(song.id); return { hello: "你好" }; } },
});
function renderLyrics(song) {
  hookIndex = 0; effectsToRun = [];
  const state = lyricsHook.useLyricTranslation(song); effectsToRun.forEach(fn => fn()); return state;
}
let lyricState = renderLyrics({...track,...krc}); assert.equal(lyricState.mode, "bilingual"); assert.equal(lyricState.lines.Hello,"你好");
lyricState.setMode("bilingual"); renderLyrics(track);
await new Promise(resolve => setTimeout(resolve, 20));
for (const hook of hooks) hook?.cleanup?.(); hooks.length = 0;
lyricState = renderLyrics(secondTrack);
assert.equal(lyricState.mode, "bilingual");
await new Promise(resolve => setTimeout(resolve, 20));
assert.deepEqual(translatedSongs, []);
for (const hook of hooks) hook?.cleanup?.();
await db.listenDb.delete();
console.log("Listen together: account cookies, stale requests, role ownership, lifetime/IDB locks, real playback/seek/pause/stall/midnight stats, audio/lyrics notes, replay cache, isolated context and remote-write fallback passed.");
