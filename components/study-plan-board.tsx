"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { ArrowLeft, CalendarDays, Check, ChevronDown, Clock3, Flag, MessageCircle, Pin, Play, Plus, Sparkles, X } from "lucide-react";
import { loadActiveAccountId } from "@/lib/account-client";
import { loadCharacters } from "@/lib/character-storage";
import { CHAT_REQUEST_REPLY_EVENT, loadChatSessions, pushChatMessage, resolveSessionCharacterId } from "@/lib/chat-storage";
import { formatStudyShare, studySnapshot, studyDay, studyPeriodKey, studyProgress, manageStudyTask, syncStudyPlan, STUDY_CHANGED, STUDY_COLORS, STUDY_CATEGORIES, type StudyRow } from "@/lib/study-plan";
import { finishStudyFocus, loadStudyFocus, startStudyFocus, type StudyFocus } from "@/lib/study-focus";
import "@/styles/study-plan.css";

const presets = ["蓝桥杯 Python", "英语六级", "软考", "自定义"];
const cadenceLabels = { once: "单次", daily: "每天", weekly: "每周", stage: "阶段任务" };
const accent = (color: string) => ({ "--study-accent": color } as CSSProperties);
function ProgressBar({ value, label }: { value: number; label: string }) {
  return <div className="study-meter" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)}><span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></div>;
}

