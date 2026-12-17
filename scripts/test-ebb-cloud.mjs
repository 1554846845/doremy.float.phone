import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import ts from "typescript";
import { initialState } from "../lib/heartbeat/core.ts";
import { Coordinator } from "../workers/proactive/worker.mjs";
import { CloudHeartbeat } from "../server/heartbeat-daemon/policy.mjs";

test("EbbingFlow clean turn, recall, filtered migration and resume", async () => {
  let fail = false;
  const more = [], calls = [], kv = new Map(), mocks = {
    "./rich-message-parser": { parseAIResponse:content=>({parts:[{content}]}) },
    "./account-client": { loadActiveAccountId: () => "local" },
    "./character-storage": { loadCharacters:()=>[{id:"r",name:"林"}] },
    "./memory-storage": { getAllCharacterIdsWithMemories:async()=>["r"], loadMemoryEntries:async()=>[
      ...more, {id:"a",type:"long_term",content:"长期"}, {id:"b",type:"core",content:"核心"},
      {id:"c",type:"long_term",content:"隔离",metadata:{category:"terraria"}},
    ] },
  };
  function load(name) {
    const source = readFileSync(new URL("../lib/"+name+".ts",import.meta.url),"utf8");
    const js = ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    const out = {};
    new Function("exports","require","localStorage","location","fetch",js)(out,k=>mocks[k],
      {getItem:k=>kv.get(k),setItem:(k,v)=>kv.set(k,v)}, {protocol:"http:",origin:"http://47.242.170.178"},
      async(url,init)=>{ assert.equal(url.href,"http://47.242.170.178/ebb/v1/chat/completions"); assert.equal(init.headers["X-Ebb-Authorization"],"Bearer test-token"); calls.push(JSON.parse(init.body)); if (fail && calls.length === 5) return new Response(null,{status:503}); return Response.json({choices:[{message:{content:"喜欢春天"}}]}); });
    return out;
  }
  mocks["./text-tool-protocol"] = load("text-tool-protocol");
  mocks["./shell-detect"] = { isShellEnvironment: () => false };
  mocks["./service-defaults"] = load("service-defaults");
  const ebb = load("ebbingflow");
  const h = [{role:"user",content:"旧信息"},{role:"assistant",content:"旧回复"},{role:"user",content:"你好\n[DEBUG] 日志"},
    {role:"user",mediaType:"system_instruction",content:"禁止"}];
  assert.equal(await ebb.recallEbb("林",h),"");
  const cfg = {...ebb.loadEbb(),enabled:true,token:"test-token",userId:"test"};
  ebb.saveEbb(cfg);
  assert.match(await ebb.recallEbb("林",h),/喜欢春天/);
  ebb.recordEbb(h,[{name:"林",text:'早<tool_call>abc</tool_call>{"nested":{"a":[1]}}安'}]);
  assert.equal(calls[1].messages[1].content,"[MEMORY_WRITE] 江冬：你好\n林：早安");
  await ebb.migrateEbb(cfg,()=>{});
  await ebb.migrateEbb(cfg,()=>{});
  assert.equal(calls.length,3);
  assert.match(calls[2].messages[1].content,/长期/);
  assert.match(calls[2].messages[1].content,/核心/);
  assert.doesNotMatch(calls[2].messages[1].content,/隔离/);
  for (let i=0;i<6;i++) more.push({id:"extra"+i,type:"long_term",content:"memo"+i});
  fail = true;
  const job = ebb.migrateEbb(cfg,()=>{});
  assert.equal(ebb.migrateEbb(cfg,()=>{}),job);
  await assert.rejects(job,/503/);
  await load("ebbingflow").migrateEbb(cfg,()=>{});
  assert.equal(calls.length,6);
  assert.match(calls[5].messages[1].content,/memo5/);
  assert.doesNotMatch(calls[5].messages[1].content,/memo[0-4]/);
});

