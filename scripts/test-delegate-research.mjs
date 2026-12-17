import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import ts from "typescript";

const source = file => readFileSync(new URL("../lib/" + file + ".ts", import.meta.url), "utf8");
function compile(input, mocks = {}) {
    const exports = {};
    const js = ts.transpileModule(input, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    vm.runInNewContext(js, { exports, ...mocks });
    return exports;
}
const { runResearch } = compile(source("delegate-research"));
const evidence = { text: "fact", sources: ["msg-42"] };
const responses = ['{"action":"chat","args":{"query":"a"}}', '{"action":"memory","args":{}}', '{"answer":"fact [S1]"}'];
const reads = [];
const output = await runResearch("test", async () => responses.shift(), async action => { reads.push(action); return evidence; });
assert.deepEqual(reads, ["chat", "memory"]);
assert.match(output, /\[S1\] msg-42/);
for (const action of ["delegate_research", "点赞", "评论", "删除", "记账", "写入记忆", "device", "__proto__"]) {
    await assert.rejects(runResearch("test", async () => JSON.stringify({ action, args: {} }), () => reads.push(action)), /拒绝/);
}
assert.equal(reads.length, 2);
let steps = 0;
await runResearch("test", async () => JSON.stringify({ action: "chat", args: { query: steps } }), () => { steps++; return evidence; });
assert.equal(steps, 5);
await assert.rejects(runResearch("test", () => assert.fail(), () => assert.fail(), AbortSignal.abort()), /abort/i);

const bindings = { globalDefaults: {apiConfigId:"global"}, characterBindings:[{characterId:"c", defaults:{apiConfigId:"default"}, appOverrides:{chat:{apiConfigId:"main"},heartbeat:{apiConfigId:"cheap"}}}] };
const apis = ["global","default","main","cheap","helper"].map(id => ({id, enableImageRecognition:id==="cheap"}));
const settings = source("settings-storage");
const { researchApi, boundAppApi } = compile(settings.slice(settings.indexOf("export function getCharacterBinding"), settings.indexOf("export function resolveAuxiliaryApiConfig")), {
    loadBindingConfig: () => bindings, loadApiConfigs: () => apis,
});
assert.equal(researchApi("c").id, "default");
assert.equal(boundAppApi("c", "tool_round"), undefined);
bindings.characterBindings[0].appOverrides.research = {apiConfigId:"helper"};
assert.equal(researchApi("c").id, "helper");
assert.equal(researchApi("c", true).id, "cheap");

const chat = source("chat-engine");
const requests = [];
const decisions = ['[获取指令:delegate_research]', '草稿[执行动作:delegate_research({"goal":"test"})]', 'DONE'];
const { generateChatCompletionCore } = compile("export " + chat.slice(chat.indexOf("async function generateChatCompletionCore"), chat.indexOf("// Memory: increment event counter", chat.indexOf("async function generateChatCompletionCore"))) + "return {parts};}", {
    ...compile(source("text-tool-protocol")),
    buildChatPromptMessages: async () => ({ llmMessages: [], character: {id:"c"}, planner:"cheap", config:"main", toolsEnabled:true, collectQuote:t=>t }),
    mergeAppTags:()=>["followup"], getMaxToolRounds:()=>4, throwIfAborted:()=>{}, isSessionStreamingEnabled:()=>false,
    sendLLMRequest:async (api,_,messages) => {
        requests.push(api);
        if (api === "cheap") return decisions.shift();
        assert.match(JSON.stringify(messages), /msg-42/);
        assert.doesNotMatch(JSON.stringify(messages), /草稿/);
        return "正文";
    },
    runFollowUpRequest:fn=>fn(), FOLLOW_UP_RETRY_ATTEMPTS:1, FOLLOW_UP_TIMEOUT_MS:1000,
    stripPresetTexts:t=>t, extractDsmlToolCalls:text=>({text,toolCalls:[]}), parseActionTags:cleanText=>({cleanText,actions:[]}),
    parseToolFetches:t=>t.includes("获取指令")?[{name:"delegate_research"}]:[],
    parseToolCalls:t=>({toolCalls:t.includes("执行动作")?[{name:"delegate_research"}]:[]}),
    stripStateAndInnerForPrompt:t=>t, createResponseBatchId:()=>1, createToolExecutionId:()=>2,
    findEnabledToolForSchema:()=>({}), formatToolSchema:()=>"schema", resolveToolCallDisplayName:t=>t,
    executeToolCalls:async()=>[{success:true,data:output}], formatToolResults:r=>r[0].data,
});
const result = await generateChatCompletionCore({id:"s"}, [], {}, {}, {shortcutHandles:[]});
assert.deepEqual(requests, ["cheap","cheap","cheap","main"]);
assert.equal(result.parts.map(p=>p.text).join(""), "正文");
console.log("Read-only research, limits, bindings and planner handoff passed.");
