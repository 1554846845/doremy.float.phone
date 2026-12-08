// Private, minimal ntfy-compatible receive channel: generic alerts only.
// Publishing is internal to the authenticated coordinator; no public publish API.
export class NtfyChannel {
  constructor(state, env) { this.state = state; this.env = env; this.streams = new Set(); }
  topic() { return this.env.NTFY_URL ? new URL(this.env.NTFY_URL).pathname.slice(1) : ''; }
  event(type, extra = {}) { return { id: crypto.randomUUID().replaceAll('-','').slice(0,12), time: Math.floor(Date.now()/1000), event: type, topic: this.topic(), ...extra }; }
  async history(since, poll) {
    const rows = (await this.state.storage.get('notifyCache') || []).filter(x=>x.time > Date.now()/1000-7*86400);
    if (!since) return poll ? rows : [];
    if (since === 'all') return rows;
    const index = rows.findIndex(x=>x.id === since);
    if (index >= 0) return rows.slice(index+1);
    let timestamp = Number(since);
    const duration = /^(\d+)([smhd])$/.exec(since);
    if (duration) timestamp = Date.now()/1000-Number(duration[1])*({s:1,m:60,h:3600,d:86400}[duration[2]]);
    return Number.isFinite(timestamp) ? rows.filter(x=>x.time >= timestamp) : rows;
  }
  async fetch(req) {
    const u = new URL(req.url), topic = this.topic();
    if (!topic || !['GET','HEAD'].includes(req.method) || !u.pathname.startsWith(`/${topic}`)) return new Response('Not found',{status:404});
    if (req.method === 'HEAD' || u.pathname === `/${topic}`) return Response.json({ok:true});
    if (![`/${topic}/ws`,`/${topic}/json`,`/${topic}/sse`].includes(u.pathname)) return new Response('Not found',{status:404});
    const poll = u.searchParams.get('poll') === '1';
    const rows = await this.history(u.searchParams.get('since'),poll);
    if (u.pathname.endsWith('/ws')) {
      if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('WebSocket required',{status:426});
      if (this.state.getWebSockets().length >= 8) return new Response('Connection limit',{status:429});
      const [client,server] = Object.values(new WebSocketPair());
      this.state.acceptWebSocket(server);
      server.send(JSON.stringify(this.event('open')));
      for (const row of rows) server.send(JSON.stringify(row));
      await this.state.storage.setAlarm(Date.now()+30000);
      return new Response(null,{status:101,webSocket:client});
    }
    const sse = u.pathname.endsWith('/sse');
    const format = v => sse ? `event: ${v.event}\ndata: ${JSON.stringify(v)}\n\n` : JSON.stringify(v)+'\n';
    const headers = {'Content-Type':sse?'text/event-stream':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store'};
    if (poll) return new Response(rows.map(format).join(''),{headers});
    if(this.streams.size >= 8) return new Response('Connection limit',{status:429});
    const stream = new TransformStream(), writer = stream.writable.getWriter();
    const send = v=>writer.write(new TextEncoder().encode(format(v)));
    this.streams.add(send);
    const timer = setInterval(()=>void send(this.event('keepalive')).catch(()=>{}),20000);
    writer.closed.catch(()=>{}).finally(()=>{clearInterval(timer);this.streams.delete(send);});
    this.state.waitUntil((async()=>{await send(this.event('open'));for(const row of rows)await send(row);})().catch(()=>{}));
    return new Response(stream.readable,{headers});
  }
  async publish(messageId, click) {
    const event = this.event('message',{id:messageId.replaceAll('-','').slice(0,12),title:'小手机',message:'小手机有新消息，打开查看。',click,priority:3});
    await this.state.storage.transaction(async tx=>{
      const rows=await tx.get('notifyCache')||[];
      await tx.put('notifyCache',[...rows.filter(x=>x.id!==event.id),event].slice(-60));
    });
    for(const ws of this.state.getWebSockets()) { try {ws.send(JSON.stringify(event));} catch {} }
    for(const send of this.streams) this.state.waitUntil(send(event).catch(()=>{this.streams.delete(send);}));
    return true;
  }
  async alarm() {
    const sockets=this.state.getWebSockets();
    for(const ws of sockets) {try{ws.send(JSON.stringify(this.event('keepalive')));}catch{}}
    if(sockets.length)await this.state.storage.setAlarm(Date.now()+30000);
  }
}
