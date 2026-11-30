// lib/chat-context-settings.ts
// 私聊上下文 / 记忆注入的全局设置。默认 0 = 不额外限制，保持旧行为。

import { kvGet, kvSet } from "./kv-db";

export type ChatContextSettings = {
    /** 每次请求最多带多少条历史消息；0 = 全部。 */
    maxHistoryMessages: number;
    /** 每次请求最多注入多少条长期记忆；0 = 不限制（仍受 token 预算约束）。 */
    maxInjectedMemories: number;
};

const KEY = "ai_phone_chat_context_settings_v1";

export const DEFAULT_CHAT_CONTEXT_SETTINGS: ChatContextSettings = {
    maxHistoryMessages: 0,
    maxInjectedMemories: 0,
};

function clamp(value: unknown, min: number, max: number, fallback: number): number {
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    return Math.max(min, Math.min(max, Math.round(num)));
}

export function loadChatContextSettings(): ChatContextSettings {
    let raw: Partial<ChatContextSettings> | null = null;
    try {
        raw = JSON.parse(kvGet(KEY) || "null");
    } catch {
        raw = null;
    }
    return {
        maxHistoryMessages: clamp(raw?.maxHistoryMessages, 0, 1000, DEFAULT_CHAT_CONTEXT_SETTINGS.maxHistoryMessages),
        maxInjectedMemories: clamp(raw?.maxInjectedMemories, 0, 200, DEFAULT_CHAT_CONTEXT_SETTINGS.maxInjectedMemories),
    };
}

export function saveChatContextSettings(settings: ChatContextSettings): void {
    kvSet(KEY, JSON.stringify({
        maxHistoryMessages: clamp(settings.maxHistoryMessages, 0, 1000, 0),
        maxInjectedMemories: clamp(settings.maxInjectedMemories, 0, 200, 0),
    }));
}

/** 只保留最近 N 条历史；0 或 N 大于总数时原样返回。 */
export function trimHistoryForPrompt<T>(history: T[], maxHistoryMessages: number): T[] {
    if (!maxHistoryMessages || maxHistoryMessages <= 0 || history.length <= maxHistoryMessages) return history;
    return history.slice(history.length - maxHistoryMessages);
}
