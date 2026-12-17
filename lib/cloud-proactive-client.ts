import { serviceDefault } from "./service-defaults";
import { buildProviderRequest, toLlmRequestMessages } from "./llm-provider-adapter";
import { loadCloudProactive, saveCloudProactive, type CloudProactiveConfig } from './cloud-proactive-config';
import { buildChatPromptMessages } from './chat-engine';
import { loadChatMessages, loadChatSessions, resolveSessionCharacterId, pushChatMessage, CHAT_MESSAGE_PUSHED_EVENT, CHAT_MESSAGES_DELETED_EVENT, reindexSessionMessageOrdersByTime } from './chat-storage';
import { chatDb } from './chat-db';
import { loadCharacters } from './character-storage';

export async function cloudProactiveFetch(path: string, init: RequestInit = {}, config = loadCloudProactive()) {
  const base = config.url.trim().replace(/\/+$/, '');
  const local = config.daemon && base === '/heartbeat';
  const url = new URL(base, local ? location.origin : undefined);
  const shellDefault = config.daemon && base === serviceDefault('heartbeat');
  if ((!local && !shellDefault && url.protocol !== 'https:') || url.username || url.password || url.search || url.hash) throw new Error('请填写 /heartbeat 或 HTTPS 后台地址');
  const timeout = AbortSignal.timeout(path === 'heartbeat/xhs' ? 300000 : path === 'heartbeat/trigger' ? 65000 : 30000);
  const r = await fetch(`${url.href.replace(/\/+$/, '')}/v1/${path}`, { ...init, redirect: 'error', cache: 'no-store', signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout, headers: { 'Content-Type': 'application/json', ...init.headers, Authorization: `Bearer ${config.token}` } });
  if (!r.ok) throw new Error(`后台连接失败（${r.status}）`);
  return r;
}

