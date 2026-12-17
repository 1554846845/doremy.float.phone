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
  "@/lib/uuid": { uuid: randomUUID },
  "./kv-db": { kvGet: k => local.get(k) || null, kvSetAsync: async (k, v) => local.set(k, v), kvRemove: k => local.delete(k), registerDynamicPrefix() {} },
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

// Read-only migration retains legacy IDs, timestamps, notes and check-in history.
account = "legacy";
const legacy = { id: "old-task", kind: "task", title: "旧计划", date: "2026-12-01", category: "英语备考", cadence: "daily", target: 2, unit: "题", pinned: false, completed: ["2026-12-14"], note: "原来的角色鼓励", updatedAt: clock - 1000 };
local.set(study.STUDY_PREFIX + account, JSON.stringify({ rows: [legacy] }));
const rawLegacy = local.get(study.STUDY_PREFIX + account);
const migrated = study.studySnapshot().tasks[0];
assert.equal(migrated.id, "old-task"); assert.equal(migrated.note, legacy.note); assert.equal(migrated.currentProgress, 2);
assert.equal(migrated.updatedAt, legacy.updatedAt); assert.equal(migrated.subtasks.length, 0);
assert.equal(local.get(study.STUDY_PREFIX + account), rawLegacy, "reading old data must not rewrite or discard it");
account = "upgrade";
const [exam] = await study.manageStudyTask({ kind: "exam", title: "蓝桥杯 Python", date: "2027-04-10", description: "动态规划与搜索", color: "#8ed3bf", pinned: true, note: "一起稳稳准备" }, "小星");
assert.equal(exam.note, "一起稳稳准备", "create must retain the role's note");
await study.manageStudyTask({ action: "update", id: exam.id, title: "蓝桥杯省赛", description: "再看一遍真题" });
assert.equal(study.studySnapshot().exams[0].description, "再看一遍真题");
await study.manageStudyTask({ action: "pin", id: exam.id, pinned: false });
assert.equal(study.studySnapshot().exams[0].pinned, false);
const [weekly] = await study.manageStudyTask({ title: "复习数理基础", category: "考研数学", color: "#c6a3e8", description: "第3章 例题1～2", cadence: "weekly", weekdays: [1,3], target: 2, unit: "题", expectedMinutes: 35, note: "今天先做一道就好", subtasks: [{title:"读题",completed:true},{title:"独立计算"}] }, "小星");
await study.manageStudyTask({ action: "progress", id: weekly.id, progress: 1 });
let rich = study.studySnapshot();
assert.equal(rich.today.length, 1); assert.equal(rich.progressRate, 50); assert.equal(rich.tasks[0].currentProgress, 1);
assert.equal(rich.tasks[0].description, "第3章 例题1～2"); assert.equal(rich.tasks[0].subtasks[0].done, true);
assert.equal(rich.customCategories[0].name, "考研数学"); assert.equal(rich.tasks[0].note, "今天先做一道就好");
await study.manageStudyTask({ action: "subtask", id: weekly.id, subtaskId: weekly.subtasks[1].id, completed: true });
await study.manageStudyTask({ action: "update", id: weekly.id, subtasks: [{id:weekly.subtasks[0].id,title:"仔细读题"},{id:weekly.subtasks[1].id,title:"独立计算"}], note: "做得很棒" });
assert.ok(study.studySnapshot().tasks[0].subtasks.every(s => s.done));
await assert.rejects(study.manageStudyTask({ action: "progress", id: weekly.id, progress: 3 }));
await assert.rejects(study.manageStudyTask({ title:"无周期", cadence:"weekly", weekdays:[] }));
await assert.rejects(study.manageStudyTask({ action:"update", id:weekly.id, color:"invalid" }));
const focusCompiled = ts.transpileModule(readFileSync(new URL("../lib/study-focus.ts", import.meta.url), "utf8"), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const focusModule = {exports:{}};
vm.runInNewContext(focusCompiled, {module:focusModule,exports:focusModule.exports,require:name=>name === "./study-plan" ? study : mocks[name],Date:Clock,crypto:{randomUUID}});
const focusApi = focusModule.exports;
const focus = await focusApi.startStudyFocus(study.studySnapshot().tasks[0]);
clock += 600000;
assert.equal(focusApi.loadStudyFocus().id, focus.id, "running focus persists across application reopen");
assert.equal(await focusApi.finishStudyFocus(focus), 10);
assert.equal(study.studySnapshot().weekFocusMinutes, 10); assert.equal(focusApi.loadStudyFocus(), null);
await assert.rejects(focusApi.finishStudyFocus(focus));
await study.manageStudyTask({ action: "focus", id: weekly.id, minutes: 10, focusId: focus.id });
assert.equal(study.studySnapshot().weekFocusMinutes, 10, "repeated focus commits must not double count");
clock += 86400000; // Tuesday, not in the weekly rule.
assert.equal(study.studySnapshot().today.length, 0);
clock += 86400000; // Wednesday starts a clean recurring period.
assert.equal(study.studySnapshot().today.length, 1); assert.equal(study.studySnapshot().tasks[0].currentProgress, 0);
assert.ok(study.studySnapshot().tasks[0].subtasks.every(s => !s.done));
const shared = study.formatStudyShare();
assert.ok(!shared.includes("请温和陪伴我")); assert.ok(shared.includes("0/2 题"));
await study.manageStudyTask({ action: "delete", id: exam.id }); assert.equal(study.studySnapshot().exams.length, 0);
console.log("Study upgrade: legacy preservation, exams, role notes, custom colors/categories, weekly quantity/substeps, focus persistence/idempotence and natural sharing passed.");

// Exercise the real role-tool dispatcher rather than just the storage API.
const toolCompiled = ts.transpileModule(readFileSync(new URL("../lib/study-tools.ts", import.meta.url), "utf8"), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
const toolModule = {exports:{}};
const toolMocks = {"./study-plan":study,"./account-client":mocks["./account-client"],"./chat-storage":{loadChatSessions:()=>[{id:"private-a",characterId:"role-a"},{id:"group",isGroup:true,characterId:"role-a"}],resolveSessionCharacterId:s=>s.characterId},"./character-storage":{loadCharacters:()=>[{id:"role-a",name:"小星"}]}};
vm.runInNewContext(toolCompiled,{module:toolModule,exports:toolModule.exports,require:name=>toolMocks[name]});
const tools = toolModule.exports;
const ctx = {appId:"chat",characterId:"role-a",sessionId:"private-a"};
const toolCreate = await tools.executeStudyTool({name:"manage_study_task",args:{action:"create",kind:"exam",title:"角色新建考试",date:study.studyDay(),description:"复习第三章",note:"安心学一点点",color:"#e5b789",pinned:true}},ctx);
assert.equal(toolCreate.success,true);
const createdExam = JSON.parse(toolCreate.data).exams.find(e=>e.title === "角色新建考试");
assert.equal(createdExam.note,"安心学一点点"); assert.equal(createdExam.noteAuthor,"小星"); assert.equal(createdExam.preparationRate,100);
const toolUpdate = await tools.executeStudyTool({name:"manage_study_task",args:{action:"update",id:createdExam.id,description:"改成第四章",pinned:false}},ctx);
assert.equal(toolUpdate.success,true); assert.equal(JSON.parse(toolUpdate.data).exams.find(e=>e.id===createdExam.id).description,"改成第四章");
const toolGet = await tools.executeStudyTool({name:"get_study_plan",args:{}},ctx);
assert.equal(toolGet.success,true); assert.ok(JSON.parse(toolGet.data).tasks[0].description); assert.ok(JSON.parse(toolGet.data).customCategories.length);
assert.equal((await tools.executeStudyTool({name:"get_study_plan",args:{}},{...ctx,sessionId:"group"})).success,false);
assert.equal((await tools.executeStudyTool({name:"get_study_plan",args:{}},{...ctx,characterId:"other-role"})).success,false);
assert.equal((await tools.executeStudyTool({name:"get_study_plan",args:{}},{...ctx,signal:{aborted:true}})).success,false);
const schema = JSON.parse(tools.STUDY_TOOLS[1].parameterSchema);
for(const field of ["kind","description","note","subtasks","progress","weekdays","expectedMinutes","color","pinned"]) assert.ok(schema.properties[field]);
console.log("Study role tools: exam CRUD fields, retained creation note, full details/categories, schema exposure, session isolation and cancellation passed.");

// User-experience extensions keep the existing tool schema and old records intact.
account = "ux-extension";
const [goalA] = await study.manageStudyTask({kind:"exam",title:"联动目标A",date:"2027-04-10"});
const [goalB] = await study.manageStudyTask({kind:"exam",title:"联动目标B",date:"2027-06-12"});
const [linked] = await study.manageStudyTask({title:"关联任务",examId:goalA.id,target:2,note:"原来的批注",description:"原来的说明",subtasks:[{title:"第一步"},{title:"第二步"}]});
const goalRate = id => study.studySnapshot().exams.find(e=>e.id===id).preparationRate;
assert.equal(goalRate(goalA.id),0);
await study.manageStudyTask({action:"subtask",id:linked.id,subtaskId:linked.subtasks[0].id,completed:true});
assert.equal(goalRate(goalA.id),33,"checking one step updates the associated goal immediately");
await study.manageStudyTask({action:"progress",id:linked.id,progress:1}); assert.equal(goalRate(goalA.id),50);
await study.manageStudyTask({action:"complete",id:linked.id}); assert.equal(goalRate(goalA.id),100);
const [other] = await study.manageStudyTask({title:"另一个任务",examId:goalA.id}); assert.equal(goalRate(goalA.id),50);
await study.manageStudyTask({action:"update",id:other.id,examId:goalB.id}); assert.equal(goalRate(goalA.id),100); assert.equal(goalRate(goalB.id),0);
await study.manageStudyTask({action:"progress",id:linked.id,progress:1});
const beforeDefer = study.studySnapshot().tasks.find(t=>t.id===linked.id);
await study.postponeStudyTask(linked.id);
assert.ok(!study.studySnapshot().today.some(t=>t.id===linked.id));
const tomorrowDate = new Clock(); tomorrowDate.setDate(tomorrowDate.getDate()+1); const tomorrow = study.studyDay(tomorrowDate);
const moved = study.studySnapshot(account,tomorrow).tasks.find(t=>t.id===linked.id);
assert.equal(moved.currentProgress,1); assert.equal(moved.note,beforeDefer.note); assert.equal(moved.description,beforeDefer.description);
assert.deepEqual(JSON.parse(JSON.stringify(moved.subtasks)),JSON.parse(JSON.stringify(beforeDefer.subtasks)));
const [weeklyMoved] = await study.manageStudyTask({title:"可顺延的周期任务",cadence:"weekly",weekdays:[new Clock().getDay()],target:3,subtasks:[{title:"已读的一小段",completed:true}],progress:1});
const originalDay = study.studyDay();
await study.postponeStudyTask(weeklyMoved.id);
assert.equal(study.studySnapshot(account,tomorrow).today.some(t=>t.id===weeklyMoved.id),true,"deferred weekly task is visible even on a non-scheduled weekday");
clock += 86400000;
assert.equal(study.studyPeriodKey(study.loadStudyPlan().rows.find(t=>t.id===weeklyMoved.id)),originalDay);
assert.equal(study.studySnapshot().tasks.find(t=>t.id===weeklyMoved.id).subtasks[0].done,true);
await study.postponeStudyTask(weeklyMoved.id); assert.ok(!study.studySnapshot().today.some(t=>t.id===weeklyMoved.id));
await assert.rejects(study.manageStudyTask({title:"无效关联",examId:"missing"}));
// A stopwatch can exceed 25 minutes; midnight splits log durations into their real days.
clock = new Clock(2026,11,17,23,55).getTime();
const oldCategory = study.loadStudyPlan().rows.find(t=>t.id===other.id).category;
const longFocus = await focusApi.startStudyFocus(study.loadStudyPlan().rows.find(t=>t.id===other.id),{mode:"stopwatch",minutes:25});
await study.manageStudyTask({action:"update",id:other.id,category:"改名后的分类"});
clock += 40*60000;
const parallelFinish = await Promise.all([focusApi.finishStudyFocus(longFocus),focusApi.finishStudyFocus(longFocus)]);
assert.deepEqual(parallelFinish,[40,40]);
let logs = study.loadStudyPlan().rows.find(t=>t.id===other.id).focusLogs;
assert.equal(logs.length,2); assert.equal(logs[0].day,"2026-12-17"); assert.equal(logs[0].minutes,5); assert.equal(logs[1].minutes,35);
assert.equal(logs[0].category,oldCategory,"footprints retain the category at focus start");
assert.equal(study.studySnapshot().focusFootprints.find(d=>d.day === "2026-12-18").categories[0].minutes,35);
const switching = await focusApi.startStudyFocus(study.loadStudyPlan().rows.find(t=>t.id===other.id),{mode:"countdown",minutes:45});
clock += 5*60000;
const up = await focusApi.changeStudyFocusMode(switching,"stopwatch"); assert.equal(up.startedAt,switching.startedAt);
clock += 25*60000; assert.equal(focusApi.studyFocusElapsed(up),30);
await assert.rejects(focusApi.changeStudyFocusMode(up,"countdown",25));
const down = await focusApi.changeStudyFocusMode(up,"countdown",45); clock += 5*60000; assert.equal(await focusApi.finishStudyFocus(down),35);
const timed = await focusApi.startStudyFocus(study.loadStudyPlan().rows.find(t=>t.id===other.id),{mode:"countdown",minutes:25});
clock += 35*60000; assert.equal(await focusApi.finishStudyFocus(timed),25,"a completed pomodoro logs its actual timer window, not idle time after it ended");
console.log("Study UX: linked goal progress, quantity/substeps, preserved deferred occurrences, stopwatch/mode switching, cross-midnight logs and concurrent exit-save passed.");