test("daemon HTTP, authenticated state, foreground protection, urgent XHS and stop",async t=>{
  const dir = mkdtempSync(join(tmpdir(),"phone-hb-"));
  const token = crypto.randomUUID();
  Object.assign(process.env,{CLIENT_TOKEN:token,SITE_URL:"https://test.invalid",ALLOWED_ORIGINS:"https://test.invalid",
    DATA_FILE:join(dir,"state.json"),PORT:"0",HOST:"127.0.0.1",BARK_KEY:""});
  const { server } = await import("../server/heartbeat-daemon/server.mjs");
  t.after(async()=>{ await new Promise(resolve=>server.close(resolve)); rmSync(dir,{recursive:true}); });
  if (!server.listening) await once(server,"listening");
  const base = "http://127.0.0.1:"+server.address().port+"/v1/";
  const call = (path,body,method=body?"POST":"GET")=>fetch(base+path,{method,headers:{Authorization:"Bearer "+token},body:body&&JSON.stringify(body)});
  assert.equal((await fetch(base+"heartbeat/state")).status,401);
  assert.equal((await call("start",{})).status,200);
  const now = Date.now();
  const c = {characterId:"r",name:"林",sessionId:"s",messages:[],enabled:true,lastUserAt:now-600000,
    heartbeat:{account:"test",state:initialState("r",now-600000),role:{enabled:true,sleepEnabled:false},
      config:{enabled:true,threshold:0,tickMinutes:1,quietEnabled:false},lastContact:now-600000}};
  assert.equal((await call("context",{contexts:[c]},"PUT")).status,200);
  assert.equal((await (await call("heartbeat/state")).json()).states[0].characterId,"r");
  const event = {characterId:"r",id:"one",kind:"reminder",reason:"提醒"};
  assert.equal((await call("heartbeat/trigger",event)).status,409);
  assert.equal((await call("stop",{})).status,200);
  assert.equal((await call("heartbeat/trigger",event)).status,409);

  const store = new Map();
  store.put = store.set;
  const engine = new CloudHeartbeat(store);
  c.heartbeat = engine.snapshot(c);
  c.updatedAt = now;
  c.activeAt = now - 61000;
  store.set("contexts",[c]);
  const plan = engine.plan(c,[],now);
  assert.ok(engine.valid(c,plan,now));
  const empty = {...c, heartbeat:{...c.heartbeat, state:initialState("r",now+30000)}};
  assert.equal(engine.snapshot(empty).state.updatedAt,c.heartbeat.state.updatedAt);
  assert.equal(engine.state(empty,[]).lastWakeAt,now);
  assert.equal(engine.plan(c,[],now+2000),undefined);
  assert.equal(engine.valid({...c,activeAt:now},plan,now),false);
  const index = [{characterId:"r",createdAt:now+1}];
  assert.equal(engine.state(c,index).spoken,1);
  assert.equal(engine.plan(c,index,now+61000),undefined);
  c.heartbeat.quiet = "00:00-23:59";
  assert.ok(engine.muted(c,new Date(2026,3,1,12).getTime()));
  c.heartbeat.muted = true;
  const owner = {body:async()=>({...event,kind:"xhs",noteId:"a"}),model:async()=>({action:"send",text:"收到"})};
  await engine.api("/v1/heartbeat/trigger",{method:"POST"},owner);
  await engine.api("/v1/heartbeat/trigger",{method:"POST"},owner);
  assert.equal(store.get("urgent").length,1);

  // Real coordinator loop with in-memory delivery and a deterministic model.
  store.clear();
  store.transaction = fn=>fn(store);
  store.list = ()=>new Map();
  c.heartbeat.quiet = "";
  c.heartbeat.muted = false;
  store.set("contexts",[c]);
  const coordinator = new Coordinator({storage:store},{
    heartbeat:engine, MESSAGES:{get:k=>store.get(k),put:(k,v)=>store.set(k,JSON.parse(v))}
  });
  let sent = 0;
  coordinator.model = async()=>({action:"send",text:"今天还好吗",topic:"hello"});
  coordinator.notify = async m=>{assert.equal(m.text,"今天还好吗");sent++;return true;};
  await coordinator.tick(now);
  await coordinator.tick(now+15000);
  assert.equal(sent,1);
  assert.equal(store.get("index").length,1);
  const messages = await coordinator.fetch(new Request("https://internal/v1/messages?device=test"));
  assert.equal((await messages.json()).entries[0].text,"今天还好吗");
});

test("Android service URLs, saved settings and browser isolation", async () => {
  const calls = [], store = new Map(), shell = {};
  const modules = {
    "./kv-db": { registerKvMigration() {}, kvGet: k => store.get(k) },
    "./account-client": { loadActiveAccountId: () => "local" },
  };
  for (const name of ["shell-detect", "service-defaults", "cloud-proactive-config", "cloud-proactive-client", "ebbingflow"]) {
    const source = readFileSync(new URL("../lib/" + name + ".ts", import.meta.url), "utf8");
    const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
    const out = modules["./" + name] = {};
    new Function("exports","require","window","location","localStorage","fetch",js)(
      out, k => modules[k], shell, {origin:"https://localhost", protocol:"https:"},
      {getItem: k => store.get(k)}, async url => { calls.push(String(url)); return Response.json({}); }
    );
  }
  const {loadEbb} = modules["./ebbingflow"];
  const {loadCloudProactive} = modules["./cloud-proactive-config"];
  const {cloudProactiveFetch} = modules["./cloud-proactive-client"];
  assert.equal(loadEbb().url, "/ebb");
  assert.equal(loadCloudProactive().url, "/heartbeat");
  shell.__FLOAT_SHELL__ = true;
  const origin = "http://47.242.170.178";
  assert.equal(loadEbb().url, origin + "/ebb");
  assert.equal(modules["./service-defaults"].serviceDefault("draw"), origin + "/draw");
  assert.equal(loadCloudProactive().url, origin + "/heartbeat");
  await cloudProactiveFetch("heartbeat/state");
  assert.deepEqual(calls, [origin + "/heartbeat/v1/heartbeat/state"]);
  await assert.rejects(cloudProactiveFetch("test", {}, {daemon:true, url:"http://example.org/heartbeat"}));
  for (const url of ["", "https://my.example/custom"]) {
    store.set("phone.ebb.v1:local", JSON.stringify({url:url || "/ebb"}));
    store.set("cloud_proactive_v1", JSON.stringify({daemon:true, url:url || "/heartbeat"}));
    assert.equal(loadEbb().url, url || origin + "/ebb");
    assert.equal(loadCloudProactive().url, url || origin + "/heartbeat");
  }
});

