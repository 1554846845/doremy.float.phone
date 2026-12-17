import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import Dexie from "dexie";
import { indexedDB, IDBKeyRange } from "fake-indexeddb";
import { randomUUID } from "node:crypto";

function moduleFrom(file, mocks = {}, globals = {}) {
  mocks = { "@/lib/uuid": { uuid: randomUUID }, ...mocks };
  const module = { exports: {} };
  const output = ts.transpileModule(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  vm.runInNewContext(output, { module, exports: module.exports, require: id => { assert.ok(id in mocks, `Unexpected import ${id}`); return mocks[id]; }, console, Date, crypto: { randomUUID }, ...globals });
  return module.exports;
}

const { smoothStrokePath } = moduleFrom("lib/smooth-stroke.ts");
assert.equal(smoothStrokePath([]), "");
assert.ok(smoothStrokePath([{ x: 0.5, y: 0.5 }]).startsWith("M 50 50"));
const curve = smoothStrokePath([{ x: 0, y: 0 }, { x: 0.5, y: 1 }, { x: 1, y: 0 }], 800, 600);
assert.equal((curve.match(/ C /g) || []).length, 2);
assert.ok(curve.endsWith("800 0"), "curve preserves the endpoint");
assert.ok(!curve.includes("NaN"));
const duet = moduleFrom("lib/duet-drawing.ts");
assert.equal(duet.normalizeDuetDrawing({ strokes: [null, { points: [] }] }).strokes.length, 0);
const roleDrawing = duet.parseDuetDrawingResponse('```json\n{"elements":[{"kind":"stroke","brush":"wash","width":90,"color":"#ffbbdd","points":[{"x":-1,"y":0.2},{"x":0.5,"y":0.8},{"x":2,"y":0.3}]}]}\n```', "角色A");
assert.equal(roleDrawing.strokes[0].brush, "wash");
assert.equal(roleDrawing.strokes[0].width, 24);
assert.equal(roleDrawing.strokes[0].points[0].x, 0);
assert.equal(roleDrawing.strokes[0].points[2].x, 1);
assert.equal(roleDrawing.strokes[0].author, "角色A");
assert.throws(() => duet.parseDuetDrawingResponse('{"elements":[]}', "角色A"));

let now = new Date(2026, 11, 13, 22, 59).getTime();
class Clock extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
let settings = { enabled: true, mode: "daily", dailyTime: "23:00", intervalHours: 24, characterIds: ["a"], lastRunAtByCharacter: {} };
const written = [];
const timer = moduleFrom("lib/diary-entry-timer-service.ts", {
  "./bg-timer": {}, "./character-storage": { loadCharacters: () => [{ id: "a", name: "角色A" }, { id: "b", name: "角色B" }] },
  "./diary-entry-engine": { generateDiaryEntryForCharacter: async id => ({ title: id, body: "夜晚的记录", blocks: [] }) },
  "./diary-entry-storage": { loadDiaryEntryTimerSettings: () => settings, saveDiaryEntryTimerSettings: value => { settings = value; }, loadDiaryEntries: () => written, createDiaryEntry: entry => written.push(entry) },
}, { Date: Clock, window: { dispatchEvent() {} }, CustomEvent: class {} });
await timer.runDiaryEntryTimerCheck(); assert.equal(written.length, 0, "before fixed time, do not write");
now += 60000;
await Promise.all([timer.runDiaryEntryTimerCheck(), timer.runDiaryEntryTimerCheck()]);
assert.equal(written.length, 1, "at 23:00, write exactly once even during concurrent checks");
now += 30 * 60000; await timer.runDiaryEntryTimerCheck(); assert.equal(written.length, 1);
now = new Date(2026, 11, 14, 22, 59).getTime(); await timer.runDiaryEntryTimerCheck(); assert.equal(written.length, 1);
now += 60000; await timer.runDiaryEntryTimerCheck(); assert.equal(written.length, 2, "next day has its own fixed time");
settings = { ...settings, mode: "interval", intervalHours: 2 };
now += 119 * 60000; await timer.runDiaryEntryTimerCheck(); assert.equal(written.length, 2);
now += 60000; await timer.runDiaryEntryTimerCheck(); assert.equal(written.length, 3, "interval mode remains supported");

const values = new Map();
const types = moduleFrom("lib/diary-entry-types.ts");
const diary = moduleFrom("lib/diary-entry-storage.ts", {
  "./kv-db": { kvGet: key => values.get(key), kvSet: (key,value) => values.set(key,value), kvRemove: key => values.delete(key), registerKvMigration() {} },
  "./life/life-storage": { loadVirtualLifeState: () => ({ settings: {} }) }, "./diary-entry-types": types,
}, { window: {} });
diary.saveDiaryEntryTimerSettings(settings); assert.equal(diary.loadDiaryEntryTimerSettings().mode, "interval");
diary.saveDiaryEntryTimerSettings({ ...settings, mode: "daily", dailyTime: "25:99" }); assert.equal(diary.loadDiaryEntryTimerSettings().dailyTime, "23:00");
const entry = diary.createDiaryEntry({ characterId: "a", characterName: "A", title: "夜", body: "正文", blocks: [] });
diary.updateDiaryEntry(entry.id, { annotations: [{ id: "note", author: "user", content: "这里很美", quote: 123 }] });
assert.equal(diary.loadDiaryEntries()[0].annotations[0].content, "这里很美");
assert.equal(diary.loadDiaryEntries()[0].revisionHistory.length, 0, "annotations must not consume content revisions");
diary.updateDiaryEntry(entry.id, { title: "星夜" });
diary.restoreDiaryEntryRevision(entry.id);
assert.equal(diary.loadDiaryEntries()[0].annotations[0].content, "这里很美", "restoring a diary keeps annotations");

// Real Dexie queries over IndexedDB, including the v1-to-v2 index migration.
Dexie.dependencies.indexedDB = indexedDB; Dexie.dependencies.IDBKeyRange = IDBKeyRange;
const old = new Dexie("AiPhoneHeartbeatDB");
old.version(1).stores({ configs: "id", states: "id", logs: "id,[accountId+characterId]" });
await old.open();
await old.table("logs").bulkPut([
  { id: "expired", accountId: "other", characterId: "b", at: Date.now() - 4 * 86400000, status: "pass", reason: "old", detail: "" },
  { id: "recent", accountId: "account", characterId: "a", at: Date.now() - 2 * 86400000, status: "sent", reason: "recent", detail: "" },
]);
old.close();
const core = moduleFrom("lib/heartbeat/core.ts");
const heartbeat = moduleFrom("lib/heartbeat/storage.ts", { dexie: Dexie, "./core": core });
assert.equal((await heartbeat.loadHeartbeatLogs("account", "a")).length, 1);
assert.equal((await heartbeat.loadHeartbeatLogs("other", "b")).length, 0, "old rows are removed across scopes");
await heartbeat.appendHeartbeatLog("account", "a", "pass", "cooldown");
assert.equal((await heartbeat.loadHeartbeatLogs("account", "a")).length, 2);
assert.equal((await heartbeat.loadHeartbeatLogs("other", "a")).length, 0, "account scoping remains intact");
console.log("Diary fixed-time/interval scheduling, annotation persistence, Bézier curves and real IndexedDB log retention passed.");
