import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { randomUUID } from "node:crypto";
import ts from "typescript";

let now = new Date(2026, 11, 13, 12, 0, 0).getTime();
class Clock extends Date {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
}
class CustomEvent extends Event { constructor(type, options = {}) { super(type); this.detail = options.detail; } }
function moduleFrom(file, mocks = {}, globals = {}, suffix = "") {
  mocks = { "@/lib/uuid": { uuid: randomUUID }, ...mocks };
  const module = { exports: {} };
  const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  vm.runInNewContext(compiled + suffix, {
    module, exports: module.exports, require: name => { assert.ok(name in mocks, `unmocked import ${name}`); return mocks[name]; },
    AbortController, Date: Clock, Event, CustomEvent, console, crypto: { randomUUID }, setTimeout, clearTimeout, ...globals,
  }, { filename: file });
  return module.exports;
}
const core = moduleFrom("lib/heartbeat/core.ts");
const clone = value => structuredClone(value);

// Policy and data-safety boundaries.
assert.equal(core.DEFAULT_CONFIG.tickMinutes, 10);
assert.equal(core.DEFAULT_CONFIG.dailyLimit, 3);
assert.equal(core.DEFAULT_CONFIG.enabled, false);
assert.equal(core.normalizeRole().enabled, false);
assert.equal(core.normalizeConfig({ tickMinutes: NaN, dailyLimit: -10 }).tickMinutes, 10);
assert.equal(core.normalizeConfig({ dailyLimit: -10 }).dailyLimit, 0);
assert.equal(core.inWindow(new Date(2026, 11, 13, 1).getTime(), "23:00", "08:00"), true);
assert.equal(core.inWindow(now, "23:00", "08:00"), false);
assert.equal(core.inWindow(now, "12:00", "12:00"), true);
assert.equal(core.inWindow(now, "00:00", "07:00", "invalid/timezone"), true);
const cfg = { ...core.DEFAULT_CONFIG, enabled: true, quietEnabled: false };
const role = core.normalizeRole({ enabled: true, sleepEnabled: false });
const initial = core.initialState("a", now - 3600000);
const untouched = clone(initial);
const desire = core.updateDesire(initial, role, now, 0, false, []);
assert.deepEqual(clone(initial), untouched, "Desire must not mutate another snapshot");
assert.ok(desire.state.drives.care > initial.drives.care);
const contact = core.updateDesire(initial, role, now, now - 1000, false, []);
assert.ok(contact.state.drives.care < desire.state.drives.care);
assert.equal(core.speechGate(cfg, initial, now, 100, true), "quiet_window");
assert.equal(core.speechGate(cfg, { ...initial, lastSpokeAt: now - 1000 }, now, 100, false), "cooldown");
assert.equal(core.speechGate(cfg, { ...initial, day: core.localDay(now), spoken: 3 }, now, 100, false), "daily_limit");
assert.equal(core.speechGate(cfg, initial, now, 10, false), "low_intensity");
assert.equal(core.speechGate(cfg, { ...initial, day: "yesterday", spoken: 3 }, now, 100, false), null);
const event = { id: "e", kind: "xhs", characterId: "a", reason: "mention", at: now };
const once = core.updateDesire(initial, role, now, 0, false, [event]);
const twice = core.updateDesire(once.state, role, now, 0, false, [event]);
assert.equal(once.state.drives.social, twice.state.drives.social, "events are idempotent");
const extreme = core.updateDesire({ ...initial, drives: core.values(100), updatedAt: 0 }, role, now, 0, false, []);
assert.ok(Object.values(extreme.state.drives).every(n => n >= 0 && n <= 100));
assert.equal(core.parsePlan("[HEARTBEAT_SILENT]").messages.length, 0);
assert.equal(core.parsePlan('{"silent":true,"messages":["discard"]}').messages.length, 0);
assert.equal(core.parsePlan('{"messages":["一。二。三。"]}').messages.length, 2);
assert.throws(() => core.parsePlan("provider failure"));
assert.throws(() => core.parsePlan('{"messages":["[执行动作:危险]"]}'));
assert.throws(() => core.parsePlan('{"action":{"type":"external_tool"}}'));

