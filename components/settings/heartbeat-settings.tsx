"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAccount } from "@/lib/account-context";
import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import { DEFAULT_CONFIG, DRIVES, DRIVE_LABELS, normalizeRole, type HeartbeatConfig, type HeartbeatState, type RoleConfig } from "@/lib/heartbeat/core";
import { loadHeartbeatConfig, loadHeartbeatLogs, loadHeartbeatRole, loadHeartbeatState, saveHeartbeatConfig, saveHeartbeatRole, type HeartbeatLog } from "@/lib/heartbeat/storage";

const reasons: Record<string, string> = {
  xhs_urgent: "小红书互动优先处理", xhs_urgent_replied: "已回复小红书新评论 / 艾特", xhs_urgent_failed: "小红书即时回复取消或失败",
  disabled: "总开关关闭", quiet_window: "静默窗，仅后台活动", cooldown: "主动发言冷却中", daily_limit: "今日发言已达上限",
  low_intensity: "驱力强度不足", yield_to_user: "礼让用户输入或现有回复", character_sleeping: "角色正在睡觉", turn_busy: "角色回合锁被占用",
  mutex_busy: "跨标签页互斥锁被占用", lock_unavailable: "浏览器不支持跨页锁，心跳已暂停", wake_rate_limit: "连续唤醒限频中",
  missing_private_session: "尚无可用私聊", duplicate_event: "重复事件已合并", planning: "后台决策中",
  cancelled_or_timeout: "已取消、礼让或请求超时", planning_or_action_failed: "决策或动作异常，已兜底",
  heartbeat_failed: "本轮异常，已安全停止", role_state_unavailable: "角色状态读取异常，已保留原数据",
  yield_or_quiet_before_send: "发送前礼让或进入静默窗",
};
const statusLabels = { pass: "pass / 拦截", sent: "已发言", silent: "静默", action: "后台活动", error: "异常兜底" };
const card = "rounded-2xl border p-4 space-y-3";
const inputClass = "rounded-lg border bg-transparent px-2 py-1 w-24 text-sm";