export function StudyPlanBoard({ onClose, onOpenChat }: { onClose: () => void; onOpenChat?: (sessionId: string) => void }) {
  const account = loadActiveAccountId();
  const [snapshot, setSnapshot] = useState(() => studySnapshot());
  const [status, setStatus] = useState("");
  const [working, setWorking] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [editor, setEditor] = useState<{ kind: "task" | "exam"; row?: StudyRow; preset?: string } | null>(null);
  const [filter, setFilter] = useState("today");
  const [expanded, setExpanded] = useState<string[]>([]);
  const [shareOpen, setShareOpen] = useState(false);
  const [focus, setFocus] = useState<StudyFocus | null>(loadStudyFocus);
  const focusAnchor = useRef<HTMLDivElement>(null);
  const mutation = useRef(false);
  const alive = useRef(true);
  useEffect(() => { if (focus?.id) focusAnchor.current?.scrollIntoView({ block: "nearest" }); }, [focus?.id]);
  const refresh = useCallback(() => { if (alive.current && account === loadActiveAccountId()) setSnapshot(studySnapshot(account)); }, [account]);
  const sync = useCallback(async () => {
    if (alive.current) setSyncing(true);
    try { const message = await syncStudyPlan(account); if (alive.current && account === loadActiveAccountId()) { setStatus(message); refresh(); } }
    catch { if (alive.current) setStatus("本机计划已保留，云端暂未同步；联网后重试"); }
    finally { if (alive.current) setSyncing(false); }
  }, [account, refresh]);
  useEffect(() => {
    alive.current = true;
    const update = () => { try { refresh(); } catch { setStatus("读取计划失败，请检查本机存储"); } };
    const onSync = (e: Event) => setStatus((e as CustomEvent<string>).detail);
    const visibility = () => { if (!document.hidden) { update(); void sync(); } };
    window.addEventListener(STUDY_CHANGED, update); window.addEventListener("study-sync-status", onSync); window.addEventListener("online", sync);
    document.addEventListener("visibilitychange", visibility);
    void sync();
    const timer = setInterval(visibility, 60000);
    return () => { alive.current = false; window.removeEventListener(STUDY_CHANGED, update); window.removeEventListener("study-sync-status", onSync); window.removeEventListener("online", sync); document.removeEventListener("visibilitychange", visibility); clearInterval(timer); };
  }, [refresh, sync]);
  const act = async (args: Record<string, unknown>) => {
    if (mutation.current || account !== loadActiveAccountId()) return false;
    mutation.current = true; setWorking(true);
    try { await manageStudyTask(args, "", account); refresh(); setStatus("已保存本机，正在同步云端"); return true; }
    catch (e) { setStatus(e instanceof Error ? e.message : "保存失败，请重试"); return false; }
    finally { mutation.current = false; if (alive.current) setWorking(false); }
  };
  const openFocus = async (task: StudyRow) => {
    try { setFocus(await startStudyFocus(task)); } catch { setStatus("专注计时暂未保存，请重试"); }
  };
  const finishFocus = async () => {
    if (!focus || mutation.current) return;
    mutation.current = true; setWorking(true);
    try { const minutes = await finishStudyFocus(focus); setFocus(null); refresh(); setStatus(`已记录 ${minutes} 分钟专注，辛苦啦`); }
    catch (e) { setStatus(e instanceof Error ? e.message : "保存专注失败，请重试"); }
    finally { mutation.current = false; setWorking(false); }
  };
  const today = snapshot.day;
  const tasks = filter === "today" ? snapshot.today : snapshot.tasks;
  const characters = loadCharacters();
  const sessions = shareOpen ? loadChatSessions().filter(s => !s.isGroup && !s.isBlacklisted && resolveSessionCharacterId(s)) : [];
  const share = (sessionId: string) => {
    if (account !== loadActiveAccountId() || !sessions.some(s => s.id === sessionId)) return;
    pushChatMessage({ sessionId, role: "user", content: formatStudyShare(snapshot) });
    setShareOpen(false); onOpenChat?.(sessionId);
    window.setTimeout(() => { if (account === loadActiveAccountId()) window.dispatchEvent(new CustomEvent(CHAT_REQUEST_REPLY_EVENT, { detail: { sessionId } })); }, 300);
    setStatus("今天的计划已分享给角色");
  };
  return <section className="study-board" aria-label="学习计划">
    <header className="study-header">
      <button className="study-icon-btn" onClick={onClose} aria-label="返回桌面"><ArrowLeft size={20} /></button>
      <div><small>STUDY AT YOUR OWN PACE</small><h1>学习计划 <Sparkles size={16} /></h1></div>
      <span className="study-header-star" aria-hidden="true">✧</span>
    </header>
    <div className="study-scroll">
      <div className="study-welcome"><div><span className="study-eyebrow">慢慢来，也会抵达</span><h2>把今天写成<br /><em>一点点的进步。</em></h2><p>给目标留一束光，也给自己留一点余地。</p></div><div className="study-orbit" aria-hidden="true"><span>✦</span><i /><b>DAY<br />{Number(today.slice(-2))}</b></div></div>
      <div className="study-section-title"><h2><Flag size={16} />目标倒计时</h2><button onClick={() => setEditor({ kind: "exam" })}><Plus size={15} />添加目标</button></div>
      {snapshot.exams.length ? <div className="study-exams">{snapshot.exams.map(exam => <article key={exam.id} style={accent(exam.color)} className="study-exam">
        <div className="study-exam-top"><span className="study-badge">{exam.pinned ? <><Pin size={11} />置顶目标</> : "心中的目的地"}</span><button disabled={working} className="study-icon-btn" aria-label={`${exam.pinned ? "取消置顶" : "置顶"}${exam.title}`} onClick={() => void act({ action: "pin", id: exam.id, pinned: !exam.pinned })}><Pin size={14} fill={exam.pinned ? "currentColor" : "none"} /></button></div>
        <h3>{exam.title}</h3><p className="study-exam-date"><CalendarDays size={12} />{exam.date}</p>
        <div className="study-countdown"><strong>{exam.remainingDays}</strong><span>天<br /><small>保持自己的节奏</small></span></div>
        {exam.description && <p className="study-exam-note">{exam.description}</p>}
        <div className="study-meter-caption"><span>备考时间进度</span><b>{exam.preparationRate}%</b></div><ProgressBar value={exam.preparationRate} label={`${exam.title}备考时间进度`} />
        <button className="study-exam-edit" aria-label={`编辑目标${exam.title}`} onClick={() => setEditor({ kind: "exam", row: exam })}>调整目标 <span>↗</span></button>
      </article>)}</div> : <div className="study-empty-goals"><div className="study-empty-star">✧</div><h3>为未来，点亮第一颗星</h3><p>选择一个目标，日期由你决定。</p><button className="study-primary" onClick={() => setEditor({ kind: "exam" })}><Plus size={17} />添加目标</button><div className="study-presets">{presets.map(title => <button key={title} onClick={() => setEditor({ kind: "exam", preset: title === "自定义" ? "" : title })}>{title}</button>)}</div></div>}
      <section className="study-week-card">
        <div className="study-section-title"><h2><Sparkles size={16} />本周墨迹</h2><span className="study-subtle">每一点努力，都留有痕迹</span></div>
        <div className="study-week">{snapshot.week.map((d, i) => <div key={d.day} aria-label={`${d.day}完成${d.rate}%`} aria-current={d.day === today ? "date" : undefined} style={{ "--ink": d.day <= today ? d.rate / 100 : 0 } as CSSProperties}><span>{"一二三四五六日"[i]}</span><b className={d.rate > 0 && d.day <= today ? "lit" : ""}>✦</b><small>{Number(d.day.slice(-2))}</small><i>{d.day <= today ? `${d.rate}%` : "·"}</i></div>)}</div>
        <div className="study-meter-caption"><span>今日完成度 <b>{snapshot.done}/{snapshot.today.length}</b></span><strong>{snapshot.progressRate}%</strong></div><ProgressBar value={snapshot.progressRate} label="今日完成度" />
        <div className="study-stats"><div><Clock3 size={15} /><strong>{snapshot.weekFocusMinutes}<small> 分钟</small></strong><span>本周实际专注</span></div><div><Sparkles size={15} /><strong>{snapshot.streak}<small> 天</small></strong><span>连续留下墨迹</span></div><div><Check size={15} /><strong>{snapshot.cumulativeRate}<small>%</small></strong><span>累计完成率</span></div></div>
      </section>
      <div className="study-section-title"><h2><Check size={16} />学习小任务</h2><button onClick={() => setEditor({ kind: "task" })}><Plus size={15} />新任务</button></div>
      <nav className="study-tabs" aria-label="任务范围"><button aria-pressed={filter === "today"} onClick={() => setFilter("today")}>今天计划 <span>{snapshot.today.length}</span></button><button aria-pressed={filter === "all"} onClick={() => setFilter("all")}>全部任务 <span>{snapshot.tasks.length}</span></button></nav>
      <div className="study-task-list">{tasks.map(task => {
        const progress = studyProgress(task, today), done = progress >= task.target, open = expanded.includes(task.id), period = studyPeriodKey(task, today);
        const subDone = task.subtasks.filter(s => s.completed.includes(period)).length;
        return <article style={accent(task.color)} className={`study-task ${done ? "done" : ""}`} key={task.id}>
          <div className="study-task-heading"><input type="checkbox" aria-label={`完成${task.title}`} checked={done} disabled={working || task.date > today} onChange={() => void act({ action: "complete", id: task.id, completed: !done })} /><h3>{task.title}</h3><button className="study-edit-btn" aria-label={`编辑${task.title}`} onClick={() => setEditor({ kind: "task", row: task })}>编辑</button></div>
          <div className="study-task-badges"><span className="study-badge">{task.category}</span><span>{cadenceLabels[task.cadence]}{task.cadence === "weekly" ? ` · ${task.weekdays.map(d => "日一二三四五六"[d]).join(" / ")}` : ""}</span>{task.expectedMinutes > 0 && <span><Clock3 size={10} />{task.expectedMinutes} 分钟</span>}</div>
          <div className="study-task-progress"><span>{progress}<small> / {task.target} {task.unit}</small></span><div className="study-stepper"><button aria-label={`减少${task.title}进度`} disabled={working || progress <= 0 || task.date > today} onClick={() => void act({ action: "progress", id: task.id, progress: Math.max(0, progress - 1) })}>−</button><button aria-label={`增加${task.title}进度`} disabled={working || done || task.date > today} onClick={() => void act({ action: "progress", id: task.id, progress: Math.min(task.target, progress + 1) })}>＋</button></div></div>
          <ProgressBar value={progress / task.target * 100} label={`${task.title}定量进度`} />
          {task.note && <blockquote className="study-note"><span className="study-note-avatar"><MessageCircle size={14} /></span><div><small>{task.noteAuthor || "角色"}的鼓励批注</small><p>{task.note}</p></div></blockquote>}
          <div className="study-task-bottom"><button aria-expanded={open} onClick={() => setExpanded(list => open ? list.filter(id => id !== task.id) : [...list, task.id])}><ChevronDown size={14} style={{ transform: open ? "rotate(180deg)" : "none" }} />{task.subtasks.length ? `步骤 ${subDone}/${task.subtasks.length}` : "任务详情"}</button><button className="study-focus-shortcut" onClick={() => void openFocus(task)}><Play size={12} />开启专注</button></div>
          {open && <div className="study-task-details"><p className="study-subtle">{task.date} 开始 · {cadenceLabels[task.cadence]}</p><p className="study-description">{task.description || "还没有详细说明，点击编辑补充具体章节或注意事项。"}</p>{task.subtasks.length > 0 && <><div className="study-meter-caption"><span>小步骤</span><span>{subDone}/{task.subtasks.length}</span></div><ProgressBar value={subDone / task.subtasks.length * 100} label={`${task.title}子步骤进度`} />{task.subtasks.map(step => <label className="study-subtask" key={step.id}><input type="checkbox" checked={step.completed.includes(period)} disabled={working || task.date > today} onChange={e => void act({ action: "subtask", id: task.id, subtaskId: step.id, completed: e.target.checked })} />{step.title}</label>)}</>}<label className="study-inline-quantity">调整完成量<input type="number" key={`${task.updatedAt}:${progress}`} min={0} max={task.target} step="any" defaultValue={progress} aria-label={`${task.title}已完成数量`} onBlur={e => { if (e.target.value !== "" && e.target.valueAsNumber !== progress) void act({ action: "progress", id: task.id, progress: e.target.valueAsNumber }); }} /></label></div>}
        </article>;
      })}</div>
      {!tasks.length && <div className="study-empty-tasks"><span>✧</span><h3>{filter === "today" ? "今天，留一点新的可能" : "从一个很小的任务开始"}</h3><p>不必安排得满满当当，完成一小步就很好。</p><button onClick={() => setEditor({ kind: "task" })}><Plus size={15} />写下一个小目标</button></div>}
      {focus && <div ref={focusAnchor}><FocusTimer focus={focus} working={working} onFinish={() => void finishFocus()} /></div>}
      <button className="study-share-btn" onClick={() => setShareOpen(true)}><MessageCircle size={17} /><span>分享今天计划到私聊<small>让在意你的人，知道今天的小目标</small></span><span>↗</span></button>
      <footer className="study-sync"><p role="status">{status || "本机自动保存 · 保留你的每一步"}</p><button disabled={syncing} onClick={() => void sync()}>{syncing ? "同步中…" : "同步云端"}</button></footer>
    </div>
    {editor && <StudyEditor key={editor.row?.id || `${editor.kind}:${editor.preset || ""}`} {...editor} categories={snapshot.categories} busy={working} status={status} onClose={() => setEditor(null)} onSave={async args => { if (await act(args)) setEditor(null); }} />}
    {shareOpen && <div className="study-modal-backdrop"><section className="study-share-picker" role="dialog" aria-modal="true" aria-label="选择分享私聊"><div className="study-section-title"><h2>分享给谁？</h2><button aria-label="取消分享" onClick={() => setShareOpen(false)}><X size={18} /></button></div><p className="study-subtle">发送简洁的倒计时和今日任务概览。</p>{sessions.map(s => <button key={s.id} onClick={() => share(s.id)}><MessageCircle size={16} />{s.alias || characters.find(c => c.id === resolveSessionCharacterId(s))?.name || "角色私聊"}<span>↗</span></button>)}{!sessions.length && <p>先与角色建立一个私聊，再来分享计划吧。</p>}</section></div>}
  </section>;
}

