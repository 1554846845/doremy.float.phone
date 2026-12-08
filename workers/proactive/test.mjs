import test from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, hkdfSync, createDecipheriv } from 'node:crypto';
import worker, { Coordinator, validSubscription } from './worker.mjs';
import { quiet, beijing, eligible } from './policy.mjs';
import { sendWebPushRaw } from './web-push.mjs';
import { decisionRequest, responseText, validateRequest } from './model.mjs';
import { NtfyChannel } from './ntfy-channel.mjs';
const now = Date.parse('2026-12-07T01:05:00Z');
const context = { characterId:'c1', sessionId:'s1', name:'测试角色', enabled:true, messages:[{role:'system',content:'角色设定'}], lastUserAt:now-4*3600000, activeAt:now-3600000, updatedAt:now-3600000 };
test('沿用角色模型：三种 provider 的请求及响应格式',()=>{
  const messages=[{role:'system',content:'角色与记忆'},{role:'user',content:'上次的话题'}];
  for (const providerKind of ['openai-compatible','anthropic','gemini']) {
    const r=decisionRequest({url:'https://model.example/v1/chat/completions',providerKind,headers:{Authorization:'Bearer private'},body:{model:'chosen',tools:[{}],stream:true}},messages);
    assert.equal(r.headers.Authorization,'Bearer private');assert.equal(r.body.tools,undefined);
    if(providerKind==='openai-compatible') assert.deepEqual(r.body.messages,messages);
    if(providerKind==='anthropic') { assert.equal(r.body.system,'角色与记忆');assert.equal(r.body.messages[0].role,'user'); }
    if(providerKind==='gemini') { assert.equal(r.body.systemInstruction.parts[0].text,'角色与记忆');assert.equal(r.body.contents[0].parts[0].text,'上次的话题'); }
  }
  assert.equal(responseText('gemini',{candidates:[{content:{parts:[{thought:true,text:'内部思考'},{text:'真实回复'}]}}]}),'真实回复');
  assert.equal(responseText('anthropic',{content:[{type:'thinking',thinking:'内部思考'},{type:'text',text:'真实回复'}]}),'真实回复');
  assert.throws(()=>validateRequest({url:'https://127.0.0.1/test',providerKind:'openai-compatible'}));
});
class Storage {
  data = new Map();
  async get(k) { return structuredClone(this.data.get(k)); }
  async put(k,v) { this.data.set(k,structuredClone(v)); }
  async delete(k) { this.data.delete(k); }
  async list({prefix}) { return new Map([...this.data].filter(([k])=>k.startsWith(prefix))); }
  async transaction(fn) { return fn(this); }
}
function setup() {
  const storage = new Storage(); const kv = new Map();
  const env = { CLIENT_TOKEN:'a'.repeat(48), ALLOWED_ORIGINS:'https://phone.example', LLM_BASE_URL:'https://model.example/v1', LLM_API_KEY:'secret', LLM_MODEL:'chat', SITE_URL:'https://phone.example', MESSAGES: { get:async k=>kv.has(k)?JSON.parse(kv.get(k)):null, put:async(k,v)=>kv.set(k,v) } };
  const actor = new Coordinator({storage,getWebSockets:()=>[],waitUntil:p=>p},env);
  env.COORDINATOR = { idFromName:x=>x, get:()=>({fetch:req=>actor.fetch(req instanceof Request?req:new Request(req))}) };
  return {storage,env,actor,kv};
}
test('私有通知通道仅缓存通用提醒，重复投递同一 ID 不重复，公开写入被拒绝',async()=>{
  const state={storage:new Storage(),getWebSockets:()=>[],waitUntil:()=>{}};
  const channel=new NtfyChannel(state,{NTFY_URL:'https://ntfy.sh/private-topic'});
  await channel.publish('message-one','floatshell://open');await channel.publish('message-one','floatshell://open');
  const all=await channel.history('all',true);assert.equal(all.length,1);assert.equal(all[0].message,'小手机有新消息，打开查看。');
  assert.equal((await channel.history(all[0].id,true)).length,0);
  assert.equal((await channel.fetch(new Request('https://worker/private-topic/json?poll=1'))).status,200);
  assert.equal((await channel.fetch(new Request('https://worker/wrong/json?poll=1'))).status,404);
  assert.equal((await channel.fetch(new Request('https://worker/private-topic',{method:'POST',body:'untrusted'}))).status,404);
});
test('北京时间跨日与跨午夜免打扰',()=>{
  assert.equal(beijing(Date.parse('2026-12-07T16:00Z')).day,'2026-12-08');
  for(const hour of [15,16,23]) assert.equal(quiet(Date.parse(`2026-12-07T${hour}:00Z`)),true);
  assert.equal(quiet(Date.parse('2026-12-07T00:00Z')),false);
});
test('在线、最近聊天、未回复时拉长间隔及过期快照',()=>{
  assert.equal(eligible(context,[],now),true);
  assert.equal(eligible({...context,activeAt:now},[],now),false);
  assert.equal(eligible({...context,lastUserAt:now},[],now),false);
  assert.equal(eligible({...context,updatedAt:now-8*86400000},[],now),false);
  assert.equal(eligible(context,[1,2].map((x)=>({characterId:'c1',createdAt:now-(3+x/10)*3600000})),now),false);
  const longContext = {...context,lastUserAt:now-7*86400000,updatedAt:now-3600000};
  const oldUnanswered = [1,2,3,4,5].map(x=>({characterId:'c1',createdAt:now-(25+x)*3600000}));
  assert.equal(eligible(longContext,oldUnanswered,now),true); // no permanent stop
  assert.equal(eligible(longContext,[...oldUnanswered,{characterId:'c1',createdAt:now-23*3600000}],now),false);

});
test('外部请求鉴权和 CORS，内部 tick 不可直接调用',async()=>{
  const {env}=setup();
  assert.equal((await worker.fetch(new Request('https://worker/v1/status'),env)).status,401);
  assert.equal((await worker.fetch(new Request('https://worker/v1/status',{headers:{Origin:'https://evil',Authorization:`Bearer ${env.CLIENT_TOKEN}`}}),env)).status,403);
  const r=await worker.fetch(new Request('https://worker/v1/status',{headers:{Origin:'https://phone.example',Authorization:`Bearer ${env.CLIENT_TOKEN}`}}),env);
  assert.equal(r.status,200); assert.equal(r.headers.get('Cache-Control'),'no-store');
  assert.equal((await worker.fetch(new Request('https://worker/tick',{method:'POST',headers:{Authorization:`Bearer ${env.CLIENT_TOKEN}`}}),env)).status,404);
  assert.equal(validSubscription({endpoint:'https://127.0.0.1/admin',keys:{}}),false);
});
test('一次性手机连接码不能重放，错误尝试有上限',async()=>{
  const {env,actor}=setup();env.PAIRING_CODE='12345678';env.PAIRING_EXPIRES=String(Date.now()+60000);
  const pair=code=>actor.fetch(new Request('https://worker/v1/pair',{method:'POST',body:JSON.stringify({code})}));
  assert.equal((await pair('00000000')).status,403);
  const r=await pair('12345678');assert.equal(r.status,200);assert.equal((await r.json()).token,env.CLIENT_TOKEN);
  assert.equal((await pair('12345678')).status,403);
  const second=setup();second.env.PAIRING_CODE='87654321';second.env.PAIRING_EXPIRES=String(Date.now()+60000);
  for(let i=0;i<5;i++) await second.actor.fetch(new Request('https://worker/v1/pair',{method:'POST',body:'{"code":"wrong"}'}));
  assert.equal((await second.actor.fetch(new Request('https://worker/v1/pair',{method:'POST',body:'{"code":"87654321"}'}))).status,403);
});
test('重复 Cron 只生成一条，发送前已持久化，按设备 ACK',async()=>{
  const {storage,env,actor,kv}=setup(); await storage.put('contexts',[context]);
  const realFetch=globalThis.fetch; let calls=0;
  globalThis.fetch=async()=>{calls++;return Response.json({choices:[{message:{content:JSON.stringify({action:'send',topic:'电影',text:'上次说的那部电影，你后来看了吗？'})}}]});};
  // Use clock matching the schedule, including rechecks after generation.
  const realNow=Date.now; Date.now=()=>now;
  try {
    await actor.tick(now);await actor.tick(now);
    assert.equal(calls,1);assert.equal(kv.size,1);
    const read=()=>actor.fetch(new Request('https://worker/v1/messages?device=d1'));
    const {entries}=await (await read()).json();assert.equal(entries.length,1);
    await actor.fetch(new Request('https://worker/v1/messages/ack',{method:'POST',body:JSON.stringify({device:'d1',ids:[entries[0].id]})}));
    assert.equal((await (await read()).json()).entries.length,0);
    assert.equal((await (await actor.fetch(new Request('https://worker/v1/messages?device=d2'))).json()).entries.length,1);
  } finally {globalThis.fetch=realFetch;Date.now=realNow;}
});
test('生成途中用户返回前台，不保存或推送过期回复',async()=>{
  const {storage,actor,kv}=setup();await storage.put('contexts',[context]);
  const realFetch=globalThis.fetch, realNow=Date.now;Date.now=()=>now;
  globalThis.fetch=async()=>{await storage.put('contexts',[{...context,activeAt:now}]);return Response.json({choices:[{message:{content:'{"action":"send","text":"嗨","topic":"问候"}'}}]});};
  try{await actor.tick(now);assert.equal(kv.size,0);}finally{globalThis.fetch=realFetch;Date.now=realNow;}
});
test('KV 暂不可见时不消费，恢复后仍可读取',async()=>{
  const {storage,actor,kv}=setup();await storage.put('index',[{id:'m1',createdAt:now,acked:[]}]);
  const realNow=Date.now;Date.now=()=>now;
  try{const read=()=>actor.fetch(new Request('https://worker/v1/messages?device=d1'));assert.equal((await (await read()).json()).entries.length,0);kv.set('message:m1',JSON.stringify({id:'m1'}));assert.equal((await (await read()).json()).entries.length,1);}finally{Date.now=realNow;}
});
test('停止后，已在途的上下文上传不能重新激活后台',async()=>{
  const {actor,storage}=setup();
  await actor.fetch(new Request('https://worker/v1/start',{method:'POST'}));
  await actor.fetch(new Request('https://worker/v1/stop',{method:'POST'}));
  const r=await actor.fetch(new Request('https://worker/v1/context',{method:'PUT',body:JSON.stringify({contexts:[context]})}));
  assert.equal(r.status,409);assert.deepEqual(await storage.get('contexts'),[]);
});
test('Web Push 密文可由独立 Node crypto 接收端解密',async()=>{
  const receiver=createECDH('prime256v1');receiver.generateKeys();
  const auth=crypto.getRandomValues(new Uint8Array(16));
  const vapid=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
  const pub=Buffer.from(await crypto.subtle.exportKey('raw',vapid.publicKey)).toString('base64url');
  const key=await crypto.subtle.exportKey('jwk',vapid.privateKey);
  const realFetch=globalThis.fetch;
  globalThis.fetch=async(url,init)=>{
    const body=Buffer.from(init.body),salt=body.subarray(0,16),asPublic=body.subarray(21,86),encrypted=body.subarray(86);
    const shared=receiver.computeSecret(asPublic);
    const ikm=hkdfSync('sha256',shared,auth,Buffer.concat([Buffer.from('WebPush: info\0'),receiver.getPublicKey(),asPublic]),32);
    const cek=hkdfSync('sha256',ikm,salt,Buffer.from('Content-Encoding: aes128gcm\0'),16);
    const nonce=hkdfSync('sha256',ikm,salt,Buffer.from('Content-Encoding: nonce\0'),12);
    const decipher=createDecipheriv('aes-128-gcm',cek,nonce);decipher.setAuthTag(encrypted.subarray(-16));
    const plain=Buffer.concat([decipher.update(encrypted.subarray(0,-16)),decipher.final()]);
    assert.equal(plain.subarray(0,-1).toString(),'你好');assert.equal(plain.at(-1),2);
    const jwt=init.headers.Authorization.split('t=')[1].split(',')[0];const [h,p,s]=jwt.split('.');
    assert.equal(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},vapid.publicKey,Buffer.from(s,'base64url'),Buffer.from(`${h}.${p}`)),true);
    return new Response('',{status:201});
  };
  try{assert.equal(await sendWebPushRaw({endpoint:'https://fcm.googleapis.com/test',p256dh:receiver.getPublicKey().toString('base64url'),auth:Buffer.from(auth).toString('base64url')},'你好',{publicKey:pub,privateKey:key.d,subject:'mailto:test@example.com'},60),201);}finally{globalThis.fetch=realFetch;}
});