// Test the real JSON repository against a small table adapter, including corruption.
const tables = new Map();
let failRepositoryWrites = false;
class FakeDexie {
  version() { return { stores: schema => {
    for (const name of Object.keys(schema)) {
      const rows = new Map(); tables.set(name, rows);
      this[name] = {
        get: async id => clone(rows.get(id)), put: async row => rows.set(row.id, clone(row)),
        bulkDelete: async ids => ids.forEach(id => rows.delete(id)),
        where: () => ({
          equals: ([account, character]) => ({ sortBy: async () => [...rows.values()].filter(r => r.accountId === account && r.characterId === character).sort((a, b) => a.at - b.at) }),
          below: cutoff => ({ delete: async () => { for (const [id, row] of rows) if (row.at < cutoff) rows.delete(id); } }),
        }),
      };
    }
  } }; }
  async transaction(...args) { if (failRepositoryWrites) throw Error("disk unavailable"); return args.at(-1)(); }
}
const repository = moduleFrom("lib/heartbeat/storage.ts", { dexie: FakeDexie, "./core": core });
await repository.saveHeartbeatConfig("account-a", { enabled: false, cooldownMinutes: 180, dailyLimit: 2 });
assert.equal(await repository.enableHeartbeatOnOpen("account-a", () => true), true);
assert.equal((await repository.loadHeartbeatConfig("account-a")).enabled, true);
assert.equal((await repository.loadHeartbeatConfig("account-a")).cooldownMinutes, 180);
assert.equal((await repository.loadHeartbeatConfig("account-a")).dailyLimit, 2);
assert.equal((await repository.loadHeartbeatRole("account-a", "same-id")).enabled, false);
assert.equal(await repository.enableHeartbeatOnOpen("account-b", () => false), false);
assert.equal((await repository.loadHeartbeatConfig("account-b")).enabled, false);
await repository.saveHeartbeatRole("account-a", "same-id", { enabled: true });
assert.equal((await repository.loadHeartbeatRole("account-b", "same-id")).enabled, false);
await repository.saveHeartbeatState("account-a", initial);
assert.equal((await repository.loadHeartbeatState("account-b", "a", now)).lastContactAt, 0);
const corruptKey = JSON.stringify(["account-a", "a"]);
tables.get("states").set(corruptKey, { id: corruptKey, json: '{"version":1,"characterId":"someone-else"}' });
await assert.rejects(() => repository.loadHeartbeatState("account-a", "a", now));
assert.equal(JSON.parse(tables.get("states").get(corruptKey).json).characterId, "someone-else", "do not repair corrupt data by overwriting it");
await repository.appendHeartbeatLog("account-a", "a", "silent", "test");
assert.equal((await repository.loadHeartbeatLogs("account-b", "a")).length, 0);
failRepositoryWrites = true;
await assert.rejects(() => repository.appendHeartbeatLog("account-a", "a", "silent", "disk_failed"));
assert.ok((await repository.loadHeartbeatLogs("account-a", "a")).some(l => l.reason === "disk_failed" && l.status === "error"));
assert.equal((await repository.loadHeartbeatLogs("account-b", "a")).length, 0);
failRepositoryWrites = false;

// Expired audit rows are deleted across scopes, including volatile failure logs.
{
  const originalNow = now;
  const retention = 3 * 86400000;
  const rows = tables.get("logs");
  const audit = { accountId: "retention", characterId: "role", status: "pass", reason: "test", detail: "" };
  rows.set("expired", { ...audit, id: "expired", at: now - retention - 1 });
  rows.set("boundary", { ...audit, id: "boundary", at: now - retention });
  assert.deepEqual(clone(await repository.loadHeartbeatLogs("retention", "role")).map(row => row.id), ["boundary"]);
  assert.equal(rows.has("expired"), false, "reads must physically remove expired rows");
  now += retention + 1;
  assert.equal((await repository.loadHeartbeatLogs("account-a", "a")).length, 0, "expired durable and fallback logs must disappear");
  rows.set("expired-other-scope", { ...audit, id: "expired-other-scope", at: now - retention - 1 });
  await repository.appendHeartbeatLog("retention", "new-role", "pass", "fresh");
  assert.equal(rows.has("expired-other-scope"), false, "writes also prune old rows across scopes");
  assert.equal((await repository.loadHeartbeatLogs("retention", "new-role")).length, 1);
  now = originalNow;
}

