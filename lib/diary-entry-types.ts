import type { MusicTrack } from "./music-storage";
export type DiaryEntryTrigger = "manual" | "timer";

export type DiaryEntryTodoItem = {
  text: string;
  done: boolean;
};

export type DiaryEntryBlock =
  | { type: "paragraph"; text: string }
  | { type: "quote"; text: string }
  | { type: "correction"; text: string; replacement?: string }
  | { type: "todo"; title?: string; items: DiaryEntryTodoItem[] }
  | { type: "image"; caption?: string; description: string };

export type DiaryEntryRevision = {
  title: string;
  dateLabel: string;
  mood: string;
  weather: string;
  tags: string[];
  body: string;
  blocks: DiaryEntryBlock[];
  savedAt: string;
};

export type DiaryAnnotation = { id: string; author: "user" | "character"; content: string; quote?: string; createdAt: string };

export type DiaryEntry = {
  annotations?: DiaryAnnotation[];
  music?: MusicTrack;
  id: string;
  characterId: string;
  characterName: string;
  title: string;
  dateLabel: string;
  mood: string;
  weather: string;
  tags: string[];
  body: string;
  blocks: DiaryEntryBlock[];
  trigger: DiaryEntryTrigger;
  createdAt: string;
  updatedAt: string;
  /** User-curated state; optional for backwards compatibility with existing entries. */
  isFavorite?: boolean;
  /** Previous content snapshots, newest last. */
  revisionHistory?: DiaryEntryRevision[];
};

export type DiaryEntryInput = {
  music?: MusicTrack;
  characterId: string;
  characterName: string;
  title: string;
  dateLabel?: string;
  mood?: string;
  weather?: string;
  tags?: string[];
  body: string;
  blocks: DiaryEntryBlock[];
  trigger?: DiaryEntryTrigger;
};

export type DiaryEntryTimerSettings = {
  enabled: boolean;
  mode?: "interval" | "daily";
  dailyTime?: string;
  intervalHours: number;
  characterIds: string[];
  lastRunAtByCharacter: Record<string, string>;
};

export const DEFAULT_DIARY_ENTRY_TIMER_SETTINGS: DiaryEntryTimerSettings = {
  enabled: false,
  mode: "interval",
  dailyTime: "23:00",
  intervalHours: 24,
  characterIds: [],
  lastRunAtByCharacter: {},
};
