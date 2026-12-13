import { kvGet, kvSetAsync, kvRemove, registerDynamicPrefix } from "./kv-db";
import { loadActiveAccountId } from "./account-client";
import { manageStudyTask, type StudyRow } from "./study-plan";

const PREFIX = "ai_phone_study_focus_v1:";
registerDynamicPrefix(PREFIX);
export type StudyFocus = { id: string; account: string; taskId: string; title: string; startedAt: number; minutes: number };
const key = (account: string) => PREFIX + encodeURIComponent(account);
export function loadStudyFocus(): StudyFocus | null {
  const account = loadActiveAccountId();
  try {
    const value = JSON.parse(kvGet(key(account)) || "null") as StudyFocus | null;
    return value && value.account === account && value.id && Number.isFinite(value.startedAt) && value.minutes > 0 && value.minutes <= 720 ? value : null;
  } catch { return null; }
}
export async function startStudyFocus(task: StudyRow): Promise<StudyFocus> {
  const existing = loadStudyFocus();
  if (existing) return existing;
  const account = loadActiveAccountId();
  const focus = { id: crypto.randomUUID(), account, taskId: task.id, title: task.title, startedAt: Date.now(), minutes: task.expectedMinutes || 25 };
  await kvSetAsync(key(account), JSON.stringify(focus));
  return focus;
}
export async function finishStudyFocus(focus: StudyFocus): Promise<number> {
  if (loadActiveAccountId() !== focus.account || loadStudyFocus()?.id !== focus.id) throw new Error("专注记录已切换，请重新打开学习计划");
  const minutes = Math.round(Math.min(focus.minutes, Math.max(0, (Date.now() - focus.startedAt) / 60000)) * 100) / 100;
  if (minutes > 0) await manageStudyTask({ action: "focus", id: focus.taskId, minutes, focusId: focus.id }, "", focus.account);
  kvRemove(key(focus.account));
  return minutes;
}