// Real XHS save hooks: newly targeted content only, without self-generated loops.
const xhsProfile = moduleFrom("lib/xiaohongshu-character-profile.ts", { "./checkphone-storage": { readPhoneSnapshotCache: () => null } });
assert.equal(xhsProfile.isCharacterXiaohongshuMention("@小星 加油", { id: "a", name: "A" }, [{id:"a",name:"小星"}]), true);
let xhsRaw = null;
const xhsEvents = [];
const xhsStore = moduleFrom("lib/xiaohongshu-storage.ts", {
  "./xiaohongshu-character-profile": xhsProfile,
  "./kv-db": { kvGet: () => xhsRaw, kvSet: (_key, value) => { xhsRaw = value; }, registerKvMigration: () => {} },
  "./settings-storage": { resolveUserIdentity: () => ({ name: "user" }) },
  "./heartbeat/events": { notifyHeartbeatEvent: event => xhsEvents.push(event) },
  "./character-storage": { loadCharacters: () => [{ id: "a", name: "A" }, { id: "b", name: "B" }] },
  "./xiaohongshu-types": { DEFAULT_XIAOHONGSHU_PROFILE: {}, DEFAULT_XIAOHONGSHU_SETTINGS: { participantCharacterIds: [] } },
}, { window: new EventTarget() });
const xhsState = xhsStore.createDefaultXiaohongshuState();
const mentionNote = xhsStore.createUserXiaohongshuNote({ title: "@A 看这里", body: "一条新笔记", tags: [] }, { nickname: "user" });
xhsState.notes = [mentionNote];
xhsStore.saveXiaohongshuState(xhsState);
assert.equal(xhsEvents.length, 1); assert.equal(xhsEvents[0].characterId, "a");
const commentState = xhsStore.loadXiaohongshuState();
commentState.notes[0].comments.push({ id: "user-comment", authorType: "user", authorId: "user", text: "@B 来看看", createdAt: new Date(now).toISOString() });
xhsStore.saveXiaohongshuState(commentState);
assert.equal(xhsEvents.length, 2); assert.equal(xhsEvents[1].characterId, "b");
const ownCommentState = xhsStore.loadXiaohongshuState();
ownCommentState.notes[0].comments.push({ id: "own-comment", authorType: "character", authorId: "a", text: "@B 我来过了", createdAt: new Date(now).toISOString() });
xhsStore.saveXiaohongshuState(ownCommentState);
assert.equal(xhsEvents.length, 2, "role-authored interactions never trigger another heartbeat loop");

