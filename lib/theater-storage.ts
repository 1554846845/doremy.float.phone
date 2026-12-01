// lib/theater-storage.ts
// 「小剧场」数据层：平行世界短篇的存档、章节与可复用梗库。
// 存 KV（AiPhoneKvDB）：单篇只有几 KB 正文，KV 足够；索引与正文分开，列表页不必读全文。

import { kvGet, kvSet } from "./kv-db";

export type TheaterTone = "warm" | "sweet" | "angst" | "auto";
export type TheaterStyle = "auto" | "restrained" | "delicate" | "cinematic" | "custom";
export type TheaterFormat = "text" | "html";
export type TheaterPerson = "auto" | "third" | "first_char" | "first_user";

export type TheaterChapter = {
    id: string;
    index: number;
    title: string;
    content: string;
    createdAt: string;
    updatedAt: string;
    continuedFrom?: string;
    /** 这一幕额外补的梗（续写时用户临时写的）。 */
    premise?: string;
    /** 生成被中断时保留的半截正文，阅读页会提示可续写。 */
    interrupted?: boolean;
    /** 这一幕是 HTML 卡片排版而不是纯文本。 */
    html?: boolean;
    /** 这一幕的剧情提要，供后续幕次防止重复与混乱。 */
    summary?: string;
};

export type TheaterRecord = {
    id: string;
    characterId: string;
    characterName: string;
    title: string;
    premise: string;
    tone: TheaterTone;
    person: TheaterPerson;
    style: TheaterStyle;
    format: TheaterFormat;
    /** 自定义文风原文（style=custom 时注入提示词）。 */
    customStyleText?: string;
    memoryLinked: boolean;
    chapters: TheaterChapter[];
    createdAt: string;
    updatedAt: string;
};

export type TheaterSummary = {
    id: string;
    characterId: string;
    characterName: string;
    title: string;
    tone: TheaterTone;
    chapterCount: number;
    updatedAt: string;
    lastPreview: string;
};

export type TheaterReaderPrefs = {
    fontSize: number;
    family: "serif" | "sans" | "system";
    lineHeight: number;
    color: string;
    paper: string;
};

const PREFS_KEY = "ai_phone_theater_prefs_v1";

export const DEFAULT_THEATER_READER_PREFS: TheaterReaderPrefs = {
    fontSize: 17,
    family: "serif",
    lineHeight: 2,
    color: "#211f1c",
    paper: "#f7f3ec",
};

export function loadTheaterReaderPrefs(): TheaterReaderPrefs {
    const raw = parseJson<Partial<TheaterReaderPrefs> | null>(kvGet(PREFS_KEY), null);
    if (!raw) return { ...DEFAULT_THEATER_READER_PREFS };
    const fontSize = Number(raw.fontSize);
    const lineHeight = Number(raw.lineHeight);
    const family = raw.family === "sans" || raw.family === "system" || raw.family === "serif" ? raw.family : "serif";
    const color = typeof raw.color === "string" && /^#[0-9a-fA-F]{6}$/.test(raw.color) ? raw.color : DEFAULT_THEATER_READER_PREFS.color;
    const paper = typeof raw.paper === "string" && /^#[0-9a-fA-F]{6}$/.test(raw.paper) ? raw.paper : DEFAULT_THEATER_READER_PREFS.paper;
    return {
        fontSize: Number.isFinite(fontSize) ? Math.max(13, Math.min(24, Math.round(fontSize))) : DEFAULT_THEATER_READER_PREFS.fontSize,
        lineHeight: Number.isFinite(lineHeight) ? Math.max(1.5, Math.min(2.6, lineHeight)) : DEFAULT_THEATER_READER_PREFS.lineHeight,
        family,
        color,
        paper,
    };
}

export function saveTheaterReaderPrefs(prefs: TheaterReaderPrefs): void {
    kvSet(PREFS_KEY, JSON.stringify(prefs));
}
const INDEX_KEY = "ai_phone_theater_index_v1";
const ITEM_PREFIX = "ai_phone_theater_item_v1:";
const PROMPT_LIBRARY_KEY = "ai_phone_theater_prompts_v1";

