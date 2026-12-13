import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import vm from "node:vm";
import ts from "typescript";

let account = "student-a";
let clock = new Date(2026, 11, 13, 23, 59).getTime();
class Clock extends Date { constructor(...args) { super(...(args.length ? args : [clock])); } static now() { return clock; } }
const local = new Map(); const remote = new Map();
let configured = false, fail = false, beforeUpload;
const mocks = {
  "./kv-db": { kvGet: k => local.get(k) || null, kvSetAsync: async (k, v) => local.set(k, v), registerDynamicPrefix() {} },
  "./account-client": { loadActiveAccountId: () => account },
  "./cloud-backup/config": { loadCloudBackupConfig: () => ({}), isCloudBackupConfigured: () => configured },
  "./cloud-backup/storage-client": {
    ensureBucket: async () => { if (fail) throw Error("offline"); },
    listObjects: async (_, prefix, limit, sort, offset) => [...remote.keys()].filter(k => k.startsWith(prefix + "/")).slice(offset, offset + limit).map(k => ({ name: k.slice(prefix.length + 1) })),
    getObject: async (_, path) => remote.has(path) ? new Blob([remote.get(path)]) : null,
    putObject: async (_, path, body) => { if (beforeUpload) { const fn = beforeUpload; beforeUpload = null; await fn(); } remote.set(path, body); },
  },
};
const compiled = ts.transpileModule(readFileSync(new URL("../lib/study-plan.ts", import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const module = { exports: {} };
vm.runInNewContext(compiled, { module, exports: module.exports, require: name => { assert.ok(mocks[name], name); return mocks[name]; }, Date: Clock, crypto: { randomUUID }, window: new EventTarget(), Event, Blob, setTimeout: () => 1, clearTimeout() {} });
const study = module.exports;
assert.equal(study.validStudyDate("2027-02-29"), false);
assert.equal(study.remainingDays("2026-12-14", "2026-12-13"), 1);
const [daily] = await study.manageStudyTask({ title: "两道算法", cadence: "daily", target: 2 });
const [stage] = await study.manageStudyTask({ title: "专业课作业", date: "2026-12-12", cadence: "stage" });
await study.manageStudyTask({ action: "complete", id: daily.id });
await study.manageStudyTask({ action: "complete", id: daily.id });
assert.equal(study.studySnapshot().done, 1);
assert.equal(study.studySnapshot().rate, 50);
clock += 120000;
assert.equal(study.studySnapshot().done, 0, "daily completion resets across local midnight");
await study.manageStudyTask({ action: "complete", id: stage.id });
await study.manageStudyTask({ action: "comment", id: stage.id, note: "已经做得很好啦" }, "小星");
assert.ok(study.studySnapshot().tasks.find(t => t.id === stage.id).note.startsWith("小星："));
const parts = await study.manageStudyTask({ action: "split", id: daily.id, titles: ["读题", "写思路"] });
assert.equal(parts.length, 3);
assert.equal(study.studySnapshot().tasks.length, 3);
await assert.rejects(study.manageStudyTask({ action: "create", title: "", target: -1 }));
account = "student-b"; assert.equal(study.studySnapshot().tasks.length, 0);
await study.manageStudyTask({ title: "B的任务" }); account = "student-a";
assert.equal(study.studySnapshot().tasks.length, 3, "accounts cannot share study state");
assert.match(await study.syncStudyPlan(), /本机/);
configured = true;
await study.syncStudyPlan(); assert.equal(remote.size, 4);
const savedLocal = local.get(study.STUDY_PREFIX + encodeURIComponent(account));
local.delete(study.STUDY_PREFIX + encodeURIComponent(account));
await study.syncStudyPlan(); assert.equal(study.studySnapshot().tasks.length, 3, "new device pulls cloud records");
await study.manageStudyTask({ action: "delete", id: stage.id });
await study.syncStudyPlan();
local.set(study.STUDY_PREFIX + encodeURIComponent(account), savedLocal);
await study.syncStudyPlan();
assert.equal(study.studySnapshot().tasks.some(t => t.id === stage.id), false, "offline stale device cannot resurrect deleted tasks");
await study.manageStudyTask({ action: "create", title: "上传中编辑" });
beforeUpload = async () => study.manageStudyTask({ action: "comment", id: parts[1].id, note: "上传中保留这条" });
await study.syncStudyPlan();
assert.ok(study.studySnapshot().tasks.find(t => t.id === parts[1].id).note.includes("上传中保留这条"));
await study.syncStudyPlan();
fail = true; const before = JSON.stringify(study.studySnapshot());
await assert.rejects(study.syncStudyPlan()); assert.equal(JSON.stringify(study.studySnapshot()), before);
console.log("Study plan: CRUD, split, dates, midnight, progress, comments, isolation, offline persistence, cloud restore/tombstones and concurrent edits passed.");
