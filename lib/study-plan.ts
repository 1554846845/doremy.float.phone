import { uuid } from "@/lib/uuid";
import { kvGet, kvSetAsync, registerDynamicPrefix } from "./kv-db";
import { loadActiveAccountId } from "./account-client";

export const STUDY_PREFIX = "ai_phone_study_v1:";
export const STUDY_CHANGED = "study-plan-updated";
export const STUDY_COLORS = ["#aebcf4", "#8ed3bf", "#e5b789", "#c6a3e8", "#e5a8be", "#8dc6e5"];
export const STUDY_CATEGORIES = ["算法刷题", "英语备考", "软考复习", "专业课作业"];
registerDynamicPrefix(STUDY_PREFIX);
export type StudySubtask = { id: string; title: string; completed: string[] };
export type StudyRow = {
  id: string; kind: "task" | "exam"; title: string; date: string; createdDay: string;
  category: string; color: string; cadence: "once" | "daily" | "weekly" | "stage";
  weekdays: number[]; target: number; unit: string; expectedMinutes: number;
  examId?: string; postponed?: Record<string, string>;
  description: string; subtasks: StudySubtask[]; progress: Record<string, number>;
  focusLogs: Array<{ id: string; day: string; minutes: number; title?: string; category?: string; color?: string }>;
  pinned: boolean; completed: string[]; note: string; noteAuthor: string; updatedAt: number; deleted?: boolean;
};
export type StudyState = { rows: StudyRow[] };
export function studyDay(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
export function validStudyDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && studyDay(new Date(`${value}T12:00:00`)) === value;
}
const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / 86400000;
export function remainingDays(date: string, today = studyDay()): number { return Math.max(0, Math.round(dayNumber(date) - dayNumber(today))); }
const color = (value: unknown) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : STUDY_COLORS[0];
const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);
export function normalizeStudyRow(row: StudyRow): StudyRow {
  if (!row || !row.id || !["task", "exam"].includes(row.kind) || typeof row.title !== "string" || !validStudyDate(row.date) || !Array.isArray(row.completed) || !Number.isFinite(row.updatedAt)) throw new Error("学习数据暂不可读，请先恢复备份");
  return { ...row, examId: typeof row.examId === "string" ? row.examId : "", postponed: row.postponed && typeof row.postponed === "object" ? Object.fromEntries(Object.entries(row.postponed).filter(([from, to]) => validStudyDate(from) && typeof to === "string" && validStudyDate(to) && to > from)) : {}, createdDay: validStudyDate(row.createdDay) ? row.createdDay : studyDay(new Date(row.updatedAt)),
    color: color(row.color), description: text(row.description, 4000), note: text(row.note, 500), noteAuthor: text(row.noteAuthor, 80),
    cadence: ["once", "daily", "weekly", "stage"].includes(row.cadence) ? row.cadence : "stage",
    weekdays: Array.isArray(row.weekdays) ? [...new Set(row.weekdays.filter(d => Number.isInteger(d) && d >= 0 && d <= 6))] : [],
    target: Number.isFinite(row.target) && row.target > 0 ? row.target : 1, unit: text(row.unit || "项", 16), category: text(row.category || "学习", 32),
    expectedMinutes: Number.isFinite(row.expectedMinutes) ? Math.min(720, Math.max(0, row.expectedMinutes)) : 25,
    progress: row.progress && typeof row.progress === "object" && !Array.isArray(row.progress) ? Object.fromEntries(Object.entries(row.progress).filter(([k, v]) => (k === "once" || validStudyDate(k)) && Number.isFinite(v) && v >= 0)) : {},
    subtasks: Array.isArray(row.subtasks) ? row.subtasks.filter(s => s && s.id && typeof s.title === "string").map(s => ({ id: s.id, title: text(s.title, 160), completed: Array.isArray(s.completed) ? s.completed : [] })) : [],
    focusLogs: Array.isArray(row.focusLogs) ? row.focusLogs.filter(l => l && l.id && validStudyDate(l.day) && Number.isFinite(l.minutes) && l.minutes > 0) : [],
  };
}
const key = (account: string) => { if (!account) throw new Error("请先登录账号"); return STUDY_PREFIX + encodeURIComponent(account); };
export function loadStudyPlan(account = loadActiveAccountId()): StudyState {
  const raw = kvGet(key(account)); if (!raw) return { rows: [] };
  const data = JSON.parse(raw) as StudyState;
  if (!Array.isArray(data.rows)) throw new Error("学习数据暂不可读，请先恢复备份");
  return { ...data, rows: data.rows.map(normalizeStudyRow) };
}
const changed = () => window.dispatchEvent(new Event(STUDY_CHANGED));
async function persist(state: StudyState, account: string) {
  await kvSetAsync(key(account), JSON.stringify(state));
  if (account === loadActiveAccountId()) changed();
}
export function studyPeriodKey(task: StudyRow, day = studyDay()): string {
  if (task.cadence !== "daily" && task.cadence !== "weekly") return "once";
  return Object.entries(task.postponed || {}).filter(([, to]) => to === day).map(([from]) => from).sort()[0] || day;
}
export function studyProgress(task: StudyRow, day = studyDay()): number {
  const stored = task.progress[studyPeriodKey(task, day)];
  if (stored !== undefined) return Math.min(task.target, stored);
  return (studyPeriodKey(task, day) === "once" ? task.completed.length > 0 : task.completed.includes(day)) ? task.target : 0;
}
export function studyDue(task: StudyRow, day: string): boolean {
  if (task.date > day || (task.postponed?.[day] && task.postponed[day] > day)) return false;
  if (task.cadence === "once" || task.cadence === "stage") {
    if (Object.entries(task.postponed || {}).some(([from, to]) => from <= day && to > day)) return false;
  }
  if (Object.values(task.postponed || {}).includes(day)) return true;
  if (task.cadence === "weekly") return task.weekdays.includes(new Date(`${day}T12:00:00`).getDay());
  if (task.cadence === "daily") return true;
  return !task.completed.some(d => d < day) || task.completed.includes(day);
}
/** Derived only: linking never rewrites the exam or historic completion records. */
export function studyExamProgress(exam: StudyRow, tasks: StudyRow[], day = studyDay()) {
  const linked = tasks.filter(t => !t.deleted && t.kind === "task" && t.examId === exam.id);
  if (!linked.length) return { linkedTaskCount: 0, preparationRate: day >= exam.date ? 100 : Math.round(Math.min(1, Math.max(0, (dayNumber(day) - dayNumber(exam.createdDay)) / Math.max(1, dayNumber(exam.date) - dayNumber(exam.createdDay)))) * 100) };
  const sum = linked.reduce((total, task) => {
    const amount = task.date > day ? 0 : studyProgress(task, day) / task.target;
    if (amount >= 1) return total + 1;
    const period = studyPeriodKey(task, day);
    const steps = task.date > day ? 0 : task.subtasks.filter(step => step.completed.includes(period)).length;
    return total + (amount + steps) / (1 + task.subtasks.length);
  }, 0);
  return { linkedTaskCount: linked.length, preparationRate: Math.round(sum / linked.length * 100) };
}
export function studyFocusFootprints(rows: StudyRow[]) {
  const days = new Map<string, { day: string; minutes: number; tasks: Map<string, { id: string; title: string; category: string; minutes: number }>; categories: Map<string, { name: string; color: string; minutes: number }> }>();
  for (const row of rows) for (const log of row.focusLogs) {
    const day = days.get(log.day) || { day: log.day, minutes: 0, tasks: new Map(), categories: new Map() };
    const category = log.category || row.category, title = log.title || row.title;
    const task = day.tasks.get(row.id) || { id: row.id, title, category, minutes: 0 };
    task.minutes += log.minutes; day.tasks.set(row.id, task);
    const tag = day.categories.get(category) || { name: category, color: log.color || row.color, minutes: 0 };
    tag.minutes += log.minutes; day.categories.set(category, tag); day.minutes += log.minutes; days.set(log.day, day);
  }
  return [...days.values()].sort((a,b) => b.day.localeCompare(a.day)).map(d => ({ day: d.day, minutes: Math.round(d.minutes * 100) / 100, tasks: [...d.tasks.values()], categories: [...d.categories.values()] }));
}
export async function postponeStudyTask(id: string, account = loadActiveAccountId()) {
  const task = loadStudyPlan(account).rows.find(r => r.id === id && r.kind === "task" && !r.deleted);
  const day = studyDay();
  if (!task || !studyDue(task, day) || studyProgress(task, day) >= task.target) throw new Error("请选择今天尚未完成的任务");
  const date = new Date(`${day}T12:00:00`); date.setDate(date.getDate() + 1); const tomorrow = studyDay(date);
  const period = studyPeriodKey(task, day);
  return manageStudyTask({ action: "update", id, postponed: { ...task.postponed, ...(period !== "once" ? { [period]: tomorrow } : {}), [day]: tomorrow } }, "", account);
}
export function studySnapshot(account = loadActiveAccountId(), day = studyDay()) {
  const allRows = loadStudyPlan(account).rows;
  const rows = allRows.filter(r => !r.deleted);
  const tasks = rows.filter(r => r.kind === "task");
  const today = tasks.filter(r => studyDue(r, day));
  const done = today.filter(r => studyProgress(r, day) >= r.target).length;
  const dayStats = (date: string) => {
    const due = tasks.filter(t => studyDue(t, date));
    const ratio = due.reduce((n, t) => n + ((t.cadence === "once" || t.cadence === "stage") ? t.completed.includes(date) ? 1 : Math.min(t.target, t.progress[date] || 0) / t.target : studyProgress(t, date) / t.target), 0);
    return { day: date, total: due.length, rate: due.length ? Math.round(ratio / due.length * 100) : 0, focusMinutes: allRows.flatMap(t => t.focusLogs).filter(l => l.day === date).reduce((n, l) => n + l.minutes, 0) };
  };
  const monday = new Date(`${day}T12:00:00`); monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
  const week = Array.from({ length: 7 }, (_, i) => { const d = new Date(monday); d.setDate(d.getDate() + i); return dayStats(studyDay(d)); });
  const activeDays = new Set(tasks.flatMap(t => [...t.completed, ...Object.entries(t.progress).filter(([d, v]) => d !== "once" && v > 0).map(([d]) => d), ...t.subtasks.flatMap(s => s.completed.filter(d => d !== "once")), ...t.focusLogs.map(l => l.day)]));
  let streak = 0; const cursor = new Date(`${day}T12:00:00`);
  if (!activeDays.has(day)) cursor.setDate(cursor.getDate() - 1);
  while (activeDays.has(studyDay(cursor))) { streak++; cursor.setDate(cursor.getDate() - 1); }
  let total = 0, completed = 0;
  for (const t of tasks) {
    const elapsed = Math.max(0, Math.round(dayNumber(day) - dayNumber(t.date)) + 1);
    if (t.cadence === "daily") total += elapsed;
    else if (t.cadence === "weekly") total += Math.floor(elapsed / 7) * t.weekdays.length + Array.from({ length: elapsed % 7 }, (_, i) => (new Date(`${t.date}T12:00:00`).getDay() + i) % 7).filter(d => t.weekdays.includes(d)).length;
    else total += Number(t.date <= day);
    if (t.cadence === "daily" || t.cadence === "weekly") {
      const scheduled = (date: string) => date >= t.date && (t.cadence === "daily" || t.weekdays.includes(new Date(`${date}T12:00:00`).getDay()));
      for (const from of Object.keys(t.postponed || {})) if (from <= day && scheduled(from)) total--;
      for (const to of new Set(Object.values(t.postponed || {}))) if (to <= day && !t.postponed?.[to] && !scheduled(to)) total++;
    } else if (Object.entries(t.postponed || {}).some(([from,to]) => from <= day && to > day)) total -= Number(t.date <= day);
    completed += t.cadence === "daily" || t.cadence === "weekly" ? new Set(t.completed.filter(d => d >= t.date && d <= day && studyDue(t, d))).size : Number(t.completed.some(d => d <= day));
  }
  const categoryMap = new Map<string, { name: string; color: string }>();
  tasks.slice().sort((a,b) => a.updatedAt - b.updatedAt).forEach(t => categoryMap.set(t.category, { name: t.category, color: t.color }));
  return { day, exams: rows.filter(r => r.kind === "exam").sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.date.localeCompare(b.date)).map(r => ({ ...r, remainingDays: remainingDays(r.date, day), ...studyExamProgress(r, tasks, day) })),
    tasks: tasks.map(t => ({ ...t, currentProgress: studyProgress(t, day), periodKey: studyPeriodKey(t, day), subtasks: t.subtasks.map(s => ({ ...s, done: s.completed.includes(studyPeriodKey(t, day)) })) })), today, done, rate: today.length ? Math.round(done / today.length * 100) : 0, progressRate: dayStats(day).rate, week, streak,
    focusFootprints: studyFocusFootprints(allRows),
    weekFocusMinutes: Math.round(week.reduce((n, d) => n + d.focusMinutes, 0)), total, completed, cumulativeRate: total ? Math.min(100, Math.round(completed / total * 100)) : 0, categories: [...categoryMap.values()], customCategories: [...categoryMap.values()].filter(c => !STUDY_CATEGORIES.includes(c.name)) };
}
export function formatStudyShare(snapshot = studySnapshot()): string {
  return [`今天的学习计划 · ${snapshot.day}`, ...snapshot.exams.map(e => `${e.title} · 剩余 ${e.remainingDays} 天（${e.date}）`), "", ...snapshot.today.map(t => `${studyProgress(t, snapshot.day) >= t.target ? "☑" : "☐"} ${t.title} · ${studyProgress(t, snapshot.day)}/${t.target} ${t.unit}`), `今日完成 ${snapshot.done}/${snapshot.today.length}`].join("\n");
}
export async function manageStudyTask(args: Record<string, unknown>, actor = "", account = loadActiveAccountId()): Promise<StudyRow[]> {
  const state = loadStudyPlan(account); const action = String(args.action || "create");
  const existing = state.rows.find(r => r.id === args.id && (!r.deleted || action === "focus"));
  if (action !== "create" && !existing) throw new Error("找不到任务或目标，请先查询最新计划");
  const day = studyDay();
  const stamp = () => Math.max(Date.now(), (existing?.updatedAt || 0) + 1);
  const make = (input: Record<string, unknown>, base?: StudyRow): StudyRow => {
    const title = text(input.title ?? base?.title, 100), date = String(input.date ?? base?.date ?? day), target = Number(input.target ?? base?.target ?? 1);
    const cadence = String(input.cadence ?? base?.cadence ?? "once") as StudyRow["cadence"];
    const weekdays = input.weekdays === undefined ? base?.weekdays || [] : input.weekdays;
    const expectedMinutes = Number(input.expectedMinutes ?? base?.expectedMinutes ?? 25);
    if (!title || !validStudyDate(date) || !Number.isFinite(target) || target <= 0 || target > 100000) throw new Error("请填写名称、有效日期和大于零的小目标量");
    if (!["once", "daily", "weekly", "stage"].includes(cadence) || !Array.isArray(weekdays) || weekdays.some(d => !Number.isInteger(d) || d < 0 || d > 6) || (cadence === "weekly" && !weekdays.length)) throw new Error("每周任务请至少选择一天（0为周日，1～6为周一至周六）");
    if (!Number.isFinite(expectedMinutes) || expectedMinutes < 0 || expectedMinutes > 720) throw new Error("预期专注分钟数应在 0～720 之间");
    if (input.color !== undefined && !/^#[0-9a-f]{6}$/i.test(String(input.color))) throw new Error("标签颜色请使用 #RRGGBB");
    const subtasks = input.subtasks === undefined ? base?.subtasks || [] : (() => {
      if (!Array.isArray(input.subtasks) || input.subtasks.length > 40) throw new Error("子步骤最多40条");
      const list = input.subtasks.map(s => {
        const item = typeof s === "string" ? { title: s } : s as Record<string, unknown>;
        if (!item || !text(item.title, 160)) throw new Error("子步骤名称不能为空");
        const prev = base?.subtasks.find(t => t.id === item.id);
        const period = cadence === "daily" || cadence === "weekly" ? day : "once";
        const completed = typeof item.completed === "boolean" ? item.completed ? [...new Set([...(prev?.completed || []), period])] : (prev?.completed || []).filter(d => d !== period) : prev?.completed || [];
        return { id: prev?.id || uuid(), title: text(item.title, 160), completed };
      });
      if (new Set(list.map(s => s.id)).size !== list.length) throw new Error("子步骤ID不能重复");
      return list;
    })();
    const examId = input.examId === undefined ? base?.examId || "" : text(input.examId, 100);
    if (input.examId !== undefined && examId && examId !== base?.examId && !state.rows.some(r => r.id === examId && r.kind === "exam" && !r.deleted)) throw new Error("关联目标已不存在，请重新选择考试");
    const row: StudyRow = { ...base, examId, postponed: input.postponed === undefined ? base?.postponed || {} : Object.fromEntries(Object.entries(input.postponed as Record<string, string>).filter(([from, to]) => validStudyDate(from) && validStudyDate(to) && to > from)), id: base?.id || uuid(), kind: base?.kind || (input.kind === "exam" ? "exam" : "task"), title, date, createdDay: base?.createdDay || day,
      category: text(input.category ?? base?.category ?? "算法刷题", 32) || "学习", color: color(input.color ?? base?.color), cadence, weekdays: [...new Set(weekdays)], target, unit: text(input.unit ?? base?.unit ?? "题", 16), expectedMinutes,
      description: text(input.description ?? base?.description, 4000), subtasks, progress: base?.progress || {}, focusLogs: base?.focusLogs || [],
      pinned: typeof input.pinned === "boolean" ? input.pinned : base?.pinned || false, completed: base?.completed || [],
      note: input.note === undefined ? base?.note || "" : text(input.note, 500), noteAuthor: input.note === undefined ? base?.noteAuthor || "" : actor,
      updatedAt: stamp() };
    if (input.progress !== undefined) setProgress(row, Number(input.progress), day);
    return row;
  };
  let result: StudyRow[];
  if (action === "create") result = [make(args)];
  else if (action === "update") result = [make(args, existing)];
  else if (action === "pin") result = [{ ...existing!, pinned: typeof args.pinned === "boolean" ? args.pinned : !existing!.pinned, updatedAt: stamp() }];
  else if (action === "split") {
    if (existing!.kind !== "task" || !Array.isArray(args.titles) || !args.titles.length || args.titles.length > 12 || args.titles.some(t => typeof t !== "string" || !t.trim())) throw new Error("请为任务提供 1～12 个小任务名称");
    result = [{ ...existing!, deleted: true, updatedAt: stamp() }, ...args.titles.map(title => make({ ...existing, title, target: 1, progress: 0, subtasks: [] }))];
  } else if (["complete", "progress", "subtask", "focus"].includes(action)) {
    if (existing!.kind !== "task" || action !== "focus" && !studyDue(existing!, day) && existing!.date > day) throw new Error("请选择已经开始的学习任务");
    const row = { ...existing!, progress: { ...existing!.progress }, subtasks: existing!.subtasks.map(s => ({ ...s, completed: [...s.completed] })), focusLogs: [...existing!.focusLogs], updatedAt: stamp() };
    if (action === "complete" || action === "progress") setProgress(row, action === "complete" ? args.completed === false ? 0 : row.target : Number(args.progress), day);
    if (action === "subtask") {
      const subtask = row.subtasks.find(s => s.id === args.subtaskId); if (!subtask) throw new Error("找不到子步骤，请先查询最新计划");
      const period = studyPeriodKey(row, day); subtask.completed = args.completed === false ? subtask.completed.filter(d => d !== period) : [...new Set([...subtask.completed, period])];
    }
    if (action === "focus") {
      const minutes = Number(args.minutes); if (!Number.isFinite(minutes) || minutes <= 0 || minutes > 720 || !text(args.focusId, 100)) throw new Error("请提供有效专注时长和记录ID");
      const focusDay = typeof args.focusDay === "string" ? args.focusDay : day;
      if (!validStudyDate(focusDay) || focusDay > day) throw new Error("专注记录日期无效");
      if (!row.focusLogs.some(l => l.id === args.focusId)) row.focusLogs.push({ id: String(args.focusId), day: focusDay, minutes: Math.round(minutes * 100) / 100, title: text(args.focusTitle || row.title, 100), category: text(args.focusCategory || row.category, 32), color: color(args.focusColor || row.color) });
    }
    result = [row];
  } else if (action === "comment") {
    if (!text(args.note, 500)) throw new Error("请填写简短批注");
    result = [{ ...existing!, note: `${actor ? actor + "：" : ""}${text(args.note, 500)}`, noteAuthor: actor, updatedAt: stamp() }];
  } else if (action === "delete") result = [{ ...existing!, deleted: true, updatedAt: stamp() }];
  else throw new Error("未知学习操作");
  const ids = new Set(result.map(r => r.id));
  await persist({ rows: [...state.rows.filter(r => !ids.has(r.id)), ...result] }, account); scheduleStudySync(account); return result;
}
function setProgress(row: StudyRow, amount: number, day: string) {
  if (row.kind !== "task" || !Number.isFinite(amount) || amount < 0 || amount > row.target) throw new Error("完成量应在 0 和任务目标量之间");
  const period = studyPeriodKey(row, day); row.progress = { ...row.progress, [period]: amount, [day]: amount };
  row.completed = period === "once" ? amount >= row.target ? row.completed.length ? row.completed : [day] : [] : amount >= row.target ? [...new Set([...row.completed, day])] : row.completed.filter(d => d !== day);
}

// Per-record cloud objects prevent unrelated tasks from overwriting one another.
// Tombstones retain deletions across offline devices. Same-record conflicts use updatedAt.
const syncing = new Map<string, Promise<string>>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const cloudRows = new Map<string, { revision: string; row: StudyRow }>();
export function scheduleStudySync(account = loadActiveAccountId()) {
  clearTimeout(timers.get(account));
  timers.set(account, setTimeout(() => {
    timers.delete(account);
    void syncStudyPlan(account).then(message => {
      if (account === loadActiveAccountId()) window.dispatchEvent(new CustomEvent("study-sync-status", { detail: message }));
    }).catch(() => {
      if (account === loadActiveAccountId()) window.dispatchEvent(new CustomEvent("study-sync-status", { detail: "已保存本机，云端同步失败；联网后重试" }));
    });
  }, 900));
}
export async function syncStudyPlan(account = loadActiveAccountId()): Promise<string> {
  const running = syncing.get(account); if (running) return running;
  const job = (async () => {
    const { loadCloudBackupConfig, isCloudBackupConfigured } = await import("./cloud-backup/config");
    const config = loadCloudBackupConfig();
    if (!isCloudBackupConfigured(config)) return "已保存在本机；在设置中连接个人云端后可同步";
    if (account !== loadActiveAccountId()) throw new Error("账号已切换");
    const { ensureBucket, listObjects, getObject, putObject } = await import("./cloud-backup/storage-client");
    const prefix = `study-v1/${encodeURIComponent(account)}`;
    await ensureBucket(config);
    const remote = new Map<string, StudyRow>();
    for (let offset = 0; ; offset += 100) {
      const page = await listObjects(config, prefix, 100, undefined, offset);
      for (const item of page) {
        if (!item.name.endsWith(".json")) continue;
        const path = `${prefix}/${item.name}`;
        const cacheKey = `${config.url}:${path}`;
        const cached = cloudRows.get(cacheKey);
        if (item.updatedAt && cached?.revision === item.updatedAt) { remote.set(cached.row.id, cached.row); continue; }
        const blob = await getObject(config, path);
        if (blob) {
          const row = normalizeStudyRow(JSON.parse(await blob.text()) as StudyRow);
          if (!row.id || !["task", "exam"].includes(row.kind) || typeof row.title !== "string" || !validStudyDate(row.date) || !Number.isFinite(row.updatedAt) || !Array.isArray(row.completed)) throw new Error("云端学习数据无效，已保留本机数据");
          remote.set(row.id, row);
          if (item.updatedAt) cloudRows.set(cacheKey, { revision: item.updatedAt, row });
        }
      }
      if (page.length < 100) break;
    }
    if (account !== loadActiveAccountId()) throw new Error("账号已切换");
    const local = loadStudyPlan(account);
    const merged = new Map(remote);
    for (const row of local.rows) if (!merged.has(row.id) || row.updatedAt >= merged.get(row.id)!.updatedAt) merged.set(row.id, row);
    await persist({ rows: [...merged.values()] }, account);
    for (const row of merged.values()) {
      if (account !== loadActiveAccountId()) throw new Error("账号已切换");
      if (JSON.stringify(remote.get(row.id)) !== JSON.stringify(row)) await putObject(config, `${prefix}/${encodeURIComponent(row.id)}.json`, JSON.stringify(row), "application/json");
    }
    // Edits made during an upload stay in the cache and receive another sync.
    if (JSON.stringify(loadStudyPlan(account).rows) !== JSON.stringify([...merged.values()])) scheduleStudySync(account);
    return "已同步个人云端";
  })();
  syncing.set(account, job);
  try { return await job; } finally { syncing.delete(account); }
}