export const THEATER_TONE_LABELS: Record<TheaterTone, string> = {
    warm: "温馨",
    sweet: "甜",
    angst: "虐",
    auto: "随它",
};

export const THEATER_STYLE_LABELS: Record<TheaterStyle, string> = {
    auto: "随梗",
    restrained: "克制",
    delicate: "细腻",
    cinematic: "电影感",
    custom: "自定义",
};

export const THEATER_PERSON_LABELS: Record<TheaterPerson, string> = {
    auto: "随梗",
    third: "第三人称",
    first_char: "第一人称·他",
    first_user: "第一人称·你",
};

function makeId(prefix: string): string {
    try {
        if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
            return `${prefix}_${crypto.randomUUID()}`;
        }
    } catch { /* ignore */ }
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function parseJson<T>(raw: string | null, fallback: T): T {
    if (!raw) return fallback;
    try {
        return JSON.parse(raw) as T;
    } catch {
        return fallback;
    }
}

export function loadTheaterIndex(): TheaterSummary[] {
    const list = parseJson<TheaterSummary[]>(kvGet(INDEX_KEY), []);
    if (!Array.isArray(list)) return [];
    return list
        .filter((item) => item && typeof item.id === "string")
        .sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)));
}

function saveTheaterIndex(list: TheaterSummary[]): void {
    kvSet(INDEX_KEY, JSON.stringify(list));
}

export function loadTheaterRecord(id: string): TheaterRecord | null {
    const record = parseJson<TheaterRecord | null>(kvGet(`${ITEM_PREFIX}${id}`), null);
    if (!record || !record.id) return null;
    if (!Array.isArray(record.chapters)) record.chapters = [];
    if (!record.style) record.style = "auto";
    if (!record.format) record.format = "text";
    return record;
}

export function saveTheaterRecord(record: TheaterRecord): TheaterRecord {
    const updatedAt = new Date().toISOString();
    const next: TheaterRecord = {
        ...record,
        updatedAt,
        chapters: record.chapters.map((chapter, index) => ({ ...chapter, index })),
    };
    kvSet(`${ITEM_PREFIX}${next.id}`, JSON.stringify(next));

    const lastChapter = next.chapters[next.chapters.length - 1];
    const summary: TheaterSummary = {
        id: next.id,
        characterId: next.characterId,
        characterName: next.characterName,
        title: next.title,
        tone: next.tone,
        chapterCount: next.chapters.length,
        updatedAt,
        lastPreview: (lastChapter?.content || next.premise || "").replace(/\s+/g, " ").slice(0, 60),
    };
    const index = loadTheaterIndex().filter((item) => item.id !== next.id);
    saveTheaterIndex([summary, ...index]);
    return next;
}

export function deleteTheaterRecord(id: string): void {
    try { kvSet(`${ITEM_PREFIX}${id}`, ""); } catch { /* ignore */ }
    saveTheaterIndex(loadTheaterIndex().filter((item) => item.id !== id));
}

export function createTheaterRecord(input: {
    characterId: string;
    characterName: string;
    premise: string;
    tone: TheaterTone;
    person: TheaterPerson;
    style: TheaterStyle;
    format: TheaterFormat;
    /** 自定义文风原文（style=custom 时注入提示词）。 */
    customStyleText?: string;
    memoryLinked: boolean;
    title?: string;
}): TheaterRecord {
    const now = new Date().toISOString();
    const title = (input.title || input.premise || "无题小剧场").replace(/\s+/g, " ").trim().slice(0, 24) || "无题小剧场";
    return {
        id: makeId("theater"),
        characterId: input.characterId,
        characterName: input.characterName,
        title,
        premise: input.premise,
        tone: input.tone,
        person: input.person,
        style: input.style || "auto",
        format: input.format || "text",
        customStyleText: (input.customStyleText || "").trim().slice(0, 12000) || undefined,
        memoryLinked: input.memoryLinked,
        chapters: [],
        createdAt: now,
        updatedAt: now,
    };
}