export function HeartbeatSettings() {
  const { account } = useAccount();
  const [characters, setCharacters] = useState<Character[]>([]);
  const [characterId, setCharacterId] = useState("");
  const [config, setConfig] = useState<HeartbeatConfig>(DEFAULT_CONFIG);
  const [role, setRole] = useState<RoleConfig>(normalizeRole());
  const [state, setState] = useState<HeartbeatState | null>(null);
  const [showAllLogs, setShowAllLogs] = useState(false);
  const [logs, setLogs] = useState<HeartbeatLog[]>([]);
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const generation = useRef(0);
  const logGroups: HeartbeatLog[][] = [];
  for (const log of logs) {
    const previous = logGroups[logGroups.length - 1];
    if (log.status === "pass" && previous?.[0].status === "pass") previous.push(log);
    else logGroups.push([log]);
  }
  const selected = characters.find(c => c.id === characterId);
  const personality = selected?.personality || selected?.persona || "";

  useEffect(() => {
    const refresh = () => {
      const all = loadCharacters(); setCharacters(all);
      setCharacterId(current => all.some(c => c.id === current) ? current : all[0]?.id || "");
    };
    refresh(); window.addEventListener("characters-updated", refresh);
    return () => window.removeEventListener("characters-updated", refresh);
  }, []);
  useEffect(() => {
    const epoch = ++generation.current;
    setReady(false); setState(null); setLogs([]); setError(""); setShowAllLogs(false);
    void (async () => {
      try {
        const global = await loadHeartbeatConfig(account.id);
        const nextRole = characterId ? await loadHeartbeatRole(account.id, characterId, personality) : normalizeRole();
        if (epoch !== generation.current) return;
        setConfig(global); setRole(nextRole); setReady(true);
      } catch { if (epoch === generation.current) setError("读取心跳配置失败。已停止心跳写入，请检查本地存储。"); }
    })();
    return () => { generation.current += 1; };
  }, [account.id, characterId, personality]);

  const refreshPanel = useCallback(async () => {
    if (!characterId) return;
    const epoch = generation.current;
    try {
      const [nextState, nextLogs] = await Promise.all([
        loadHeartbeatState(account.id, characterId, Date.now()), loadHeartbeatLogs(account.id, characterId),
      ]);
      if (epoch === generation.current) { setState(nextState); setLogs(nextLogs); }
    } catch {
      const nextLogs = await loadHeartbeatLogs(account.id, characterId);
      if (epoch === generation.current) { setLogs(nextLogs); setError("心跳状态暂不可读，本轮自动跳过。普通聊天可继续使用。"); }
    }
  }, [account.id, characterId]);
  useEffect(() => {
    void refreshPanel();
    const refresh = () => { void refreshPanel(); };
    window.addEventListener("heartbeat-updated", refresh);
    const timer = setInterval(refresh, 5000);
    return () => { clearInterval(timer); window.removeEventListener("heartbeat-updated", refresh); };
  }, [refreshPanel]);

  const saveGlobal = async (patch: Partial<HeartbeatConfig>) => {
    const epoch = generation.current;
    setSaving(true); setError("");
    try { await saveHeartbeatConfig(account.id, patch); const next = await loadHeartbeatConfig(account.id); if (epoch === generation.current) setConfig(next); }
    catch { if (epoch === generation.current) setError("配置保存失败，未启用新的设置。"); }
    finally { setSaving(false); }
  };
  const saveRole = async (patch: Partial<RoleConfig>) => {
    const epoch = generation.current;
    setSaving(true); setError("");
    try {
      await saveHeartbeatRole(account.id, characterId, patch, personality);
      const next = await loadHeartbeatRole(account.id, characterId, personality);
      if (epoch === generation.current) setRole(next);
    } catch { if (epoch === generation.current) setError("角色心跳设置保存失败。"); }
    finally { setSaving(false); }
  };
  const numberField = (label: string, value: number, min: number, max: number, save: (n: number) => void) => (
    <label className="flex items-center justify-between gap-3 text-sm"><span>{label}</span>
      <input className={inputClass} aria-label={label} type="number" min={min} max={max} defaultValue={value} key={`${label}:${value}`} onBlur={e => { const n = e.target.valueAsNumber; if (Number.isFinite(n) && n !== value) save(n); }} />
    </label>
  );
  return <div className="space-y-4 p-4 pb-10" style={{ color: "var(--c-text)" }}>
    <p className="text-sm opacity-70">心跳自主唤醒：角色有自己的驱力，也会礼让正在聊天的你。每次打开小手机自动开启总开关；角色参与开关仍由你选择，本次打开期间可手动暂停。设置按账号保存，驱力、记忆与记录按角色隔离。</p>
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    <fieldset disabled={!ready || saving} className="space-y-4 disabled:opacity-60">
      <section className={card}>
        <label className="flex justify-between"><span>启用心跳总开关</span><input aria-label="启用心跳总开关" type="checkbox" checked={config.enabled} onChange={e => void saveGlobal({ enabled: e.target.checked })} /></label>
        {numberField("tick 间隔（分钟）", config.tickMinutes, 1, 1440, n => void saveGlobal({ tickMinutes: n }))}
        {numberField("主动发言冷却（分钟）", config.cooldownMinutes, 1, 10080, n => void saveGlobal({ cooldownMinutes: n }))}
        {numberField("每角色每日主动发言上限", config.dailyLimit, 0, 20, n => void saveGlobal({ dailyLimit: n }))}
        {numberField("驱力强度阈值", config.threshold, 0, 100, n => void saveGlobal({ threshold: n }))}
        <label className="flex justify-between text-sm"><span>启用用户静默时段</span><input type="checkbox" checked={config.quietEnabled} onChange={e => void saveGlobal({ quietEnabled: e.target.checked })} /></label>
        <div className="flex items-center justify-between gap-2 text-sm"><span>静默时段（用户本地时间）</span>
          <input aria-label="静默开始" type="time" className={inputClass} value={config.quietStart} onChange={e => void saveGlobal({ quietStart: e.target.value })} />—
          <input aria-label="静默结束" type="time" className={inputClass} value={config.quietEnd} onChange={e => void saveGlobal({ quietEnd: e.target.value })} />
        </div>
        <p className="text-xs opacity-60">每日默认 3 次，可设 2～4 次；0 次禁止发言。开始与结束相同表示全天静默；同时遵守已有推送安静时段。</p>
      </section>
      <section className={card}>
        <label className="flex items-center justify-between gap-3">角色
          <select aria-label="心跳角色" className="rounded-lg border bg-transparent p-2 max-w-[65%]" value={characterId} onChange={e => setCharacterId(e.target.value)}>
            {characters.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        {!selected ? <p className="text-sm opacity-70">先创建角色并建立私聊，再启用心跳。</p> : <>
          <label className="flex justify-between text-sm">启用该角色心跳<input type="checkbox" checked={role.enabled} onChange={e => void saveRole({ enabled: e.target.checked })} /></label>
          <label className="flex justify-between text-sm">静默时允许做自己的事<input type="checkbox" checked={role.background} onChange={e => void saveRole({ background: e.target.checked })} /></label>
          <label className="flex justify-between text-sm">与该角色一起听（感知当前播放与段落）<input type="checkbox" checked={role.listenTogether} onChange={e => void saveRole({ listenTogether: e.target.checked })} /></label>
          <label className="flex justify-between text-sm">接收手机感知提醒<input type="checkbox" checked={role.perception} onChange={e => void saveRole({ perception: e.target.checked })} /></label>
          <label className="flex justify-between text-sm">启用角色睡眠窗<input type="checkbox" checked={role.sleepEnabled} onChange={e => void saveRole({ sleepEnabled: e.target.checked })} /></label>
          <div className="flex items-center justify-between gap-2 text-sm"><span>睡眠（角色时区）</span>
            <input aria-label="角色入睡时间" className={inputClass} type="time" value={role.sleepStart} onChange={e => void saveRole({ sleepStart: e.target.value })} />—
            <input aria-label="角色醒来时间" className={inputClass} type="time" value={role.sleepEnd} onChange={e => void saveRole({ sleepEnd: e.target.value })} />
          </div>
          {numberField("后台动作冷却（分钟）", role.actionCooldownMinutes, 5, 1440, n => void saveRole({ actionCooldownMinutes: n }))}
          {numberField("每日后台动作上限", role.dailyActionLimit, 0, 20, n => void saveRole({ dailyActionLimit: n }))}
          <details><summary className="text-sm cursor-pointer">8 项驱力：权重与进水口 / 泄水口</summary>
            <p className="text-xs opacity-60 my-2">初始权重参考角色性格。进水口为每小时增长，泄水口为聊天后的回落量；驱力含耦合并限制在 0～100。</p>
            <div className="overflow-x-auto"><table className="w-full text-xs"><thead><tr><th>驱力</th><th>当前</th><th>权重</th><th>进水 / 小时</th><th>泄水 / 次</th></tr></thead><tbody>
              {DRIVES.map(k => <tr key={k}><td>{DRIVE_LABELS[k]}</td><td>{state?.drives[k].toFixed(1) || "—"}</td>
                {(["weights", "inflow", "outflow"] as const).map(field => <td key={field}><input aria-label={`${DRIVE_LABELS[k]}${field === "weights" ? "权重" : field === "inflow" ? "进水口" : "泄水口"}`} className="w-14 rounded border bg-transparent p-1 my-1" type="number" min="0" max={field === "weights" ? 3 : field === "inflow" ? 20 : 50} step="0.1" key={`${field}:${k}:${role[field][k]}`} defaultValue={role[field][k]} onBlur={e => { const n = e.target.valueAsNumber; if (Number.isFinite(n) && n !== role[field][k]) void saveRole({ [field]: { ...role[field], [k]: n } }); }} /></td>)}
              </tr>)}
            </tbody></table></div>
          </details>
        </>}
      </section>
    </fieldset>
    <section className={card}>
      <div className="flex justify-between items-center"><h3 className="font-medium">后台心跳面板 · {selected?.name || "未选角色"}</h3><button className="text-xs underline" onClick={() => void refreshPanel()}>刷新</button></div>
      <p className="text-xs opacity-70">日期：{state?.day || "尚未运行"} · 发言 {state?.spoken || 0}/{config.dailyLimit} · 后台动作 {state?.actions || 0}/{role.dailyActionLimit}</p>
      {state?.memory && <details><summary className="text-xs cursor-pointer">该角色的心跳记忆</summary><p className="text-sm whitespace-pre-wrap mt-2">{state.memory}</p></details>}
      {!logs.length && <p className="text-sm opacity-60">暂无记录。启用后会记录每次 tick 或合并事件的发言、静默、拦截与异常。</p>}
      <div className="space-y-3">{(showAllLogs ? logGroups : logGroups.slice(0, 12)).map(group => { const log = group[0]; return <article key={log.id} className="border-t pt-2 text-xs">
        {group.length === 1 && <div className="flex justify-between gap-2 opacity-70"><time>{new Date(log.at).toLocaleString("zh-CN")}</time><span>{statusLabels[log.status]}</span></div>}
        {group.length > 1 ? <details><summary>连续礼让 / pass · {group.length} 次（{new Date(group[group.length - 1].at).toLocaleTimeString("zh-CN")} — {new Date(log.at).toLocaleTimeString("zh-CN")}）</summary>{group.map(row => <p key={row.id} className="mt-1">{new Date(row.at).toLocaleTimeString("zh-CN")} · {reasons[row.reason] || row.reason} {row.detail}</p>)}</details> : <><p className="mt-1">{reasons[log.reason] || log.reason}</p>{log.detail && <p className="whitespace-pre-wrap opacity-70 mt-1">{log.detail}</p>}</>}
      </article>; })}</div>
      {logGroups.length > 12 && <button className="text-xs underline" onClick={() => setShowAllLogs(v => !v)}>{showAllLogs ? "收起，只看最近 12 条" : `展开其余 ${logGroups.length - 12} 条`}</button>}
      <p className="text-xs opacity-60">流水日志保留 3 天，自动清理。</p>
    </section>
    <p className="text-xs opacity-60">在页面存活时运行，不补发休眠期间的旧事件。小红书互动限于小手机内的站内数据。缺失实时歌词时如实留空；副歌按重复歌词或明确段落识别，间奏按歌词时间间隔识别。浏览器不支持 Web Locks 时安全暂停。动作或发言提交前先预留额度，异常中断可能消耗一次额度，以避免重复执行。</p>
  </div>;
}