// Real service + real turn coordinator, deterministic browser/provider adapters.
function harness(shared = {}) {
  const window = new EventTarget();
  const storage = shared.storage || new Map();
  const locks = shared.locks || new Set();
  const localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  const timers = new Map(); let sequence = 0;
  const document = Object.assign(new EventTarget(), { activeElement: null });
  class HTMLElement {}
  class HTMLInputElement extends HTMLElement {}
  const environment = {
    window, document, localStorage, HTMLElement, HTMLInputElement,
    navigator: { locks: { request: async (key, options, fn) => {
      if (locks.has(key)) return fn(null);
      locks.add(key); try { return await fn({ name: key }); } finally { locks.delete(key); }
    } } },
    setTimeout: (fn, ms) => { timers.set(++sequence, { fn, ms }); return sequence; }, clearTimeout: id => timers.delete(id),
  };
  const coordinator = moduleFrom("lib/turn-coordinator.ts", {}, environment);
  const ctx = {
    account: "account-a", config: { ...cfg, threshold: 30 }, role: { ...role }, states: new Map(), logs: [], messages: [], requests: [], diaries: [], notices: [],
    result: '{"messages":["在想你。"]}', provider: null, quiet: false, storageFailure: false, backgroundBusy: false,
    music: null, xhs: { notes: [{ id: "public", source: "user", title: "public", body: "hello", recentLikeNames: [], likeCount: 0, comments: [], commentCount: 0 }, { id: "other-role-note", source: "character", authorId: "b", title: "private", body: "private", comments: [] }] },
  };
  const stateKey = (account, id) => JSON.stringify([account, id]);
  const characters = [{ id: "a", name: "A", persona: "kind" }, { id: "b", name: "B", persona: "quiet" }];
  const sessions = characters.map(c => ({ id: `session-${c.id}`, characterId: c.id, updatedAt: new Date(now - 600000).toISOString() }));
  ctx.states.set(stateKey(ctx.account, "a"), { ...core.initialState("a", now - 3600000), drives: { ...core.values(20), care: 90 }, day: core.localDay(now) });
  const mocks = {
    "../cloud-proactive-config": { loadCloudProactive: () => ({enabled:false}) },
    "../account-client": { loadActiveAccountId: () => ctx.account },
    "../character-storage": { loadCharacters: () => characters },
    "../xiaohongshu-engine": {readHeartbeatNote:async (_,n)=>{if(n.imageCleanedAt)throw Error("missing");return n;}},
    "../xiaohongshu-memory": {recordXiaohongshuReplyEvent:x=>ctx.lastXhs=x,recordXiaohongshuCommentEvent:x=>ctx.lastXhs=x,upsertEvent:()=>{}},
    "../xiaohongshu-character-profile": xhsProfile,
    "../chat-storage": {
      CHAT_MESSAGE_PUSHED_EVENT: "chat-message-pushed", loadChatSessions: () => sessions,
      loadChatMessages: id => ctx.messages.filter(m => m.sessionId === id), resolveSessionCharacterId: s => s.characterId,
      createResponseBatchId: () => "batch", pushChatMessage: message => { const result = { ...message, id: randomUUID(), createdAt: new Date(now).toISOString() }; ctx.messages.push(result); return result; },
    },
    "../chat-engine": {
      generateChatCompletion: async (...args) => { ctx.requests.push(args); return ctx.provider ? ctx.provider(...args) : { parts: [{ text: ctx.result }] }; },
      flattenCompletionResult: result => result.parts.map(p => p.text).join("\n"),
    },
    "../chat-notification-events": { dispatchChatMessageNotice: notice => ctx.notices.push(notice) },
    "../turn-coordinator": coordinator,
    "../follow-up-service": { isBackgroundReplyGenerating: () => ctx.backgroundBusy },
    "../bg-timer": { bgSetInterval: fn => { ctx.interval = fn; return () => { ctx.interval = null; }; } },
    "../push-client": { isWithinPushQuietHours: () => ctx.quiet },
    "../life/life-storage": { loadVirtualLifeState: () => ({ settings: { enabled: false } }) },
    "../life/life-runtime": {},
    "../listen-together/runtime": { buildListenContext: () => "", getListenSnapshot: () => null },
    "../listen-together/heartbeat": { heartbeatMusicChoices: async () => [], musicHeartbeatAction: async () => "" },
    "../music-control-bridge": { getMusicControlBridge: () => ({ getState: () => ctx.music }) },
    "../xiaohongshu-storage": { loadXiaohongshuState: () => clone(ctx.xhs), saveXiaohongshuState: xhs => { ctx.xhs = clone(xhs); } },
    "../diary-entry-storage": { createDiaryEntry: entry => ctx.diaries.push(entry) },
    "./core": core,
    "./storage": {
      enableHeartbeatOnOpen: async (_account, valid) => { if (!valid()) return false; ctx.config.enabled = true; return true; },
      loadHeartbeatConfig: async () => clone(ctx.config), loadHeartbeatRole: async () => clone(ctx.role),
      loadHeartbeatState: async (account, id) => { if (ctx.storageFailure) throw Error("storage failed"); return clone(ctx.states.get(stateKey(account, id)) || core.initialState(id, now)); },
      saveHeartbeatState: async (account, state) => { if (ctx.storageFailure) throw Error("storage failed"); ctx.states.set(stateKey(account, state.characterId), clone(state)); },
      appendHeartbeatLog: async (account, character, status, reason, detail) => ctx.logs.push({ account, character, status, reason, detail }),
    },
    "./events": { HEARTBEAT_EVENT: "heartbeat-wake-event" },
  };
  const urgent = mocks["./xhs-urgent"] = moduleFrom("lib/heartbeat/xhs-urgent.ts", mocks, environment);
  const service = moduleFrom("lib/heartbeat/service.ts", mocks, environment, "\nexports.__wake = wake;");
  const run = (id = "a", events = [], force = false) => service.__wake(ctx.account, id, events, force, () => true);
  return { ctx, run, service, urgent, coordinator, environment, timers, storage, locks };
}
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
async function settleUntil(fn) { for (let i = 0; i < 200 && !fn(); i++) await Promise.resolve(); assert.ok(fn(), "async condition must settle"); }

