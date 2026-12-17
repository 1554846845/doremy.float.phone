"use client";
import { useState, useEffect } from 'react';
import { serviceDefault } from '@/lib/service-defaults';
import { loadActiveAccountId } from '@/lib/account-client';
import { loadCharacters } from '@/lib/character-storage';
import { loadCloudProactive, saveCloudProactive } from '@/lib/cloud-proactive-config';
import { cloudDeviceId, cloudProactiveFetch, subscribeCloudProactive, syncCloudProactive } from '@/lib/cloud-proactive-client';
import { stopCharacterScheduledActivity } from '@/lib/push-bailout-client';

export function CloudProactiveSettings() {
  const [config,setConfig] = useState(loadCloudProactive);
  const [note,setNote] = useState('');
  const [busy,setBusy] = useState(false);
  const [status,setStatus] = useState('');
  const [pairingCode,setPairingCode] = useState('');
  const [pushInfo,setPushInfo] = useState<{ntfyLink:string;topic:string;server:string;mcpConfigured:boolean}|null>(null);
  useEffect(()=>{let cancelled=false;if(config.token && config.enabled)void cloudProactiveFetch('push-info',{},config).then(r=>r.json()).then(v=>{if(!cancelled)setPushInfo(v);}).catch(()=>{});return()=>{cancelled=true;};},[config]);
  const characters = loadCharacters();
  const connect = async () => {
    setBusy(true); setNote('正在连接…');
    try {
      if (!config.characters.length || config.characters.length > 5) throw new Error('请选择 1—5 个角色，并先在聊天中绑定 API');
      // Browser notification authorization is initiated by this explicit user action.
      if (config.daemon && !loadActiveAccountId()) throw Error('请先登录小手机账号');
      if (config.daemon) {
        const remote = await (await cloudProactiveFetch('heartbeat/state',{},config)).json();
        if (remote.account && remote.account !== loadActiveAccountId()) throw Error('云端心跳属于其他账号，请分开部署');
      }
      const result = await subscribeCloudProactive(config);
      const next = { ...config, account: config.daemon ? loadActiveAccountId() : undefined, device: config.device || cloudDeviceId(), enabled: true };
      await cloudProactiveFetch('start', {method: 'POST'}, next);
      saveCloudProactive(next); setConfig(next);
      const synced = await syncCloudProactive(); setNote(synced ? `${result}。聊天和记忆已同步，后台已启用。` : "连接成功，但聊天同步尚未完成。请检查角色的聊天与 API 绑定，再点立即同步并查看后台状态。");
    } catch (e) { setNote(e instanceof Error ? e.message : '连接失败'); }
    finally { setBusy(false); }
  };
  const stop = async () => {
    const next = { ...config, enabled: false };
    saveCloudProactive(next);
    setConfig(next);
    setPushInfo(null);
    setStatus('');
    const pending = '本机已停用，设置已解锁。正在通知旧后台…';
    setNote(pending);
    // A late response must not overwrite feedback from a new connection.
    try {
      await cloudProactiveFetch('stop', { method: 'POST' }, config);
      setNote(note => note === pending ? '后台已确认停止，设置已解锁。' : note);
    } catch {
      setNote(note => note === pending ? '本机已停用，设置已解锁。旧后台未确认停止，仍可能发送消息，请在旧服务器上暂停调度。' : note);
    }
  };
  const inputStyle = { width: '100%', padding: 10, borderRadius: 10, border: '1px solid var(--border)', background: 'var(--background)', color: 'inherit' };
  return <div style={{display:'grid',gap:16,padding:16}}>
    <label><input type="checkbox" disabled={config.enabled} checked={!!config.daemon} onChange={e=>{setPushInfo(null);setConfig({...config,daemon:e.target.checked,url:e.target.checked?serviceDefault('heartbeat'):'https://float-proactive.float-proactive-worker.workers.dev',token:'',device:''});}}/> 使用自部署云端心跳</label>
    {config.daemon ? <p>默认后台为 {serviceDefault("heartbeat")}，请在高级连接设置填 CLIENT_TOKEN。HTTP 下请配置 Bark 接收锁屏提醒，或改用 HTTPS 网页推送。请同时在心跳自主唤醒中启用相同角色。离开前台后按心跳间隔、意愿、冷却和免打扰设置判断。</p> : <p>关闭网页后，角色也能联系你。北京时间 09:00、13:00、20:00 附近会考虑是否联系；不合适时保持安静。23:00—08:00 免打扰，你没回复时也会隔一阵再来，间隔会逐渐拉长。</p>}
    {!config.daemon && !config.token && <div style={{display:'grid',gap:10}}>
      <label>一次性连接码<input style={inputStyle} inputMode="numeric" autoComplete="off" value={pairingCode} placeholder="输入我为你生成的八位连接码" onChange={e=>setPairingCode(e.target.value)}/></label>
      <button disabled={busy} onClick={()=>{setBusy(true);void fetch(`${new URL(config.url).origin}/v1/pair`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:pairingCode})}).then(async r=>{const v=await r.json() as {token?:string;error?:string};if(!r.ok||!v.token)throw new Error(v.error||'连接失败');const next={...config,token:v.token};saveCloudProactive(next);setConfig(next);setPairingCode('');setNote('后台已连接，请选择角色并开启');}).catch(e=>setNote(e.message)).finally(()=>setBusy(false));}}>连接后台</button>
    </div>}
    {config.enabled && <p>后台已连接 ✓</p>}
    <details><summary>高级连接设置</summary>
      <label>后台地址<input style={inputStyle} value={config.url} disabled={config.enabled} onChange={e=>setConfig({...config,url:e.target.value})}/></label>
      <label>连接凭证<input style={inputStyle} type="password" autoComplete="off" value={config.token} disabled={config.enabled} onChange={e=>setConfig({...config,token:e.target.value})}/></label>
    </details>
    {pushInfo?.ntfyLink && <div style={{display:'grid',gap:10}}>
      <p>APK 通知：先安装 ntfy，再点下面的按钮订阅“小手机消息”。通知只显示有新消息，聊天正文请回小手机查看。</p>
      <a href="https://github.com/binwiederhier/ntfy-android/releases/latest" target="_blank" rel="noreferrer">下载官方 ntfy 安卓版</a>
      <a href={pushInfo.ntfyLink}>打开 ntfy 并订阅小手机提醒</a>
      <details><summary>没有自动打开？手动订阅</summary><p>在 ntfy 中点“＋”，服务器用 {pushInfo.server}，主题粘贴下面复制的内容。</p><button onClick={()=>void navigator.clipboard.writeText(pushInfo.topic).then(()=>setNote('订阅主题已复制，请粘贴到 ntfy'))}>复制订阅主题</button></details>
      <button onClick={()=>void cloudProactiveFetch('push-test',{method:'POST'},config).then(()=>setNote('测试提醒已投递，请查看手机通知')).catch(e=>setNote(e.message))}>发送测试提醒</button>
    </div>}
    <p>后台沿用各角色已绑定的聊天模型。启用时会将这套模型的连接配置及密钥发送到你自己的后台（HTTP 为明文），仅用于生成主动消息。</p>
    <p>选择角色（先和角色聊过天，最多五个）：</p>
    {characters.map(c=><label key={c.id}><input type="checkbox" disabled={config.enabled} checked={config.characters.includes(c.id)} onChange={e=>setConfig({...config,characters:e.target.checked?[...config.characters,c.id]:config.characters.filter(id=>id!==c.id)})}/> {c.name}</label>)}
    <label><input type="checkbox" disabled={config.enabled} checked={config.browse} onChange={e=>setConfig({...config,browse:e.target.checked})}/> 允许角色偶尔读取小红书寻找话题</label>
    <label>兴趣与联系偏好<textarea style={inputStyle} disabled={config.enabled} value={config.interests} placeholder="例如：爱看猫和做饭，愿意接着上次的话题聊，不喜欢被催回复" onChange={e=>setConfig({...config,interests:e.target.value})}/></label>
    <p>小红书需要电脑上的 MCP 保持运行，并在后台配置外网地址。电脑离线时，角色照常根据聊天找话题，不会假装刷过。聊天和记忆仅在设备联网同步后更新，快照超过七天后暂停联系。</p>
    <button disabled={busy||config.enabled||!config.token} onClick={()=>void connect()}>连接并启用</button>
    <button disabled={busy||!config.enabled} onClick={()=>void stop()}>停止主动联系并解锁设置</button>
    <p>此通道不需要 Supabase。原 Supabase 若有旧的推送预约，请在恢复额度前暂停旧推送定时任务；恢复后可用下面的按钮清理旧预约。</p>
    <button disabled={busy} onClick={()=>{setBusy(true);void Promise.all(config.characters.map(id=>stopCharacterScheduledActivity(id))).then(results=>setNote(results.every(r=>r.ok)?'旧预约已清理':'旧云端暂不可用。Cloudflare 仍可独立运行；请先暂停 Supabase 旧推送定时任务，恢复后再清理。')).catch(()=>setNote('旧云端暂不可用，Cloudflare 不受影响')).finally(()=>setBusy(false));}}>尝试清理旧云端预约（可选）</button>
    <button disabled={busy||!config.enabled} onClick={()=>void syncCloudProactive().then(()=>setNote('已尝试同步，请查看后台状态'))}>立即同步聊天和记忆</button>
    <button disabled={busy} onClick={()=>void cloudProactiveFetch('status',{},config).then(r=>r.json()).then(v=>setStatus(JSON.stringify(v,null,2))).catch(e=>setNote(e.message))}>查看后台状态和小红书草稿</button>
    <p role="status">{note}</p><pre style={{whiteSpace:'pre-wrap',wordBreak:'break-word'}}>{status}</pre>
  </div>;
}
