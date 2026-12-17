import { contextFor, unpack } from "./xhs.mjs";
import { callReadTool } from "../../workers/proactive/mcp.mjs";

export function startPolling(store, env, owner, read = callReadTool, publish = callReadTool) {
  const id = env.XHS_CHARACTER_ID;
  if (!id || !env.XHS_URL) return () => {};
  const target = () => store.get("enabled") && store.get("contexts")?.find(c =>
    c.characterId === id && c.enabled && c.browse && c.heartbeat.config.enabled &&
    c.heartbeat.role.enabled && Date.now() - c.updatedAt < 7 * 86400000);
  const status = patch => store.put("xhsStatus", {...store.get("xhsStatus"), ...patch});
  let polling = false, processing = false;
  async function drain() {
    if (processing || !target()) return;
    processing = true;
    try {
      while (target()) {
        const event = store.get("xhsQueue")?.find(e=>e.characterId === id && !(e.retryAt > Date.now()) && e.row);
        if (!event) break;
        const req = new Request("https://internal/v1/heartbeat/trigger", {method:"POST", body:JSON.stringify(event)});
        req.external = true;
        const ref = {feed_id:event.noteId,xsec_token:event.row.feed_xsec_token};
        req.readContext = (c,previous) => contextFor(env,c,ref,event.row,read,previous);
        req.publishReply = async (comment_id, content) => {
          if (!comment_id) {
            const raw = JSON.parse(await publish({MCP_URL:env.XHS_URL,MCP_TOKEN:env.XHS_TOKEN,MCP_READ_TOOLS:"post_comment_to_feed"},
              "post_comment_to_feed",{...ref,content}));
            if (raw.isError || raw.content?.[0]?.text !== "评论发表成功 - Feed ID: "+event.noteId) throw Error("Receipt mismatch");
            return;
          }
          const raw = JSON.parse(await publish({MCP_URL:env.XHS_URL,MCP_TOKEN:env.XHS_TOKEN,
            MCP_READ_TOOLS:"reply_notification"}, "reply_notification", {comment_id,content}));
          const receipt = unpack(raw);
          if (raw.isError || (receipt.feed_id && receipt.feed_id !== event.noteId) || receipt.comment_id !== comment_id || receipt.content !== content) throw Error("Receipt mismatch");
        };
        try {
          const r = await env.heartbeat.api("/v1/heartbeat/trigger",req,owner);
          if (!r.ok) throw Error("busy");
          const result = await r.json();
          status({lastWake:new Date().toISOString(), decision:result.delivery || (result.duplicate ? "duplicate" : "silent")});
          store.put("xhsQueue", (store.get("xhsQueue") || []).filter(x => x.id !== event.id));
        } catch {
          if (!target()) break;
          status({decision:"retry"});
          const q = store.get("xhsQueue") || [];
          const index = q.findIndex(x=>x.id === event.id);
          if (index >= 0) {
            event.row = q[index].row;
            q.splice(index,1);
            event.attempts = (event.attempts || 0) + 1;
            event.retryAt = Date.now() + Math.min(300000,15000 * event.attempts);
            q.push(event);
            store.put("xhsQueue", q);
          }
          continue;
        }
      }
    } finally { processing = false; }
  }
  async function poll() {
    if (polling || !target()) return;
    polling = true;
    const start = Date.now();
    try {
      const raw = await read({MCP_URL:env.XHS_URL,MCP_TOKEN:env.XHS_TOKEN,MCP_READ_TOOLS:"list_notifications",rawNotifications:true},
        "list_notifications",{tab:"mentions",limit:100});
      const data = unpack(raw);
      if (data.tab !== "mentions" || !Array.isArray(data.items)) throw Error("format");
      if (!target()) return;
      const key = "xhsSeen:" + id;
      const previous = store.get(key);
      const seen = new Set(previous || []);
      const fresh = [];
      const q = store.get("xhsQueue") || [];
      for (const row of [...data.items].reverse()) {
        const uid = row.id || row.comment_id;
        row.feed_xsec_token ||= row.xsec_token;
        if (!uid || !row.feed_id || !row.feed_xsec_token || !row.from?.user_id ||
            row.from.user_id === env.XHS_SELF_ID || (!row.comment_id && !/mention|@|提及|艾特/i.test(row.type+" "+row.title))) continue;
        const queued = q.find(e=>e.characterId===id && (e.id==="mcp:"+uid || (row.comment_id && e.commentId===row.comment_id)));
        if (queued) {
          if (queued.noteId === row.feed_id && (!queued.row || queued.row.from.user_id === row.from.user_id))
            queued.row = row;
          continue;
        }
        if (seen.has(uid)) continue;
        seen.add(uid);
        if (!previous) continue;
        fresh.push({id:"mcp:"+uid,characterId:id,kind:"xhs",row,noteId:row.feed_id,commentId:row.comment_id,
          reason:JSON.stringify([row.type,row.title,row.from?.nickname,row.comment_text,row.feed_title]).slice(0,500)});
      }
      if (fresh.length || q.length) {
        store.put("xhsQueue", [...q,...fresh.filter(e=>!q.some(x=>x.id===e.id))]);
      }
      store.put(key,[...seen].slice(-1000));
      status({role:target().name,lastSuccess:new Date().toISOString(),elapsedMs:Date.now()-start,items:data.items.length,added:fresh.length,error:null});
      await drain();
    } catch (e) {
      status({lastFailure:new Date().toISOString(),error:/^MCP /.test(e.message) ? e.message : e.name});
    } finally { polling = false; }
  }
  const timer = setInterval(poll,30000);
  const retry = setInterval(drain,15000);
  void poll();
  return () => {clearInterval(timer);clearInterval(retry);};
}