{
  const h = harness(); await h.run();
  assert.equal(h.ctx.messages.length, 1);
  assert.equal(h.ctx.requests[0][2].toolsAllowed, false);
  assert.equal(h.ctx.requests[0][2].sideEffectsAllowed, false);
  assert.equal(h.ctx.requests[0][2].appId, "heartbeat");
  assert.equal(h.ctx.states.get('["account-a","a"]').spoken, 1);
  assert.equal(h.ctx.states.has('["account-a","b"]'), false);
  assert.ok(h.ctx.logs.some(log => log.status === "sent"));
  now += 610000; await h.run();
  assert.equal(h.ctx.messages.length, 1, "cooldown must prevent repeat speech");
}
{
  const h = harness(); h.ctx.quiet = true;
  h.ctx.result = '{"messages":["must not send"],"action":{"type":"diary","text":"自己的日记"}}';
  await h.run(); assert.equal(h.ctx.messages.length, 0); assert.equal(h.ctx.diaries.length, 1); assert.equal(h.ctx.diaries[0].characterId, "a");
}
{
  const h = harness(); h.ctx.result = "[HEARTBEAT_SILENT]"; await h.run();
  assert.equal(h.ctx.messages.length, 0); assert.ok(h.ctx.logs.some(l => l.status === "silent"));
}
{
  const h = harness(); h.ctx.result = "malformed provider output"; await h.run();
  assert.equal(h.ctx.messages.length, 0); assert.ok(h.ctx.logs.some(l => l.status === "error"));
  assert.equal(h.coordinator.listActiveTurns().length, 0);
}
{
  const h = harness(); h.ctx.storageFailure = true; await h.run();
  assert.equal(h.ctx.requests.length, 0, "storage failures must prevent provider calls");
}
{
  const h = harness(); h.environment.navigator.locks = undefined; await h.run();
  assert.equal(h.ctx.requests.length, 0); assert.ok(h.ctx.logs.some(l => l.reason === "lock_unavailable"));
}
{
  const h = harness(); h.ctx.backgroundBusy = true; await h.run(); assert.equal(h.ctx.requests.length, 0);
}
{
  const h = harness(); const wait = deferred(); h.ctx.provider = () => wait.promise;
  const pending = h.run(); await settleUntil(() => h.ctx.requests.length === 1);
  const userTurn = h.coordinator.beginTurn({ kind: "user_reply", characterId: "a", sessionId: "session-a" });
  assert.equal(h.ctx.requests[0][2].signal.aborted, true);
  wait.resolve({ parts: [{ text: '{"messages":["stale"]}' }] }); await pending;
  assert.equal(h.ctx.messages.length, 0); assert.equal(userTurn.isCurrent(), true); userTurn.end();
}
{
  const shared = { storage: new Map(), locks: new Set() };
  const a = harness(shared), b = harness(shared), wait = deferred();
  a.ctx.provider = () => wait.promise;
  const first = a.run(); await settleUntil(() => a.ctx.requests.length === 1);
  await b.run(); assert.equal(b.ctx.requests.length, 0, "another tab cannot enter the provider while the lock is held");
  // A user starts typing in another tab before the first tab commits.
  shared.storage.set("ai_phone_heartbeat_activity:account-a", String(now));
  wait.resolve({ parts: [{ text: '{"messages":["stale across tabs"]}' }] }); await first;
  assert.equal(a.ctx.messages.length, 0); assert.equal(shared.locks.size, 0);
}
{
  const h = harness(); const wait = deferred(); h.ctx.provider = () => wait.promise;
  const pending = h.run(); await settleUntil(() => h.ctx.requests.length === 1);
  h.ctx.account = "account-b"; wait.resolve({ parts: [{ text: '{"messages":["wrong account"]}' }] }); await pending;
  assert.equal(h.ctx.messages.length, 0, "account changes discard all pending output");
}
{
  const h = harness(); h.ctx.result = '{"action":{"type":"xhs_comment","noteId":"other-role-note","text":"leak"}}';
  await h.run(); assert.equal(h.ctx.xhs.notes[1].comments.length, 0, "actions cannot cross a role boundary");
}
{
  const h = harness(); h.ctx.result = '{"action":{"type":"xhs_comment","noteId":"public","text":"很喜欢这张！"}}';
  await h.run(); assert.equal(h.ctx.xhs.notes[0].comments[0].authorId, "a");
  now += 610000; await h.run(); assert.equal(h.ctx.xhs.notes[0].comments.length, 1, "action cooldown prevents repeat side effects");
}
{
  const h = harness(); h.ctx.music = { isPlaying: true, currentTime: 35, currentTrack: { id: "song", title: "test", artist: "artist", lyrics: "[00:01]hello\n[00:35]hello\n[01:00]end" } };
  assert.ok(h.service.currentMusicContext().section.startsWith("chorus"));
  h.ctx.music.currentTime = 20;
  assert.ok(h.service.currentMusicContext().section.startsWith("interlude"));
  h.ctx.music.currentTrack.lyrics = "no timed lyrics";
  assert.equal(h.service.currentMusicContext().section, undefined);
}
{
  const h = harness(); const stop = h.service.startHeartbeatService();
  await settleUntil(() => !h.ctx.interval || h.timers.size > 0 || h.ctx.logs.length > 0);
  stop(); assert.equal(h.ctx.interval, null); await settleUntil(() => h.timers.size === 0);
  assert.equal(typeof h.service.startHeartbeatService(), "function");
  h.service.startHeartbeatService()();
}
{
  const h = harness(); h.ctx.states.get('["account-a","a"]').updatedAt = now;
  h.ctx.states.set('["account-a","b"]', { ...core.initialState("b", now), day: core.localDay(now) });
  const stop = h.service.startHeartbeatService();
  const event = id => new CustomEvent("heartbeat-wake-event", { detail: { id, kind: "xhs", characterId: "a", reason: id, at: now } });
  h.environment.window.dispatchEvent(event("mention-1"));
  h.environment.window.dispatchEvent(event("mention-2"));
  for (let i = 0; i < 100; i++) await Promise.resolve();
  const debounce = [...h.timers].filter(([, t]) => t.ms <= 1500);
  assert.equal(debounce.length, 1, "continuous events coalesce into a single debounce timer per recipient");
  for (const [id, t] of debounce) { h.timers.delete(id); t.fn(); }
  await settleUntil(() => h.ctx.logs.some(l => l.status === "sent"));
  assert.equal(h.ctx.requests.length, 1);
  assert.ok(h.ctx.requests[0][2].ephemeralSystemNote.includes("mention-1；mention-2"));
  assert.ok(h.ctx.logs.every(l => l.character === "a"), "targeted events cannot wake another role");
  stop(); await settleUntil(() => h.timers.size === 0);
}
{
  const h = harness(); h.ctx.states.get('["account-a","a"]').updatedAt = now;
  const stop = h.service.startHeartbeatService();
  const wait = deferred(); h.ctx.provider = () => wait.promise;
  const pending = h.run("a", [{ id: "now", kind: "xhs", characterId: "a", reason: "now", at: now }], true);
  await settleUntil(() => h.ctx.requests.length === 1);
  h.environment.window.dispatchEvent(new CustomEvent("chat-message-pushed", { detail: { message: { role: "user" } } }));
  assert.equal(h.ctx.requests[0][2].signal.aborted, true, "a new user message aborts the actual provider request");
  wait.resolve({ parts: [{ text: '{"messages":["late"]}' }] }); await pending;
  assert.equal(h.ctx.messages.length, 0); stop();
}
{
  const h = harness(); const wait = deferred(); h.ctx.provider = () => wait.promise;
  const pending = h.run(); await settleUntil(() => h.ctx.requests.length === 1);
  const deadline = [...h.timers.values()].find(t => t.ms === 60000); deadline.fn();
  assert.equal(h.ctx.requests[0][2].signal.aborted, true);
  wait.resolve({ parts: [{ text: '{"messages":["too late"]}' }] }); await pending;
  assert.equal(h.ctx.messages.length, 0); assert.equal(h.coordinator.listActiveTurns().length, 0);
}
console.log("Heartbeat: policy, scoped JSON storage, four gates, silence, actions, cancellation, cross-tab locking, account switch, music and lifecycle tests passed.");

