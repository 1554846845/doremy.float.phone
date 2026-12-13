import { kvGet, kvSetAsync, registerDynamicPrefix } from "./kv-db";
import { loadActiveAccountId } from "./account-client";

export const STUDY_PREFIX = "ai_phone_study_v1:";
export const STUDY_CHANGED = "study-plan-updated";
registerDynamicPrefix(STUDY_PREFIX);
export type StudyRow = {
  id: string; kind: "task" | "exam"; title: string; date: string;
  category: string; cadence: "daily" | "stage"; target: number; unit: string;
  pinned: boolean; completed: string[]; note: string; updatedAt: number; deleted?: boolean;
};
export type StudyState = { rows: StudyRow[] };
export function studyDay(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
export function validStudyDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && studyDay(new Date(`${value}T12:00:00`)) === value;
}
export function remainingDays(date: string, today = studyDay()): number {
  return Math.max(0, Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000));
}
const key = (account: string) => { if (!account) throw new Error("请先登录账号"); return STUDY_PREFIX + encodeURIComponent(account); };
export function loadStudyPlan(account = loadActiveAccountId()): StudyState {
  const raw = kvGet(key(account));
  if (!raw) return { rows: [] };
  const data = JSON.parse(raw) as StudyState;
  if (!Array.isArray(data.rows) || data.rows.some(r => !r.id || !["task", "exam"].includes(r.kind) || !Array.isArray(r.completed) || !Number.isFinite(r.updatedAt))) throw new Error("学习数据暂不可读，请先恢复备份");
  return data;
}
const changed = () => window.dispatchEvent(new Event(STUDY_CHANGED));
async function persist(state: StudyState, account: string) {
  await kvSetAsync(key(account), JSON.stringify(state));
  if (account === loadActiveAccountId()) changed();
}
export function studySnapshot(account = loadActiveAccountId(), day = studyDay()) {
  const rows = loadStudyPlan(account).rows.filter(r => !r.deleted);
  const tasks = rows.filter(r => r.kind === "task");
  const today = tasks.filter(r => r.cadence === "daily" ? r.date <= day : r.date <= day);
  const done = today.filter(r => r.cadence === "daily" ? r.completed.includes(day) : r.completed.length > 0).length;
  return { day, exams: rows.filter(r => r.kind === "exam").sort((a, b) => Number(b.pinned) - Number(a.pinned) || a.date.localeCompare(b.date)).map(r => ({ ...r, remainingDays: remainingDays(r.date, day) })), tasks, today, done, rate: today.length ? Math.round(done / today.length * 100) : 0 };
}
export async function manageStudyTask(args: Record<string, unknown>, actor = "", account = loadActiveAccountId()): Promise<StudyRow[]> {
  const state = loadStudyPlan(account);
  const action = String(args.action || "create");
  const existing = state.rows.find(r => r.id === args.id && !r.deleted);
  if (action !== "create" && !existing) throw new Error("找不到任务，请先查询最新计划");
  const day = studyDay();
  let result: StudyRow[];
  const make = (input: Record<string, unknown>, base?: StudyRow): StudyRow => {
    const title = String(input.title ?? base?.title ?? "").trim().slice(0, 100);
    const date = String(input.date ?? base?.date ?? day);
    const target = Number(input.target ?? base?.target ?? 1);
    if (!title || !validStudyDate(date) || !Number.isFinite(target) || target <= 0 || target > 100000) throw new Error("请填写名称、有效日期和大于零的小目标量");
    return { id: base?.id || crypto.randomUUID(), kind: input.kind === "exam" || base?.kind === "exam" ? "exam" : "task", title, date,
      category: String(input.category ?? base?.category ?? "算法刷题").slice(0, 32), cadence: input.cadence === "daily" || (input.cadence === undefined && base?.cadence === "daily") ? "daily" : "stage",
      target, unit: String(input.unit ?? base?.unit ?? "题").slice(0, 16), pinned: typeof input.pinned === "boolean" ? input.pinned : base?.pinned || false,
      completed: base?.completed || [], note: base?.note || "", updatedAt: Math.max(Date.now(), (base?.updatedAt || 0) + 1) };
  };
  if (action === "create") result = [make(args)];
  else if (action === "update") result = [make(args, existing)];
  else if (action === "split") {
    if (!Array.isArray(args.titles) || !args.titles.length || args.titles.length > 12 || args.titles.some(t => typeof t !== "string" || !t.trim())) throw new Error("请提供 1～12 个小任务名称");
    result = [{ ...existing!, deleted: true, updatedAt: Math.max(Date.now(), existing!.updatedAt + 1) }, ...args.titles.map(title => make({ ...existing, title, target: 1 }, undefined))];
  } else if (action === "complete") {
    if (existing!.kind !== "task") throw new Error("倒计时卡片无需打卡");
    if (existing!.date > day) throw new Error("未来任务尚未开始");
    result = [{ ...existing!, completed: args.completed === false ? (existing!.cadence === "stage" ? [] : existing!.completed.filter(d => d !== day)) : (existing!.cadence === "stage" ? [day] : [...new Set([...existing!.completed, day])]), updatedAt: Math.max(Date.now(), existing!.updatedAt + 1) }];
  } else if (action === "comment") {
    const note = String(args.note || "").trim().slice(0, 180);
    if (!note) throw new Error("请填写简短批注");
    result = [{ ...existing!, note: `${actor ? actor + "：" : ""}${note}`, updatedAt: Math.max(Date.now(), existing!.updatedAt + 1) }];
  } else if (action === "delete") result = [{ ...existing!, deleted: true, updatedAt: Math.max(Date.now(), existing!.updatedAt + 1) }];
  else throw new Error("未知学习操作");
  const ids = new Set(result.map(r => r.id));
  await persist({ rows: [...state.rows.filter(r => !ids.has(r.id)), ...result] }, account);
  scheduleStudySync(account);
  return result;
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
          const row = JSON.parse(await blob.text()) as StudyRow;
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
