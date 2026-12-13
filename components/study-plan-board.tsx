"use client";
import { useEffect, useState } from "react";
import { studyDay, studySnapshot, manageStudyTask, syncStudyPlan, STUDY_CHANGED, type StudyRow } from "@/lib/study-plan";
import "@/styles/study-plan.css";

const categories = ["算法刷题", "英语备考", "软考复习", "专业课作业"];
export function StudyPlanBoard({ onClose, onShare }: { onClose: () => void; onShare: (text: string) => void }) {
  const [snapshot, setSnapshot] = useState(() => studySnapshot());
  const [status, setStatus] = useState("");
  const [working, setWorking] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [editing, setEditing] = useState<StudyRow | null>(null);
  const [kind, setKind] = useState<"task" | "exam" | null>(null);
  const [filter, setFilter] = useState("today");
  const refresh = () => setSnapshot(studySnapshot());
  const sync = async () => {
    setSyncing(true);
    try { setStatus(await syncStudyPlan()); refresh(); }
    catch { setStatus("本机计划已保留，云端暂未同步；联网后可重试"); }
    finally { setSyncing(false); }
  };
  useEffect(() => {
    const update = () => { try { refresh(); } catch { setStatus("读取计划失败，请检查本机存储"); } };
    window.addEventListener(STUDY_CHANGED, update);
    const onSync = (e: Event) => setStatus((e as CustomEvent<string>).detail);
    window.addEventListener("study-sync-status", onSync);
    window.addEventListener("online", sync);
    const visibility = () => { if (!document.hidden) { update(); void sync(); } };
    document.addEventListener("visibilitychange", visibility);
    void sync();
    const timer = setInterval(() => { update(); if (!document.hidden) void sync(); }, 60000);
    return () => { window.removeEventListener(STUDY_CHANGED, update); window.removeEventListener("study-sync-status", onSync); window.removeEventListener("online", sync); document.removeEventListener("visibilitychange", visibility); clearInterval(timer); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (args: Record<string, unknown>) => {
    setWorking(true);
    try { await manageStudyTask(args); refresh(); return true; }
    catch (e) { setStatus(e instanceof Error ? e.message : "保存失败，请重试"); return false; }
    finally { setWorking(false); }
  };
  const today = snapshot.day;
  const monday = new Date(`${today}T12:00:00`); monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
  const week = Array.from({ length: 7 }, (_, i) => { const d = new Date(monday); d.setDate(d.getDate() + i); const day = studyDay(d); return { day, done: snapshot.tasks.some(t => t.completed.includes(day)) }; });
  const total = snapshot.tasks.reduce((n, t) => n + (t.cadence === "daily" ? Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${t.date}T00:00:00Z`)) / 86400000) + 1) : Number(t.date <= today)), 0);
  const completed = snapshot.tasks.reduce((n, t) => n + t.completed.filter(d => d >= t.date && d <= today).length, 0);
  const share = () => onShare(`【今天的学习计划 · ${today}】\n${snapshot.exams.map(e => `${e.title}：${e.date}，剩余 ${e.remainingDays} 天`).join("\n")}\n${snapshot.today.map(t => `${t.completed.includes(today) ? "☑" : "☐"} ${t.title} · ${t.category} · ${t.target}${t.unit}${t.note ? `（${t.note}）` : ""}`).join("\n") || "今天先留一点空白，慢慢来。"}\n今日完成 ${snapshot.done}/${snapshot.today.length}（${snapshot.rate}%）。请温和陪伴我，也可以查询并跟进我的真实学习计划。`);
  return <section className="study-board" role="dialog" aria-modal="true" aria-label="学习计划与打卡督促板">
    <header><div><small>STUDY · LITTLE STARS</small><h2>一点点，也在向前</h2></div><button onClick={onClose} aria-label="关闭学习计划">✕</button></header>
    <div className="study-scroll">
      <div className="study-section-title"><h3>目标倒计时</h3><button onClick={() => { setEditing(null); setKind("exam"); }}>＋ 添加目标</button></div>
      <div className="study-exams">{snapshot.exams.map(e => <article key={e.id}><button className="study-pin" aria-label={`${e.pinned ? "取消置顶" : "置顶"}${e.title}`} onClick={() => void act({ action: "update", id: e.id, pinned: !e.pinned })}>{e.pinned ? "★" : "☆"}</button><strong>{e.remainingDays}<small> 天</small></strong><p>{e.title}</p><small>{e.date}</small><button onClick={() => { setEditing(e); setKind("exam"); }}>编辑</button></article>)}{!snapshot.exams.length && <p className="study-hint">选一个期待的目标，再留足呼吸的空间。</p>}</div>
      <div className="study-card"><div className="study-section-title"><h3>本周星迹</h3><span>今日 {snapshot.rate}%</span></div><div className="study-week">{week.map((d, i) => <div key={d.day} aria-label={`${d.day}${d.done ? "已打卡" : "未打卡"}`} aria-current={d.day === today ? "date" : undefined}><span>{"一二三四五六日"[i]}</span><b className={d.done ? "lit" : ""}>✦</b><small>{Number(d.day.slice(-2))}</small></div>)}</div><p className="study-hint">累计完成率 {total ? Math.min(100, Math.round(completed / total * 100)) : 0}% · {completed}/{total} 个小目标。休息也值得被允许。</p></div>
      <div className="study-section-title"><h3>学习小任务</h3><button onClick={() => { setEditing(null); setKind("task"); }}>＋ 新任务</button></div>
      <nav><button aria-pressed={filter === "today"} onClick={() => setFilter("today")}>今天计划</button><button aria-pressed={filter === "all"} onClick={() => setFilter("all")}>每日 / 阶段</button></nav>
      {(filter === "today" ? snapshot.today : snapshot.tasks).map(t => { const done = t.cadence === "daily" ? t.completed.includes(today) : t.completed.length > 0; return <article className={`study-task ${done ? "done" : ""}`} key={t.id}><input type="checkbox" aria-label={`完成${t.title}`} checked={done} disabled={working || t.date > today} onChange={() => void act({ action: "complete", id: t.id, completed: !done })} /><div><b>{t.title}</b><small>{t.category} · {t.target}{t.unit} · {t.cadence === "daily" ? "每天" : t.date}</small>{t.note && <p>{t.note}</p>}</div><button aria-label={`编辑${t.title}`} onClick={() => { setEditing(t); setKind("task"); }}>编辑</button></article>; })}
      {!(filter === "today" ? snapshot.today : snapshot.tasks).length && <p className="study-hint">从一个很小的任务开始就好。</p>}
      <div className="study-actions"><button onClick={share}>分享今天计划到私聊</button><button onClick={() => { onClose(); window.dispatchEvent(new Event("study-open-focus")); }}>开始专注</button></div>
      <div className="study-section-title"><p className="study-hint" role="status">{status || "本机自动保存"}</p><button disabled={syncing} onClick={() => void sync()}>{syncing ? "同步中…" : "同步云端"}</button></div>
    </div>
    {kind && <div className="study-editor"><form key={editing?.id || kind} onSubmit={async e => { e.preventDefault(); const data = new FormData(e.currentTarget); if (await act({ action: editing ? "update" : "create", id: editing?.id, kind, title: data.get("title"), date: data.get("date"), category: data.get("category") || "学习目标", cadence: data.get("cadence") || "stage", target: Number(data.get("target") || 1), unit: data.get("unit") || "项", pinned: data.get("pinned") === "on" })) setKind(null); }}>
      <h3>{editing ? "调整" : "添加"}{kind === "exam" ? "考试目标" : "小任务"}</h3>
      {kind === "exam" && <label>预置目标<select defaultValue="" onChange={e => { const input = e.currentTarget.form?.elements.namedItem("title") as HTMLInputElement; if (e.target.value) input.value = e.target.value; }}><option value="">自定义目标</option>{["蓝桥杯 Python", "英语六级", "软考"].map(v => <option key={v}>{v}</option>)}</select></label>}
      <label>名称<input name="title" required maxLength={100} defaultValue={editing?.title} /></label>
      <label>{kind === "exam" ? "目标日期（请按报考安排填写）" : "任务日期 / 每日任务起始日"}<input name="date" type="date" required defaultValue={editing?.date || today} /></label>
      {kind === "task" ? <><label>分类<input name="category" list="study-categories" maxLength={32} defaultValue={editing?.category || categories[0]} /><datalist id="study-categories">{categories.map(c => <option key={c}>{c}</option>)}</datalist></label><label>频率<select name="cadence" defaultValue={editing?.cadence || "daily"}><option value="daily">每天的小目标</option><option value="stage">指定日期 / 阶段任务</option></select></label><div className="study-actions"><label>目标量<input name="target" type="number" min="1" max="100000" required defaultValue={editing?.target || 1} /></label><label>单位<input name="unit" maxLength={16} defaultValue={editing?.unit || "题"} placeholder="题 / 分钟 / 页" /></label></div></> : <label><input type="checkbox" name="pinned" defaultChecked={editing?.pinned} /> 置顶目标</label>}
      <p role="status">{status}</p><div className="study-actions"><button type="button" onClick={() => setKind(null)}>取消</button><button disabled={working} type="submit">保存</button>{editing && <button type="button" disabled={working} onClick={async () => { if (await act({ action: "delete", id: editing.id })) setKind(null); }}>删除</button>}</div>
    </form></div>}
  </section>;
}
