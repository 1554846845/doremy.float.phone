import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from '../../node_modules/typescript/lib/typescript.js';

test('前端落库失败不 ACK，重试后仅保留同一条聊天消息',async()=>{
  const config={enabled:true,url:'https://worker.example',token:'test',device:'d1',characters:['c1']};
  const messages=[], session={id:'s1',contactId:'contact1',characterId:'c1'}, entry={id:'m1',characterId:'c1',sessionId:'s1',text:'还记得上次的电影吗？',createdAt:Date.now()};
  let failing=true,acked=false,acks=0;
  const mocks={
    './service-defaults':{serviceDefault:name=>'/'+name},
    './cloud-proactive-config':{loadCloudProactive:()=>config,saveCloudProactive:()=>{}},
    './llm-provider-adapter':{toLlmRequestMessages:x=>x,buildProviderRequest:()=>({url:'https://model.example/v1/chat/completions',headers:{},body:{},providerKind:'openai-compatible'})},
    './chat-engine':{buildChatPromptMessages:async()=>({llmMessages:[{role:'system',content:'角色提示词和记忆'}]})},
    './character-storage':{loadCharacters:()=>[{id:'c1',name:'角色'}]},
    './chat-storage':{loadChatMessages:()=>messages,loadChatSessions:()=>[session],loadChatContacts:()=>[],resolveSessionCharacterId:()=> 'c1',reindexSessionMessageOrdersByTime:()=>{},pushChatMessage:m=>{const old=messages.find(x=>x.id===m.id);if(old)return old;messages.push(m);return m;}},
    './chat-db':{chatDb:{messages:{put:async()=>{if(failing)throw new Error('quota');}},sessions:{put:async()=>{}}}},
  };
  const source=fs.readFileSync(new URL('../../lib/cloud-proactive-client.ts',import.meta.url),'utf8');
  const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exported={};
  const context=vm.createContext({exports:exported,require:n=>{assert.ok(n in mocks,n);return mocks[n];},location:{origin:"http://47.242.170.178"},URL,Response,AbortSignal,crypto,Date,CustomEvent,Event,Uint8Array,atob,setTimeout,clearTimeout,setInterval,navigator:{onLine:true},window:new EventTarget(),fetch:async(url,init)=>{
    if (url.endsWith('/v1/status')) return Response.json({url});
    if(url.includes('/messages?')) return Response.json({entries:acked?[]:[entry]});
    if(url.endsWith('/messages/ack')){acks++;acked=true;}
    return Response.json({ok:true});
  }});
  vm.runInContext(compiled,context);
  assert.equal((await (await exported.cloudProactiveFetch('status',{}, {...config,daemon:true,url:'/heartbeat/'})).json()).url,'http://47.242.170.178/heartbeat/v1/status');
  await assert.rejects(exported.cloudProactiveFetch('status',{}, {...config,daemon:true,url:'http://other.example'}));
  assert.equal(await exported.syncCloudProactive(),false);assert.equal(acks,0);
  failing=false;
  assert.equal(await exported.syncCloudProactive(),true);assert.equal(acks,1);assert.equal(messages.length,1);assert.equal(messages[0].id,'cloud-m1');
});
