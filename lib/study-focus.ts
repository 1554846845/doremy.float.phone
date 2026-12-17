import { uuid } from "@/lib/uuid";
import { kvGet, kvSetAsync, kvRemove, registerDynamicPrefix } from "./kv-db";
import { loadActiveAccountId } from "./account-client";
import { manageStudyTask, studyDay, type StudyRow } from "./study-plan";

export const STUDY_FOCUS_CHANGED = "study-focus-changed";
const changed = () => { if (typeof window !== "undefined") window.dispatchEvent(new Event(STUDY_FOCUS_CHANGED)); };
const PREFIX = "ai_phone_study_focus_v1:";
registerDynamicPrefix(PREFIX);
export type StudyFocusMode = "countdown" | "stopwatch";
export type StudyFocus = { id: string; account: string; taskId: string; title: string; startedAt: number; minutes: number; mode?: StudyFocusMode; stoppedAt?: number; category?: string; color?: string; characterId?: string; characterName?: string; encouragement?: string };
const key = (account: string) => PREFIX + encodeURIComponent(account);
export function loadStudyFocus(): StudyFocus | null {
  const account = loadActiveAccountId();
  try {
    const value = JSON.parse(kvGet(key(account)) || "null") as StudyFocus | null;
    return value && value.account === account && value.id && Number.isFinite(value.startedAt) && value.minutes > 0 && value.minutes <= 720 ? { ...value, mode: value.mode === "stopwatch" ? "stopwatch" : "countdown" } : null;
  } catch { return null; }
}
export async function startStudyFocus(task: StudyRow, options: Partial<Pick<StudyFocus, "mode" | "minutes" | "characterId" | "characterName" | "encouragement">> = {}): Promise<StudyFocus> {
  const existing = loadStudyFocus(); if (existing) return existing;
  const minutes = options.minutes ?? (task.expectedMinutes || 25);
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 720) throw new Error("自定义专注时间应为1～720分钟");
  const account = loadActiveAccountId();
  const focus: StudyFocus = { id: uuid(), account, taskId: task.id, title: task.title, startedAt: Date.now(), minutes, mode: options.mode === "stopwatch" ? "stopwatch" : "countdown", category: task.category, color: task.color, characterId: options.characterId, characterName: options.characterName || task.noteAuthor || "", encouragement: options.encouragement ?? task.note };
  await kvSetAsync(key(account), JSON.stringify(focus)); changed(); return focus;
}
export async function changeStudyFocusMode(focus: StudyFocus, mode: StudyFocusMode, minutes = focus.minutes): Promise<StudyFocus> {
  if (loadActiveAccountId() !== focus.account || loadStudyFocus()?.id !== focus.id) throw new Error("专注记录已切换");
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 720) throw new Error("自定义专注时间应为1～720分钟");
  if (loadStudyFocus()?.stoppedAt) throw new Error("本段专注已结束，请先保存记录");
  if (mode === "countdown" && studyFocusElapsed(focus) > minutes) throw new Error("已专注时间超过这个时长，请选择更长倒计时或继续正计时");
  const next = { ...focus, mode, minutes }; await kvSetAsync(key(focus.account), JSON.stringify(next)); changed(); return next;
}
export function studyFocusElapsed(focus: StudyFocus, now = Date.now()): number {
  const elapsed = Math.max(0, ((focus.stoppedAt ?? now) - focus.startedAt) / 60000);
  return focus.mode === "stopwatch" ? elapsed : Math.min(focus.minutes, elapsed);
}
const finishing = new Map<string, Promise<number>>();
export async function finishStudyFocus(focus: StudyFocus): Promise<number> {
  const pending = finishing.get(focus.id); if (pending) return pending;
  const job = (async () => {
    if (loadActiveAccountId() !== focus.account || loadStudyFocus()?.id !== focus.id) throw new Error("专注记录已切换，请重新打开学习计划");
    const current = loadStudyFocus()!;
    const stopped = { ...current, stoppedAt: current.stoppedAt ?? Date.now() };
    await kvSetAsync(key(focus.account), JSON.stringify(stopped));
    const minutes = studyFocusElapsed(stopped);
    const end = focus.startedAt + minutes * 60000;
    let cursor = focus.startedAt, part = 0;
    while (cursor < end) {
      const midnight = new Date(cursor); midnight.setHours(24, 0, 0, 0);
      const until = Math.min(end, midnight.getTime(), cursor + 720 * 60000);
      const amount = Math.round((until - cursor) / 60000 * 100) / 100;
      if (loadActiveAccountId() !== focus.account) throw new Error("账号已切换，记录保留待下次恢复");
      if (amount > 0) await manageStudyTask({ action: "focus", id: focus.taskId, minutes: amount, focusId: part === 0 ? focus.id : `${focus.id}:${part}`, focusDay: studyDay(new Date(cursor)), focusTitle: focus.title, focusCategory: focus.category, focusColor: focus.color }, "", focus.account);
      cursor = until; part++;
    }
    kvRemove(key(focus.account)); changed(); return Math.round(minutes * 100) / 100;
  })();
  finishing.set(focus.id, job);
  try { return await job; } finally { finishing.delete(focus.id); }
}
