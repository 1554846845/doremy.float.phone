import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";

function loadTs(file, dependencies = {}) {
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(code, { exports, require: name => {
    if (!(name in dependencies)) throw new Error(`Unexpected dependency: ${name}`);
    return dependencies[name];
  }, window: { dispatchEvent: event => events.push(event), addEventListener() {}, removeEventListener() {} }, document: { visibilityState: "visible", addEventListener() {}, removeEventListener() {} }, CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail; } }, console: { warn() {} }, Date, Map, Set, Promise });
  return exports;
}
const events = [];
const policy = loadTs("lib/diary-daily-policy.ts");
const today = new Date(2026,11,8,0,15).getTime();
const yesterday = new Date(2026,11,7,23,55).toISOString();
assert.equal(policy.diaryAttemptIsDue(yesterday,24,true,today), true, "new local day catches up before 24 hours");
assert.equal(policy.diaryAttemptIsDue(yesterday,24,false,today), false, "interval checks preserve their cadence");
assert.equal(policy.hasDiaryForDay([{characterId:"a",createdAt:yesterday,updatedAt:new Date(today).toISOString()}],"a",today), false, "editing an old entry is not today's entry");
assert.equal(policy.hasDiaryForDay([{characterId:"a",createdAt:new Date(today).toISOString(),trigger:"manual"}],"a",today), true, "manual letters count toward today's automatic check");
assert.equal(policy.hasDiaryForDay([{characterId:"b",createdAt:new Date(today).toISOString()}],"a",today), false, "each character is independent");

let entries, settings, calls, configured, pending, generate;
const service = loadTs("lib/diary-entry-timer-service.ts", {
  "./bg-timer": { bgSetInterval:()=>()=>{} },
  "./character-storage": { loadCharacters:()=>[{id:"a",name:"A"},{id:"b",name:"B"}] },
  "./diary-entry-engine": { generateDiaryEntryForCharacter:async id=>{ calls.push(id); return generate(id); } },
  "./diary-generating-tracker": { isDiaryGenerating:id=>pending.has(id) },
  "./diary-daily-policy": policy,
  "./settings-storage": { loadBindingConfig:()=>({}), resolveBinding:()=>({apiConfigId:"api"}), loadApiConfigs:()=>configured ? [{id:"api"}] : [] },
  "./diary-entry-storage": { loadDiaryEntries:()=>entries, loadDiaryEntryTimerSettings:()=>settings, saveDiaryEntryTimerSettings:next=>{ settings=next; }, createDiaryEntry:entry=>{ entries.push({...entry,createdAt:new Date().toISOString()}); } },
});
function reset() {
  entries=[]; calls=[]; configured=true; pending=new Set(); events.length=0;
  settings={enabled:true,intervalHours:24,characterIds:["a"],lastRunAtByCharacter:{}};
  generate=async()=>({title:"letter",body:"正文",blocks:[{type:"paragraph",text:"正文"}]});
}
reset();
await Promise.all([service.runDiaryEntryTimerCheck({catchUp:true}),service.runDiaryEntryTimerCheck({catchUp:true}),service.runDiaryEntryTimerCheck()]);
assert.equal(calls.length,1,"concurrent startup/entry/interval checks make one request");
assert.equal(entries.length,1);
await service.runDiaryEntryTimerCheck({catchUp:true});
assert.equal(calls.length,1,"re-entry never duplicates a saved letter");
assert.ok(events.every(e=>e.type==="diary-entries-updated"),"background generation is silent");

reset(); entries=[{characterId:"a",trigger:"manual",createdAt:new Date().toISOString()}];
await service.runDiaryEntryTimerCheck({catchUp:true}); assert.equal(calls.length,0);
reset(); pending.add("a"); await service.runDiaryEntryTimerCheck(); assert.equal(calls.length,0,"manual generation in progress is skipped");
reset(); settings.enabled=false; await service.runDiaryEntryTimerCheck(); assert.equal(calls.length,0,"saved opt-out is respected");
reset(); configured=false; await service.runDiaryEntryTimerCheck(); assert.equal(calls.length,0); assert.equal(Object.keys(settings.lastRunAtByCharacter).length,0,"missing configuration consumes no attempt");
reset(); generate=async()=>{assert.ok(settings.lastRunAtByCharacter.a,"attempt is persisted before request");throw Error("offline");};
await service.runDiaryEntryTimerCheck({catchUp:true}); await service.runDiaryEntryTimerCheck({catchUp:true});
assert.equal(calls.length,1,"failure does not create an automatic retry loop"); assert.equal(entries.length,0,"failed generation is not saved");
reset(); settings.characterIds=["a","b"]; generate=async()=>{entries.push({characterId:"b",createdAt:new Date().toISOString()});return {body:"letter",blocks:[]};};
await service.runDiaryEntryTimerCheck(); assert.deepEqual(calls,["a"],"recheck the next character after awaited work");
reset(); generate=async()=>{entries.push({characterId:"a",createdAt:new Date().toISOString()});return {body:"letter",blocks:[]};};
await service.runDiaryEntryTimerCheck(); assert.equal(entries.length,1,"a letter saved during the request wins");
console.log("PASS: daily catch-up, local dates, manual coexistence, concurrency, saved opt-out, missing API, silent updates, failure backoff and save-time deduplication");