function FocusTimer({ focus, working, onFinish }: { focus: StudyFocus; working: boolean; onFinish: () => void }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  const seconds = Math.max(0, Math.ceil((focus.startedAt + focus.minutes * 60000 - now) / 1000));
  return <section className="study-focus-timer"><div><small>正在专注 · {focus.title}</small><strong role="timer">{String(Math.floor(seconds / 60)).padStart(2, "0")}<span>:</span>{String(seconds % 60).padStart(2, "0")}</strong><p>{seconds ? "呼吸一下，把注意力交给眼前这一小步。" : "这一段专注结束了，收下自己的努力吧。"}</p></div><button disabled={working} onClick={onFinish}>{seconds ? "结束并记录" : "完成并记录"}</button></section>;
}

type EditorProps = { kind: "task" | "exam"; row?: StudyRow; preset?: string; categories: Array<{ name: string; color: string }>; busy: boolean; status: string; onClose: () => void; onSave: (args: Record<string, unknown>) => Promise<void> };
function StudyEditor({ kind, row, preset, categories, busy, status, onClose, onSave }: EditorProps) {
  const [title, setTitle] = useState(row?.title || preset || "");
  const [category, setCategory] = useState(row?.category || STUDY_CATEGORIES[0]);
  const [tagColor, setTagColor] = useState(row?.color || STUDY_COLORS[0]);
  const [cadence, setCadence] = useState(row?.cadence || "daily");
  const [weekdays, setWeekdays] = useState(row?.weekdays || [1, 2, 3, 4, 5]);
  const [steps, setSteps] = useState<Array<{ id?: string; title: string; completed: boolean }>>(() => row?.subtasks.map(s => ({ id: s.id, title: s.title, completed: s.completed.includes(studyPeriodKey(row)) })) || []);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); const data = new FormData(e.currentTarget);
    void onSave({ action: row ? "update" : "create", id: row?.id, kind, title, date: data.get("date"), description: data.get("description"), color: tagColor, pinned: kind === "exam" ? data.get("pinned") === "on" : row?.pinned || false,
      ...(kind === "task" ? { category, cadence, weekdays, target: Number(data.get("target")), unit: data.get("unit"), expectedMinutes: Number(data.get("expectedMinutes")), subtasks: steps } : {}) });
  };
  const names = [...new Set([...STUDY_CATEGORIES, ...categories.map(c => c.name)])];
  return <div className="study-editor" role="dialog" aria-modal="true" aria-label={`${row ? "调整" : "添加"}${kind === "exam" ? "目标倒计时" : "小任务"}`}><form onSubmit={submit} style={accent(tagColor)}>
    <div className="study-editor-heading"><button type="button" onClick={onClose} className="study-icon-btn" aria-label="关闭编辑弹窗"><ArrowLeft size={20} /></button><div><small>{kind === "exam" ? "A LITTLE DESTINATION" : "ONE STEP AT A TIME"}</small><h2>{row ? "调整" : "添加"}{kind === "exam" ? "目标倒计时" : "小任务"}</h2></div></div>
    <div className="study-editor-content">
      {kind === "exam" && !row && <div className="study-presets">{presets.map(p => <button type="button" key={p} onClick={() => setTitle(p === "自定义" ? "" : p)}>{p}</button>)}</div>}
      <label>{kind === "exam" ? "目标名称" : "任务标题"}<input value={title} onChange={e => setTitle(e.target.value)} required maxLength={100} placeholder={kind === "exam" ? "你期待抵达的目标" : "写下一个可以做到的小目标"} /></label>
      <label>{kind === "exam" ? "考试 / 目标日期" : "任务起始日期"}<input name="date" type="date" required defaultValue={row?.date || studyDay()} /></label>
      <label>{kind === "exam" ? "备考备注" : "详细说明 / 备注"}<textarea name="description" rows={3} maxLength={4000} defaultValue={row?.description} placeholder={kind === "exam" ? "备考范围、报名提醒、想对自己说的话…" : "具体章节、题号、注意事项，或想完成它的原因…"} /></label>
      {kind === "task" && <><label>自定义分类标签<input list="study-categories" value={category} onChange={e => { setCategory(e.target.value); const known = categories.find(c => c.name === e.target.value); if (known) setTagColor(known.color); }} maxLength={32} required placeholder="输入新分类，或选择已有标签" /><datalist id="study-categories">{names.map(c => <option key={c} value={c} />)}</datalist></label><div className="study-category-options">{names.map(c => <button type="button" key={c} aria-pressed={c === category} onClick={() => { setCategory(c); const known = categories.find(item => item.name === c); if (known) setTagColor(known.color); }}>{c}</button>)}</div></>}
      <fieldset className="study-colors"><legend>标签颜色</legend>{STUDY_COLORS.map(c => <button type="button" key={c} style={{ backgroundColor: c }} aria-label={`选择颜色${c}`} aria-pressed={c === tagColor} onClick={() => setTagColor(c)}>{c === tagColor && <Check size={16} />}</button>)}<label className="study-custom-color"><input type="color" value={tagColor} aria-label="自定义标签颜色" onChange={e => setTagColor(e.target.value)} /><span>自选</span></label></fieldset>
      {kind === "exam" ? <label className="study-switch"><span><Pin size={15} />置顶这个目标<small>放在倒计时卡片最前面</small></span><input type="checkbox" name="pinned" defaultChecked={row?.pinned} /></label> : <>
        <label>灵活周期<select value={cadence} onChange={e => setCadence(e.target.value as StudyRow["cadence"])}><option value="once">单次任务</option><option value="daily">每天的小目标</option><option value="weekly">每周指定几天</option><option value="stage">阶段任务</option></select></label>
        {cadence === "weekly" && <fieldset className="study-weekdays"><legend>选择每周学习日</legend>{[1, 2, 3, 4, 5, 6, 0].map(d => <label key={d}><input type="checkbox" checked={weekdays.includes(d)} onChange={e => setWeekdays(e.target.checked ? [...weekdays, d] : weekdays.filter(v => v !== d))} /><span>{"日一二三四五六"[d]}</span></label>)}</fieldset>}
        <div className="study-form-row"><label>目标量<input name="target" type="number" min="0.01" max="100000" step="any" required defaultValue={row?.target || 1} /></label><label>单位<input name="unit" maxLength={16} required defaultValue={row?.unit || "题"} placeholder="题 / 页 / 分钟" /></label><label>预期专注<input name="expectedMinutes" aria-label="预期专注分钟数" type="number" min="0" max="720" defaultValue={row?.expectedMinutes ?? 25} /><small>分钟</small></label></div>
        <div className="study-section-title"><h3>子任务拆解清单</h3><button type="button" disabled={steps.length >= 40} onClick={() => setSteps(list => [...list, { title: "", completed: false }])}><Plus size={14} />添加步骤</button></div><p className="study-subtle">把大任务写小一点，每一步都能独立勾选。</p>
        <div className="study-editor-steps">{steps.map((step, i) => <div key={step.id || `new-${i}`}><input type="checkbox" aria-label={`完成子步骤${i + 1}`} checked={step.completed} onChange={e => setSteps(list => list.map((s, index) => index === i ? { ...s, completed: e.target.checked } : s))} /><input aria-label={`子步骤${i + 1}名称`} value={step.title} maxLength={160} required onChange={e => setSteps(list => list.map((s, index) => index === i ? { ...s, title: e.target.value } : s))} placeholder={`第 ${i + 1} 个小步骤`} /><button type="button" aria-label={`删除子步骤${i + 1}`} onClick={() => setSteps(list => list.filter((_, index) => index !== i))}><X size={15} /></button></div>)}</div>
      </>}
      <div className="study-editor-note"><h3><MessageCircle size={15} />角色鼓励批注</h3><blockquote>{row?.note || "角色留下的温和督促和鼓励，会保存在这里。"}</blockquote>{row?.noteAuthor && <small>来自 {row.noteAuthor}</small>}</div>
      {status && <p className="study-form-status" role="status">{status}</p>}
    </div>
    <footer className="study-editor-footer">{row && <button className="study-delete" type="button" disabled={busy} onClick={() => void onSave({ action: "delete", id: row.id })}>删除{kind === "exam" ? "目标" : "任务"}</button>}<button type="button" onClick={onClose}>取消</button><button className="study-primary" disabled={busy} type="submit">{busy ? "保存中…" : "保存"}<Check size={15} /></button></footer>
  </form></div>;
}
