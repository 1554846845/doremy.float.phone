import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

function load(file, mocks) {
  const module = { exports: {} };
  const source = ts.transpileModule(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  vm.runInNewContext(source, { module, exports: module.exports, require: name => { assert.ok(name in mocks, name); return mocks[name]; } });
  return module.exports;
}
let account = "study-a";
const kv = new Map();
const prefs = load("lib/study-ui-preferences.ts", {
  "./kv-db": { kvGet: key => kv.get(key), kvSetAsync: async (key,value) => kv.set(key,value), registerDynamicPrefix() {} },
  "./account-client": { loadActiveAccountId: () => account },
});
assert.equal(prefs.loadStudyCollapse(), true);
await prefs.saveStudyCollapse(false); assert.equal(prefs.loadStudyCollapse(), false);
account = "study-b"; assert.equal(prefs.loadStudyCollapse(), true);
account = "study-a"; assert.equal(prefs.loadStudyCollapse(), false);

let state = { currentTrack: { id: "song-1", title: "真实酷狗歌曲", artist: "歌手", kugou: {hash:"hash"}, listenScope: {accountId:"study-a",characterId:"role"} }, isPlaying: true, volume: 0.42 };
let calls = 0;
const bridge = {
  getState: () => state,
  pause: () => { state.isPlaying = false; calls++; }, resume: () => { state.isPlaying = true; calls++; },
  next: () => { state.currentTrack.title = "下一首真实歌曲"; calls++; },
  prev: () => { state.currentTrack.title = "上一首真实歌曲"; calls++; },
};
const music = load("lib/study-music.ts", {
  "./music-control-bridge": { getMusicControlBridge: () => bridge },
  "./account-client": { loadActiveAccountId: () => account },
});
assert.equal(music.readStudyMusic().title, "真实酷狗歌曲");
music.controlStudyMusic("toggle"); assert.equal(state.isPlaying, false);
music.controlStudyMusic("toggle"); assert.equal(state.isPlaying, true);
music.controlStudyMusic("next"); assert.equal(music.readStudyMusic().title, "下一首真实歌曲");
music.controlStudyMusic("prev"); assert.equal(music.readStudyMusic().title, "上一首真实歌曲");
assert.equal(state.volume, 0.42, "focus controls must preserve user volume");
account = "study-b"; assert.equal(music.readStudyMusic().available, false);
music.controlStudyMusic("toggle"); assert.equal(calls, 4, "another account's music must not be controlled");
account = "study-a"; state.currentTrack.kugou = null; assert.equal(music.readStudyMusic().available, false);
console.log("Study platform: account-scoped persistent collapse preference and real Kugou pause/resume/skip with account/volume preservation passed.");
