import { bgSetInterval } from "./bg-timer";
import { loadCharacters } from "./character-storage";
import type { Character } from "./character-types";
import { generateDiaryEntryForCharacter } from "./diary-entry-engine";
import {
  createDiaryEntry,
  loadDiaryEntries,
  loadDiaryEntryTimerSettings,
  saveDiaryEntryTimerSettings,
} from "./diary-entry-storage";
import type { DiaryEntryTimerSettings } from "./diary-entry-types";
import { isDiaryGenerating } from "./diary-generating-tracker";
import { hasDiaryForDay, diaryAttemptIsDue } from "./diary-daily-policy";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "./settings-storage";

const CHECK_INTERVAL_MS = 60_000;

export const DIARY_ENTRIES_UPDATED_EVENT = "diary-entries-updated";
export const DIARY_ENTRY_TIMER_SETTINGS_UPDATED_EVENT = "diary-entry-timer-settings-updated";

let stopInterval: (() => void) | null = null;
let running = false;

function dispatchEntriesUpdated(createdCount: number, failedCount: number): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(DIARY_ENTRIES_UPDATED_EVENT, {
    detail: { source: "timer", createdCount, failedCount },
  }));
}

function resolveTimerTargets(settings: DiaryEntryTimerSettings, characters: Character[]): Character[] {
  const scheduledIds = settings.characterIds.length > 0
    ? settings.characterIds
    : characters.map(character => character.id);
  const uniqueIds = Array.from(new Set(scheduledIds.filter(Boolean)));
  return uniqueIds
    .map(characterId => characters.find(character => character.id === characterId))
    .filter(Boolean) as Character[];
}

function getDueTargets(settings: DiaryEntryTimerSettings, catchUp: boolean): Character[] {
  if (!settings.enabled) return [];
  const characters = loadCharacters();
  const targets = resolveTimerTargets(settings, characters);
  if (targets.length === 0) return [];

  const now = Date.now();
  const entries = loadDiaryEntries();
  const bindings = loadBindingConfig();
  const configs = loadApiConfigs();
  return targets.filter(character => {
    if (isDiaryGenerating(character.id) || hasDiaryForDay(entries, character.id, now)) return false;
    const slot = resolveBinding(bindings, character.id, "diary");
    if (!configs.some(config => config.id === slot.apiConfigId)) return false;
    const last = settings.lastRunAtByCharacter[character.id];
    return diaryAttemptIsDue(last, settings.intervalHours, catchUp, now);
  });
}

function stampAttemptedCharacters(characterIds: string[], stamp: string): void {
  if (characterIds.length === 0) return;
  const latest = loadDiaryEntryTimerSettings();
  saveDiaryEntryTimerSettings({
    ...latest,
    lastRunAtByCharacter: {
      ...latest.lastRunAtByCharacter,
      ...Object.fromEntries(characterIds.map(characterId => [characterId, stamp])),
    },
  });
}

export async function runDiaryEntryTimerCheck(options: { catchUp?: boolean } = {}): Promise<void> {
  if (typeof window === "undefined" || running) return;

  const settings = loadDiaryEntryTimerSettings();
  const dueTargets = getDueTargets(settings, Boolean(options.catchUp));
  if (dueTargets.length === 0) return;

  running = true;
  let createdCount = 0;
  const failedNames: string[] = [];

  try {
    for (const character of dueTargets) {
      if (!loadDiaryEntryTimerSettings().enabled) break;
      // Recheck after each awaited generation; a manual write may have finished.
      if (isDiaryGenerating(character.id) || hasDiaryForDay(loadDiaryEntries(), character.id)) continue;
      stampAttemptedCharacters([character.id], new Date().toISOString());
      try {
        const draft = await generateDiaryEntryForCharacter(character.id, loadDiaryEntries(), "timer");
        if (hasDiaryForDay(loadDiaryEntries(), character.id)) continue;
        createDiaryEntry({
          characterId: character.id,
          characterName: character.name,
          title: draft.title,
          mood: draft.mood,
          weather: draft.weather,
          tags: draft.tags,
          body: draft.body,
          blocks: draft.blocks,
          trigger: "timer",
        });
        createdCount += 1;
      } catch (error) {
        failedNames.push(character.name);
        console.warn("[DiaryEntryTimer] failed to generate diary entry:", character.name, error);
      }
    }

    if (createdCount > 0 || failedNames.length > 0) {
      dispatchEntriesUpdated(createdCount, failedNames.length);
    }
  } finally {
    running = false;
  }
}

function handleVisibilityChange(): void {
  if (typeof document === "undefined" || document.visibilityState !== "visible") return;
  void runDiaryEntryTimerCheck({ catchUp: true });
}

function handleSettingsUpdated(): void {
  void runDiaryEntryTimerCheck({ catchUp: true });
}

export function startDiaryEntryTimerService(): void {
  if (typeof window === "undefined" || stopInterval) return;
  stopInterval = bgSetInterval(() => {
    void runDiaryEntryTimerCheck();
  }, CHECK_INTERVAL_MS);
  document.addEventListener("visibilitychange", handleVisibilityChange);
  window.addEventListener(DIARY_ENTRY_TIMER_SETTINGS_UPDATED_EVENT, handleSettingsUpdated);
  void runDiaryEntryTimerCheck({ catchUp: true });
}

export function stopDiaryEntryTimerService(): void {
  if (stopInterval) {
    stopInterval();
    stopInterval = null;
  }
  if (typeof window === "undefined") return;
  document.removeEventListener("visibilitychange", handleVisibilityChange);
  window.removeEventListener(DIARY_ENTRY_TIMER_SETTINGS_UPDATED_EVENT, handleSettingsUpdated);
}
