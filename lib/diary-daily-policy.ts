import type { DiaryEntry } from "./diary-entry-types";

export function localDiaryDay(value: string | number | Date): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "";
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/** Use the creation timestamp, never the editable label/update timestamp. */
export function hasDiaryForDay(entries: DiaryEntry[], characterId: string, now = Date.now()): boolean {
  const today = localDiaryDay(now);
  return entries.some(entry => entry.characterId === characterId && localDiaryDay(entry.createdAt) === today);
}

export function diaryAttemptIsDue(lastAttempt: string | undefined, intervalHours: number, catchUp: boolean, now = Date.now()): boolean {
  const last = lastAttempt ? new Date(lastAttempt).getTime() : 0;
  if (!last || !Number.isFinite(last)) return true;
  // Opening the app catches up a missing new-day letter, even before 24 hours.
  if (catchUp && localDiaryDay(last) !== localDiaryDay(now)) return true;
  // Failed requests never form a per-minute retry loop, including on re-entry.
  const retryMs = Math.max(1, intervalHours) * 3_600_000;
  return now - last >= retryMs;
}
