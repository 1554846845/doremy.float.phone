import { createServer } from "node:http";
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { startPolling } from "./poll.mjs";
import worker, { Coordinator } from "../../workers/proactive/worker.mjs";
import { CloudHeartbeat } from "./policy.mjs";

process.umask(0o077);
process.env.TZ ||= "Asia/Shanghai";
const { CLIENT_TOKEN, ALLOWED_ORIGINS, SITE_URL, PORT = 3000, HOST = "127.0.0.1", DATA_FILE = "./heartbeat.json" } = process.env;
if (!ALLOWED_ORIGINS || !SITE_URL || !CLIENT_TOKEN || CLIENT_TOKEN.length < 32) throw Error("Set CLIENT_TOKEN (32+), ALLOWED_ORIGINS and SITE_URL");
const db = new Map(existsSync(DATA_FILE) ? JSON.parse(readFileSync(DATA_FILE,"utf8")) : []);
function save() {
  writeFileSync(DATA_FILE + ".tmp", JSON.stringify([...db]), { mode: 0o600 });
  renameSync(DATA_FILE + ".tmp", DATA_FILE);
}
let queue = Promise.resolve();
const store = {
  get: k => structuredClone(db.get(k)),
  put(k,v) { db.set(k,structuredClone(v)); save(); },
  delete(k) { db.delete(k); save(); },
  list: ({prefix}) => new Map([...db].filter(([k])=>k.startsWith(prefix))),
  transaction(fn) {
    const result = queue.then(async () => {
      const changes = new Map();
      const value = await fn({get:k=>changes.has(k)?changes.get(k):store.get(k),put:(k,v)=>changes.set(k,v)});
      for (const [k,v] of changes) db.set(k,structuredClone(v));
      if (changes.size) save();
      return value;
    });
    queue = result.catch(()=>{});
    return result;
  },
};
const env = { ...process.env, NTFY_URL:"", PAIRING_CODE:"", heartbeat:new CloudHeartbeat(store),
  MESSAGES: { get:k=>store.get(k), put:(k,v)=>store.put(k,JSON.parse(v)) },
  COORDINATOR: { idFromName:()=>1, get:()=>owner },
};
const owner = new Coordinator({storage:store,getWebSockets:()=>[]},env);
export const server = createServer(async (req,res)=>{
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 500000) { res.writeHead(413).end(); return; }
      chunks.push(chunk);
    }
    const request = new Request("http://localhost" + req.url, {
      method:req.method, headers:req.headers, body:size ? Buffer.concat(chunks) : undefined,
    });
    const response = await worker.fetch(request,env);
    res.writeHead(response.status,Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch { res.writeHead(400).end(); }
}).listen(Number(PORT),HOST,()=>console.log("Heartbeat listening", HOST, PORT));

const stopPolling = startPolling(store, env, owner);
server.on("close",stopPolling);
const interval = setInterval(async ()=>{
  try {
    if (!store.get("enabled")) return;
    void env.heartbeat.flush(owner);
    const r = await owner.fetch(new Request("https://internal/tick",{method:"POST"}));
    if (!r.ok) console.error("Heartbeat tick failed", r.status);
    for (const [k,v] of store.list({prefix:"message:"})) if (v.createdAt < Date.now()-30*86400000) store.delete(k);
  } catch { console.error("Heartbeat storage unavailable"); }
},15000);
server.on("close",()=>clearInterval(interval));