// randomUUID is unavailable on HTTP origins. This ID is only an outbox cursor.
export function cloudDeviceId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('');
}
let busy = false;
export async function syncCloudProactive() {
  const config = loadCloudProactive();
  if (!config.enabled || busy || !navigator.onLine) return false;
  busy = true;
  let canClear = !config.daemon;
  try {
    if (!config.device) { config.device = cloudDeviceId(); saveCloudProactive(config); }
    const daemon = config.daemon ? await import('./heartbeat/cloud') : null;
    if (daemon && !daemon.current(config.account)) return false;
    if (daemon) {
      if (!document.hidden && navigator.locks) await cloudProactiveFetch('presence', { method:'POST' }, config);
      const remote = await (await cloudProactiveFetch('heartbeat/state', {}, config)).json();
      await daemon.restore(config, remote);
      if (!daemon.current(config.account)) return false;
      canClear = true;
    }
    const characters = loadCharacters(), sessions = loadChatSessions();
    // Import before uploading the next snapshot, so it contains earlier cloud turns too.
    for (let page = 0; page < 10; page++) {
      const { entries } = await (await cloudProactiveFetch(`messages?device=${encodeURIComponent(config.device)}`, {}, config)).json() as { entries: Array<{ id: string; characterId: string; sessionId: string; text: string; createdAt: number }> };
      if (daemon && !daemon.current(config.account)) return false;
      if (!entries.length) break;
      const ids: string[] = [];
      for (const entry of entries) {
        const session = sessions.find(s => s.id === entry.sessionId);
        // Never silently recreate deleted conversations, or import to a different role.
        if (!session || session.isBlacklisted || resolveSessionCharacterId(session) !== entry.characterId) { ids.push(entry.id); continue; }
        const message = pushChatMessage({ id: `cloud-${entry.id}`, sessionId: session.id, role: 'assistant', content: entry.text, status: 'sent', createdAt: new Date(entry.createdAt).toISOString(), channel: 'chat' });
        // Existing pushChatMessage writes asynchronously; ACK must await real persistence.
        reindexSessionMessageOrdersByTime(session.id);
        await chatDb.messages.put(loadChatMessages(session.id).find(m => m.id === message.id) || message);
        const currentSession = loadChatSessions().find(s => s.id === session.id);
        if (currentSession) await chatDb.sessions.put(currentSession);
        ids.push(entry.id);
      }
      if (!ids.length) break;
      await cloudProactiveFetch('messages/ack', { method: 'POST', body: JSON.stringify({ device: config.device, ids }) }, config);
      if (entries.length < 20) break;
    }
    const contexts = [];
    for (const characterId of config.characters.slice(0,5)) {
      const character = characters.find(c => c.id === characterId);
      const session = sessions.find(s => !s.isGroup && resolveSessionCharacterId(s) === characterId);
      if (daemon && (!character || !session || session.isBlacklisted)) continue;
      if (!character || !session || session.isBlacklisted) throw new Error(`角色 ${character?.name || characterId} 没有可同步的聊天，或已被拉黑`);
      const history = loadChatMessages(session.id);
      const prompt = await buildChatPromptMessages(session, history, daemon
        ? { appId: "heartbeat", appTags: ["chat", "heartbeat"], toolsAllowed: false, sideEffectsAllowed: false }
        : undefined);
      const messages = prompt.llmMessages.filter(m => m.role !== 'tool').map(m => ({ role: m.role, content: typeof m.content === 'string' ? m.content : m.content.filter(p => p.type === 'text').map(p => p.text).join('\n') }));
      const backendRequest = buildProviderRequest(prompt.config, prompt.preset, toLlmRequestMessages([]));
      const heartbeat = await daemon?.snapshot(config.account!, character, history, !!session.isMuted);
      contexts.push({ heartbeat, request: { url: backendRequest.url, headers: backendRequest.headers, body: backendRequest.body, providerKind: backendRequest.providerKind }, characterId, sessionId: session.id, name: character.name, messages: [{ role: 'system', content: messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n') }, ...messages.filter(m => m.role !== 'system').slice(-120)], lastUserAt: Date.parse([...history].reverse().find(m => m.role === 'user')?.createdAt || '') || Date.now(), enabled: true, browse: config.browse, interests: config.interests });
    }
    if (!daemon && !contexts.length) throw new Error('所选角色没有可同步的聊天，请先和角色聊过天并绑定 API');
    // Avoid overwriting a configuration change/stop that happened during generation.
    if (JSON.stringify(loadCloudProactive()) !== JSON.stringify(config)) return;
    if (daemon && !daemon.current(config.account)) return false;
    await cloudProactiveFetch('context', { method: 'PUT', body: JSON.stringify({ contexts }) }, config);
    window.dispatchEvent(new CustomEvent('cloud-proactive-status', { detail: '聊天和记忆已同步' }));
    return true;
  } catch (error) {
    // Old context must not keep being used after a failed update or a removed role.
    if (canClear && JSON.stringify(loadCloudProactive()) === JSON.stringify(config)) await cloudProactiveFetch('context', { method: 'PUT', body: JSON.stringify({ contexts: [] }) }, config).catch(() => {});
    window.dispatchEvent(new CustomEvent('cloud-proactive-status', { detail: error instanceof Error ? error.message : '同步失败' }));
    return false;
  } finally { busy = false; }
}

export async function subscribeCloudProactive(config: CloudProactiveConfig) {
  const status = await (await cloudProactiveFetch('status', {}, config)).json() as { publicKey: string; fallback: boolean };
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    if (status.fallback) return '此设备使用已配置的 ntfy / Bark 提醒';
    if (config.daemon) return '消息将在回到网页后同步，锁屏通知需 HTTPS Web Push 或服务器 Bark';
    throw new Error('此设备不支持网页推送，请先为 Worker 配置 ntfy 或 Bark');
  }
  if (!status.publicKey) { if (status.fallback) return '使用备用推送通道'; throw new Error('Worker 尚未配置 VAPID 公钥'); }
  if (await Notification.requestPermission() !== 'granted') { if (status.fallback) return '使用备用推送通道'; throw new Error('请允许通知，或配置备用推送'); }
  const registration = await navigator.serviceWorker.register('/cloud-proactive-sw.js', { scope: '/cloud-proactive/' });
  if (!registration.active) await new Promise<void>((resolve,reject) => {
    const worker = registration.installing || registration.waiting;
    if (!worker) { reject(new Error('通知服务尚未就绪，请重试')); return; }
    const timeout = window.setTimeout(() => reject(new Error('通知服务安装超时')),15000);
    worker.addEventListener('statechange', () => { if (worker.state === 'activated') { clearTimeout(timeout); resolve(); } });
  });
  const bytes = Uint8Array.from(atob(status.publicKey.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(status.publicKey.length/4)*4,'=')), c => c.charCodeAt(0));
  let existing = await registration.pushManager.getSubscription();
  if (existing?.options.applicationServerKey && new Uint8Array(existing.options.applicationServerKey).join() !== bytes.join()) {
    await existing.unsubscribe();
    existing = null;
  }
  const subscription = existing || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
  await cloudProactiveFetch('subscriptions', { method: 'POST', body: JSON.stringify({ subscription: subscription.toJSON() }) }, config);
  return '通知已连接';
}

let installed = false;
export function installCloudProactive() {
  if (installed) return; installed = true;
  let timer: ReturnType<typeof setTimeout>;
  const sync = () => { clearTimeout(timer); timer = setTimeout(() => void syncCloudProactive(),3000); };
  sync();
  window.addEventListener('online',sync);
  const daemonSync = () => { if (loadCloudProactive().daemon) sync(); };
  window.addEventListener('heartbeat-config-changed', daemonSync);
  window.addEventListener('heartbeat-wake-event', event => {
    const c = loadCloudProactive();
    const e = (event as CustomEvent).detail;
    if (!c.daemon || !c.enabled || !e || (!document.hidden && e.kind !== 'xhs')) return;
    void import('./heartbeat/cloud').then(m => {
      if (!m.current(c.account)) return;
      for (const id of c.characters) {
        if (e.characterId !== id && (e.characterId || !e.shared)) continue;
        void cloudProactiveFetch('heartbeat/trigger', {method:'POST',body:JSON.stringify({id:e.id,kind:e.kind,reason:e.reason,characterId:id,noteId:e.noteId,commentId:e.commentId,defer:true}),keepalive:true}, c)
          .then(() => { if (e.kind === 'xhs') sync(); }).catch(async () => {
            if (e.kind !== 'xhs' || !m.current(c.account)) return;
            const {replyToUrgentXhs} = await import('./heartbeat/xhs-urgent');
            await replyToUrgentXhs(c.account!, e, () => m.current(c.account), new Set());
          });
      }
    });
  });
  window.addEventListener('active-account-changed', daemonSync);
  // A short foreground lease lets the server take over even if no hide event fires.
  function presence() {
    const c = loadCloudProactive();
    if (c.enabled && c.daemon && !document.hidden && navigator.locks) void cloudProactiveFetch('presence', {method:'POST'}, c).catch(()=>{});
  }
  setInterval(presence, 20000);
  // Retry pending on-site replies after a busy user turn without renewing the foreground lease.
  setInterval(async () => {
    const c = loadCloudProactive();
    if (!c.enabled || !c.daemon || document.hidden || busy) return;
    try {
      const m = await import('./heartbeat/cloud');
      if (!m.current(c.account)) return;
      const data = await (await cloudProactiveFetch('heartbeat/state', {}, c)).json();
      if (data.urgent?.length || data.deliveries?.length) await m.restore(c, {...data, states: []});
    } catch { /* retry on next interval */ }
  }, 30000);
  document.addEventListener('visibilitychange', () => { presence(); daemonSync(); });
  window.addEventListener('cloud-proactive-config',sync);
  window.addEventListener(CHAT_MESSAGE_PUSHED_EVENT,sync);
  window.addEventListener(CHAT_MESSAGES_DELETED_EVENT,sync);
  window.addEventListener('characters-updated',sync);
  document.addEventListener('visibilitychange',() => { if (!document.hidden) sync(); });
  navigator.serviceWorker?.addEventListener('message',event => { if (event.data?.type === 'cloud_proactive_ready') sync(); });
  setInterval(() => {
    if (!document.hidden && loadCloudProactive().enabled) {
      if (!loadCloudProactive().daemon) void cloudProactiveFetch('presence', { method: 'POST' }).catch(() => {});
      sync();
    }
  },5*60000);
  // KV may not expose the new body immediately after a notification.
  for (const delay of [15000,40000,75000]) setTimeout(sync,delay);
}