{
  const h = harness(); h.ctx.config.enabled = false;
  const stop = h.service.startHeartbeatService();
  await settleUntil(() => h.ctx.config.enabled);
  for (let i = 0; i < 150; i++) await Promise.resolve();
  h.ctx.config.enabled = false;
  h.ctx.interval();
  for (let i = 0; i < 150; i++) await Promise.resolve();
  assert.equal(h.ctx.config.enabled, false, "manual pause must survive later scan ticks within this app opening");
  stop();
  const stopAgain = h.service.startHeartbeatService();
  await settleUntil(() => h.ctx.config.enabled);
  stopAgain();
}

// Incoming XHS interactions bypass every proactive gate, preempt chatting and deduplicate.
{
  const h = harness();
  h.ctx.config.dailyLimit = 0; h.ctx.config.quietEnabled = true; h.ctx.quiet = true;
  h.ctx.role.dailyActionLimit = 0; h.ctx.role.background = false; h.ctx.role.sleepEnabled = true;
  h.ctx.backgroundBusy = true;
  const state = h.ctx.states.get('["account-a","a"]');
  state.lastSpokeAt = now; state.lastActionAt = now; state.lastWakeAt = now;
  state.spoken = 20; state.actions = 20;
  h.ctx.result = '{"reply":"慢慢来，已经看到你的进度啦。"}';
  h.ctx.xhs.socialGraph = { following: [{id:"a",name:"小星"}] };
  const note = h.ctx.xhs.notes[0];
  note.comments.push({ id: "new-comment", authorId: "user", authorName: "用户", text: "@小星 今天学了一点点" });
  const event = { id: "urgent-comment", kind: "xhs", characterId: "a", noteId: note.id, commentId: "new-comment", reason: "新艾特", at: now };
  const chatting = h.coordinator.beginTurn({ kind: "user_reply", characterId: "a", sessionId: "session-a" });
  await h.urgent.replyToUrgentXhs(h.ctx.account, event, () => true, new Set());
  assert.equal(chatting.signal.aborted, true, "XHS incoming interaction takes highest turn priority");
  assert.equal(h.ctx.xhs.notes[0].comments.length, 2);
  assert.equal(h.ctx.xhs.notes[0].comments[1].replyToCommentId, "new-comment");
  assert.equal(h.ctx.lastXhs.targetComment.text,"@小星 今天学了一点点");
  assert.equal(h.ctx.messages.length, 0, "XHS replies must stay on the note, not leak into private chat");
  assert.equal(state.spoken, 20); assert.equal(state.actions, 20);
  await h.urgent.replyToUrgentXhs(h.ctx.account, event, () => true, new Set());
  assert.equal(h.ctx.requests.length, 1, "duplicate notifications cannot post twice");
  for (let i = 0; i < 5; i++) {
    const id = `next-${i}`;
    h.ctx.xhs.notes[0].comments.push({ id, authorId: "user", authorName: "用户", text: "@A 新评论" });
    await h.urgent.replyToUrgentXhs(h.ctx.account, { ...event, id, commentId: id }, () => true, new Set());
  }
  assert.equal(h.ctx.requests.length, 6, "no daily cap or cooldown for distinct incoming interactions");
  h.ctx.config.enabled = false;
  await h.urgent.replyToUrgentXhs(h.ctx.account, { ...event, id: "disabled" }, () => true, new Set());
  assert.equal(h.ctx.requests.length, 6, "manual master pause remains respected");
}
{
  const h = harness();
  const note = h.ctx.xhs.notes[0];
  Object.assign(note,{source:"character",authorId:"a",authorName:"A",body:"正文".repeat(1300)+"结尾"});
  note.comments.push({id:"guest",authorId:"guest",authorName:"路人",authorType:"npc",text:"好有意思"});
  const event = {id:"guest-event",kind:"xhs",characterId:"a",noteId:note.id,commentId:"guest",reason:"路人评论",at:now};
  h.ctx.result = '{"reply":"谢谢！"}';
  await h.urgent.replyToUrgentXhs(h.ctx.account,event,()=>true,new Set());
  assert.match(h.ctx.requests[0][2].ephemeralSystemNote,/结尾/);
  assert.equal(h.ctx.lastXhs.targetComment.authorType,"npc");
  const other=h.ctx.xhs.notes[1];
  other.comments.push({id:"my-comment",authorType:"character",authorId:"a",authorName:"A",text:"原评论"},
    {id:"other-guest",authorType:"npc",authorId:"guest",authorName:"路人",replyToCommentId:"my-comment",text:"同意"});
  await h.urgent.replyToUrgentXhs(h.ctx.account,{...event,id:"response",noteId:other.id,commentId:"other-guest"},()=>true,new Set());
  assert.equal(h.ctx.lastXhs.comment.replyToCommentId,"other-guest");
  assert.match(h.ctx.requests[1][2].ephemeralSystemNote,/原评论/);
}
console.log("XHS urgent: highest priority, cooldown/quiet/daily bypass, scoped threaded reply, dedup and master pause passed.");