test("MCP baseline, sleep and foreground bypass, dedup and retry", async () => {
  const {startPolling} = await import("../server/heartbeat-daemon/poll.mjs");
  const store = new Map([["enabled",true]]);
  store.put = store.set;
  const engine = new CloudHeartbeat(store);
  const now = Date.now();
  const c = {characterId:"r",sessionId:"s",name:"Test",browse:true,enabled:true,updatedAt:now,activeAt:now,messages:[],
    heartbeat:{account:"test",state:initialState("r",now),role:{enabled:true,sleepEnabled:true,sleepStart:"00:00",sleepEnd:"23:59"},config:{enabled:true}}};
  c.heartbeat = engine.snapshot(c);
  store.set("contexts",[c]);
  let calls=0, pushes=0; const posted=[];
  const owner={body:r=>r.json(),model:async()=>{if (++calls===1) throw Error("timeout"); return {action:"send",text:"draft"};},notify:async()=>{pushes++;}};
  const incoming = (id,comment_id)=>({id,comment_id,feed_id:"note",feed_xsec_token:"token",from:{user_id:"u",nickname:"陌生人"},comment_text:"原话"});
  const items = [incoming("old","first")];
  const read = async (_,name,args)=>{
    if(name==="list_notifications") return {structuredContent:{tab:"mentions",items}};
    assert.equal(name,"get_feed_detail");
    assert.equal(args.xsec_token,"token");
    return {structuredContent:{data:{note:{noteId:"note",title:"原帖",desc:"正文",user:{userId:"a"},imageList:[]},
      comments:{list:items.map(r=>({id:r.comment_id,userInfo:{userId:"u"},content:"原话"}))}}}};
  };
  async function poll() {
    const stop=startPolling(store,{heartbeat:engine,XHS_URL:"test",XHS_CHARACTER_ID:"r"},owner,read,async (_,name,args)=>{posted.push({name,args});if(args.comment_id==="ambiguous")throw Error("timeout");return JSON.stringify({structuredContent:args});});
    await new Promise(resolve=>setTimeout(resolve,30));
    stop();
  }
  await poll();
  assert.equal(calls,0);
  items.unshift(incoming("new","comment"));
  await poll();
  assert.equal(engine.status().pending,1);
  store.get("xhsQueue")[0].retryAt=0;
  await poll();
  await poll();
  assert.equal(calls,2);
  assert.equal(pushes,0);
  items.unshift(incoming("another","comment"),{id:"no-target"});
  await poll();
  assert.equal(calls,2);
  assert.deepEqual(posted,[{name:"reply_notification",args:{comment_id:"comment",content:"draft"}}]);
  assert.equal(engine.status().deliveries[0].status,"sent");
  const state=await (await engine.api("/v1/heartbeat/state",{method:"GET"},owner)).json();
  assert.equal(state.deliveries[0].quote,"原话");
  assert.equal(state.deliveries[0].content,"draft");
  assert.equal(state.deliveries[0].title,"原帖");
  assert.equal(state.deliveries[0].account,"test");
  assert.equal(engine.status().drafts.length,0);
  items.unshift(incoming("timeout","ambiguous"));
  await poll();
  items.unshift(incoming("timeout-again","ambiguous"));
  await poll();
  assert.equal(posted.length,2);
  assert.equal(engine.status().deliveries.at(-1).status,"unknown");
  assert.equal(engine.status().pending,0);
  assert.equal((await (await engine.api("/v1/heartbeat/state",{method:"GET"},owner)).json()).deliveries.length,1);
  items.unshift({...incoming("bad","changed"),comment_text:"被修改"},incoming("ok","fresh"));
  await poll();
  assert.equal(posted.at(-1).args.comment_id,"fresh");
  assert.equal(engine.status().pending,1);
  assert.equal(store.get("xhsReply:changed"),undefined);
  assert.equal(store.get("urgent"),undefined);
});