export function appendTheaterChapter(
    record: TheaterRecord,
    content: string,
    options?: { title?: string; continuedFrom?: string; premise?: string; interrupted?: boolean; html?: boolean; summary?: string },
): TheaterRecord {
    const now = new Date().toISOString();
    const chapter: TheaterChapter = {
        id: makeId("chapter"),
        index: record.chapters.length,
        title: options?.title || `第 ${record.chapters.length + 1} 幕`,
        content,
        createdAt: now,
        updatedAt: now,
        continuedFrom: options?.continuedFrom,
        premise: options?.premise,
        interrupted: options?.interrupted,
        html: options?.html,
        summary: options?.summary,
    };
    return saveTheaterRecord({ ...record, chapters: [...record.chapters, chapter] });
}

export function updateTheaterChapter(
    record: TheaterRecord,
    chapterId: string,
    content: string,
): TheaterRecord {
    const chapters = record.chapters.map((chapter) => chapter.id === chapterId
        ? { ...chapter, content, updatedAt: new Date().toISOString() }
        : chapter);
    return saveTheaterRecord({ ...record, chapters });
}

export function replaceTheaterChapter(
    record: TheaterRecord,
    chapterId: string,
    content: string,
    options?: { interrupted?: boolean; html?: boolean },
): TheaterRecord {
    const chapters = record.chapters.map((chapter) => chapter.id === chapterId
        ? {
            ...chapter,
            content,
            updatedAt: new Date().toISOString(),
            interrupted: options?.interrupted,
            html: options?.html ?? chapter.html,
        }
        : chapter);
    return saveTheaterRecord({ ...record, chapters });
}

export function updateTheaterChapterSummary(record: TheaterRecord, chapterId: string, summary: string): TheaterRecord {
    const value = summary.replace(/\s+/g, " ").trim().slice(0, 600);
    if (!value) return record;
    const chapters = record.chapters.map((chapter) => chapter.id === chapterId
        ? { ...chapter, summary: value }
        : chapter);
    return saveTheaterRecord({ ...record, chapters });
}

export function deleteTheaterChapter(record: TheaterRecord, chapterId: string): TheaterRecord {
    const chapters = record.chapters
        .filter((chapter) => chapter.id !== chapterId)
        .map((chapter, index) => ({ ...chapter, index }));
    return saveTheaterRecord({ ...record, chapters });
}

/** 统计正文字数：HTML 会先剥掉标签，空白不计。 */
export function countTheaterChars(text: string): number {
    return String(text || "")
        .replace(/<style[\s\S]*?<\/style>/gi, "")
        .replace(/<[^>]*>/g, "")
        .replace(/\s/g, "")
        .length;
}

export function updateTheaterTitle(record: TheaterRecord, title: string): TheaterRecord {    const value = title.replace(/\s+/g, " ").trim().slice(0, 24);
    if (!value || value === record.title) return record;
    return saveTheaterRecord({ ...record, title: value });
}

// ── 可复用梗库 ─────────────────────────────────────────
export function loadTheaterPromptLibrary(): string[] {
    const list = parseJson<string[]>(kvGet(PROMPT_LIBRARY_KEY), []);
    return Array.isArray(list) ? list.filter((item) => typeof item === "string" && item.trim()).slice(0, 40) : [];
}

export function saveTheaterPromptLibrary(list: string[]): void {
    const unique = Array.from(new Set(list.map((item) => item.trim()).filter(Boolean))).slice(0, 40);
    kvSet(PROMPT_LIBRARY_KEY, JSON.stringify(unique));
}

export function addTheaterPromptToLibrary(text: string): string[] {
    const value = text.trim();
    if (!value) return loadTheaterPromptLibrary();
    const next = [value, ...loadTheaterPromptLibrary().filter((item) => item !== value)];
    saveTheaterPromptLibrary(next);
    return next;
}