// 只有同账号、同角色且确认发布的记录能进入私聊。重复同步必须幂等。
{
  const kv = new Map();
  const memory = moduleFrom("lib/xiaohongshu-memory.ts",{
    "./kv-db":{registerDynamicPrefix:()=>{},kvGet:key=>kv.get(key),kvSet:(key,value)=>kv.set(key,value)},
    "./llm-prompt-assembler":{formatChatTimestamp:value=>value},
  },{window:{}});
  const cloud = moduleFrom("lib/heartbeat/cloud.ts",{
    "../xiaohongshu-memory":memory,
    "../account-client":{loadActiveAccountId:()=>"account-a"},
    "../push-client":{},"./storage":{},"./xhs-urgent":{},
  });
  const receipt={account:"account-a",characterId:"a",key:"xhsReply:123",at:now,status:"sent",actor:"角色",
    uid:"guest",name:"路人",title:"原帖标题",quote:"对方原话",content:"真实回复"};
  const data={states:[],urgent:[],deliveries:[receipt,{...receipt,key:"x",account:"other"},
    {...receipt,key:"y",status:"unknown"},{...receipt,key:"z",characterId:"b"}]};
  for (let i=0;i<2;i++) await cloud.restore({account:"account-a",characters:["a"]},data);
  const entries=memory.loadXiaohongshuProjectionEntries("a");
  assert.equal(entries.length,1);
  assert.equal(entries[0].timestamp,new Date(now).toISOString());
  assert.match(entries[0].content,/原帖标题.*路人.*对方原话.*真实回复/);
  assert.equal(memory.loadXiaohongshuProjectionEntries("b").length,0);
}
