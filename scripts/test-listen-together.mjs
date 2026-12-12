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
const localStorage = { getItem: key => storageSignal.get(key) ?? null };
let transport = async () => new Response(JSON.stringify({ status: 1, data: {} }));
function load(file, mocks = {}, extra = {}) {
  const compiled = ts.transpileModule(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { module, exports: module.exports, require: name => { assert.ok(name in mocks, `unexpected import: ${name}`); return mocks[name]; },
    console, crypto: { randomUUID }, Event, CustomEvent, window, localStorage, Date, setTimeout, clearTimeout, setInterval, clearInterval, AbortController, URL, Response, btoa,
    fetch: (...args) => transport(...args), ...extra }, { filename: file });
  return module.exports;
}
const core = load("lib/listen-together/core.ts");
const db = load("lib/listen-together/storage.ts", { dexie: Dexie, "../account-client": { loadActiveAccountId: () => account }, "./types": core });
const runtime = load("lib/listen-together/runtime.ts", { "../account-client": { loadActiveAccountId: () => account }, "./core": core });
const api = load("lib/listen-together/kugou.ts", { "./core": core, "./storage": db });
const scope = { accountId: account, characterId: "mio" };
const other = { accountId: account, characterId: "other" };
const cfg = { ...db.DEFAULT_LISTEN_SETTINGS, baseUrl: "https://music.test", characterId: "mio", together: true };
const hash = "A".repeat(32);
const track = api.toKugouTrack({ hash, songname: "夜行", singername: "Test", duration: 200 }, scope);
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

// Atomic IDB leases: separate callers cannot both become owner; fencing rejects old stats writes.
const claims = await Promise.all([db.claimLease("test-lock", "one", 10000), db.claimLease("test-lock", "two", 10000)]);
assert.equal(claims.filter(Boolean).length, 1);
await db.releaseLease("test-lock", "two"); assert.equal(await db.claimLease("test-lock", "three", 10000), false);
await db.releaseLease("test-lock", "one"); assert.equal(await db.claimLease("test-lock", "three", 10000), true);
await db.claimLease(`player:${account}`, "player-one", 10000);
const midnight = new Date(2026, 11, 14, 0, 0, 1).getTime();
const tick = { scope, track, owner: "player-one", tick: "same-tick", start: midnight - 2000, end: midnight, play: true, loop: false };
await Promise.all([db.recordListenTick(tick), db.recordListenTick(tick)]);
const stats = await db.loadListenStats(scope);
assert.equal(stats.find(s => s.day === "total").ms, 2000);
assert.equal(stats.find(s => s.day === core.localListenDay(midnight - 2000)).ms, 1000);
assert.equal(stats.find(s => s.day === core.localListenDay(midnight)).ms, 1000);
assert.equal(stats.find(s => s.day === `track:${track.id}`).plays, 1);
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

runtime.updateListenSnapshot({ scope, track, playing: true, seconds: 31, duration: 200, updatedAt: Date.now() });
assert.match(runtime.buildListenContext("mio"), /31.0秒/); assert.equal(runtime.buildListenContext("other"), "");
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

// A lifetime Web Lock survives a throttled tab's IDB lease expiry.
await db.releaseLease(`player:${account}`, "player-one");
const locks = new Set();
const navigator = { locks: { request: async (name, _options, callback) => {
  if (locks.has(name)) return callback(null);
  locks.add(name); try { return await callback({ name }); } finally { locks.delete(name); }
} } };
const playerModule = (extra = {}, storage = db, effects = []) => load("lib/listen-together/player.ts", {
  react: { useEffect: fn => effects.push(fn) }, "../heartbeat/events": { notifyHeartbeatEvent: () => {} },
  "./core": core, "./storage": storage, "./runtime": runtime,
}, { navigator, ...extra });
const firstPlayer = playerModule(); const secondPlayer = playerModule();
await firstPlayer.claimListenPlayer(scope);
await db.listenDb.leases.update(`player:${account}`, { until: 0 });
await assert.rejects(secondPlayer.claimListenPlayer(scope), /另一窗口/);
firstPlayer.releaseListenPlayer(); await new Promise(resolve => setTimeout(resolve, 15));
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
const audio = { currentTime: 0, duration: 200, paused: false, seeking: false, readyState: 4, pause() { this.paused = true; } };
const sampledPlayer = playerModule({ navigator: {}, document: doc, Date: PlayerClock, setInterval: fn => { interval.push(fn); return interval.length; }, clearInterval: () => {} }, { ...db, recordListenTick: async input => { samples.push(input); await db.recordListenTick(input); } }, effects);
await sampledPlayer.claimListenPlayer(scope);
sampledPlayer.useListenRuntime({ current: audio }, track, true, 0, 200, () => audio.pause());
const cleanup = effects.map(fn => fn());
const advance = async (seconds, patch = {}) => { clock += 1000; Object.assign(audio, { currentTime: seconds }, patch); interval[0](); await new Promise(resolve => setTimeout(resolve, 25)); };
await advance(1); assert.equal(samples.length, 1); assert.equal(samples[0].play, true);
await advance(2, { paused: true }); assert.equal(samples.length, 1);
await advance(80, { paused: false, seeking: true }); assert.equal(samples.length, 1);
await advance(80, { seeking: false }); assert.equal(samples.length, 1);
await advance(81); assert.equal(samples.length, 2); assert.equal(samples[1].play, false);
doc.hidden = true; doc.dispatchEvent(new Event("visibilitychange")); assert.equal(audio.paused, true, "WebViews without a lifetime mutex pause when hidden");
cleanup.forEach(fn => fn?.()); sampledPlayer.releaseListenPlayer();
await db.listenDb.delete();
console.log("Listen together: account cookies, stale requests, role ownership, lifetime/IDB locks, real playback/seek/pause/stall/midnight stats, audio/lyrics notes, replay cache, isolated context and remote-write fallback passed.");
