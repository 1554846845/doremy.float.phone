// lib/game-memory/storage.ts
// 独立数据库：ai_phone_game_memory_v1。
// 这里只存“游戏里发生的事”，默认不进主记忆库、不进私聊提示词。

import { openIndexedDbAtLeast } from "@/lib/idb-open";
import {
    GAME_MEMORY_MAX_CONTENT,
    GAME_MEMORY_PREFIX,
    gameMemoryCategoryLabel,
    type GameMemoryCategory,
    type GameMemoryDraft,
    type GameMemoryEntry,
} from "./types";
import {
    deleteVaultEntry,
    listVaultEntries,
    saveVaultEntry,
} from "@/lib/memory-vault/storage";
import type { MemoryVaultEntry } from "@/lib/memory-vault/types";

const DB_NAME = "ai_phone_game_memory_v1";
const DB_VERSION = 2;
const STORE = "entries";
const DIALOGUE_STORE = "dialogue";
const RECALL_STORE = "recall_turns";

export type GameDialogue = { id: string; characterId: string; game: string; who: string; playerText: string; reply: string; at: string };

function hasBrowserApi(): boolean {
    return typeof window !== "undefined" && typeof indexedDB !== "undefined";
}

function runRequest<T>(request: IDBRequest<T>): Promise<T> {
    return new Promise((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("IndexedDB 操作失败"));
    });
}

async function openDb(): Promise<IDBDatabase | null> {
    if (!hasBrowserApi()) return null;
    try {
        return await openIndexedDbAtLeast(DB_NAME, DB_VERSION, (db) => {
            if (!db.objectStoreNames.contains(STORE)) {
                const store = db.createObjectStore(STORE, { keyPath: "id" });
                store.createIndex("by_character", "characterId", { unique: false });
                store.createIndex("by_character_created", ["characterId", "createdAt"], { unique: false });
            }
            if (!db.objectStoreNames.contains(DIALOGUE_STORE)) {
                const store = db.createObjectStore(DIALOGUE_STORE, { keyPath: "id" });
                store.createIndex("by_character_game_at", ["characterId", "game", "at"], { unique: false });
            }
            if (!db.objectStoreNames.contains(RECALL_STORE)) db.createObjectStore(RECALL_STORE, { keyPath: "id" });
        });
    } catch (error) {
        console.warn("[game-memory] 打开数据库失败", error);
        return null;
    }
}

export async function markGameRecallTurn(characterId: string, messageId: string): Promise<void> {
    if (!characterId || !messageId) return;
    const db = await openDb();
    if (!db) return;
    try {
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(RECALL_STORE, "readwrite");
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error ?? new Error("记录游戏回忆标记失败"));
            tx.objectStore(RECALL_STORE).put({id: `${characterId}:${messageId}`, characterId, messageId});
        });
    } finally { db.close(); }
}

export async function listGameRecallTurnIds(characterId: string): Promise<Set<string>> {
    const db = await openDb();
    if (!db) return new Set();
    try {
        const rows = await runRequest<Array<{characterId: string; messageId: string}>>(db.transaction(RECALL_STORE, "readonly").objectStore(RECALL_STORE).getAll());
        return new Set(rows.filter(row => row.characterId === characterId).map(row => row.messageId));
    } finally { db.close(); }
}

export async function saveGameDialogue(row: GameDialogue): Promise<GameDialogue> {
    if (!row.id || !row.characterId || !row.game || (!row.playerText && !row.reply)) throw new Error("游戏对话缺少必要字段。");
    const db = await openDb();
    if (!db) throw new Error("当前环境无法保存游戏对话。");
    try {
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(DIALOGUE_STORE, "readwrite");
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error ?? new Error("保存游戏对话失败"));
            tx.objectStore(DIALOGUE_STORE).put(row);
        });
        return row;
    } finally { db.close(); }
}

export async function listGameDialogue(characterId: string, game?: string): Promise<GameDialogue[]> {
    const db = await openDb();
    if (!db) return [];
    try {
        const rows = await runRequest<GameDialogue[]>(db.transaction(DIALOGUE_STORE, "readonly").objectStore(DIALOGUE_STORE).getAll());
        return rows.filter(row => row.characterId === characterId && (!game || row.game === game))
            .sort((a, b) => a.at.localeCompare(b.at));
    } finally { db.close(); }
}

function makeId(): string {
    try {
        if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
            return `gm_${crypto.randomUUID()}`;
        }
    } catch { /* ignore */ }
    return `gm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function normalizeContent(content: string): string {
    const trimmed = String(content ?? "").trim().slice(0, GAME_MEMORY_MAX_CONTENT);
    if (!trimmed) throw new Error("游戏记忆内容不能为空");
    return trimmed.startsWith(GAME_MEMORY_PREFIX) ? trimmed : `${GAME_MEMORY_PREFIX}${trimmed}`;
}

export function normalizeGameMemory(draft: GameMemoryDraft): GameMemoryEntry {
    const now = new Date().toISOString();
    const weight = Number.isFinite(draft.weight) ? Math.round(draft.weight as number) : 60;
    return {
        id: draft.id || makeId(),
        characterId: String(draft.characterId ?? "").trim(),
        category: draft.category,
        content: normalizeContent(draft.content),
        weight: Math.max(0, Math.min(100, weight)),
        pinned: draft.pinned === true,
        createdAt: now,
        updatedAt: now,
        game: "terraria",
    };
}

export async function listGameMemories(characterId?: string): Promise<GameMemoryEntry[]> {
    const db = await openDb();
    if (!db) return [];
    try {
        const all = await runRequest<GameMemoryEntry[]>(
            db.transaction(STORE, "readonly").objectStore(STORE).getAll(),
        );
        const filtered = characterId
            ? all.filter((entry) => entry.characterId === characterId)
            : all;
        return filtered.sort((left, right) => {
            if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
            if (right.weight !== left.weight) return right.weight - left.weight;
            return right.createdAt.localeCompare(left.createdAt);
        });
    } catch (error) {
        console.warn("[game-memory] 读取失败", error);
        return [];
    } finally {
        db.close();
    }
}

export async function saveGameMemory(draft: GameMemoryDraft): Promise<GameMemoryEntry> {
    const entry = normalizeGameMemory(draft);
    if (!entry.characterId) throw new Error("游戏记忆必须绑定角色");
    const db = await openDb();
    if (!db) throw new Error("当前环境无法使用 IndexedDB，游戏记忆不可用。");
    try {
        if (draft.id) {
            const existing = await runRequest<GameMemoryEntry | undefined>(
                db.transaction(STORE, "readonly").objectStore(STORE).get(draft.id),
            );
            if (existing) entry.createdAt = existing.createdAt;
        }
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE, "readwrite");
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error ?? new Error("写入失败"));
            tx.objectStore(STORE).put(entry);
        });
        return entry;
    } finally {
        db.close();
    }
}

export async function deleteGameMemory(id: string): Promise<void> {
    const db = await openDb();
    if (!db) return;
    try {
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE, "readwrite");
            tx.oncomplete = () => resolve();
            tx.onerror = () => reject(tx.error ?? new Error("删除失败"));
            tx.objectStore(STORE).delete(id);
        });
    } finally {
        db.close();
    }
}

function toVaultCategory(category: GameMemoryCategory): MemoryVaultEntry["category"] {
    return category;
}

function findImportedCopy(entry: GameMemoryEntry, vault: MemoryVaultEntry[]): MemoryVaultEntry | undefined {
    return vault.find((item) => item.metadata?.gameMemoryId === entry.id);
}

/** 把一条游戏记忆复制进主记忆库；已导入则更新原副本，不会产生第二条。 */
export async function importGameMemory(id: string): Promise<MemoryVaultEntry> {
    const entries = await listGameMemories();
    const entry = entries.find((item) => item.id === id);
    if (!entry) throw new Error("这条游戏记忆不存在");
    const vault = await listVaultEntries(entry.characterId);
    const existing = findImportedCopy(entry, vault);
    return saveVaultEntry({
        id: existing?.id,
        characterId: entry.characterId,
        category: toVaultCategory(entry.category),
        content: entry.content,
        weight: entry.weight,
        pinned: entry.pinned,
        source: "terraria",
        metadata: {
            gameMemoryId: entry.id,
            game: "terraria",
            gameCategory: entry.category,
            gameCategoryLabel: gameMemoryCategoryLabel(entry.category),
        },
    });
}

/** 取消导入：只删主记忆库里的副本，游戏库原件保留。 */
export async function unimportGameMemory(id: string, characterId?: string): Promise<number> {
    const vault = await listVaultEntries(characterId);
    const copies = vault.filter((item) => item.metadata?.gameMemoryId === id);
    for (const copy of copies) await deleteVaultEntry(copy.id);
    return copies.length;
}

export async function isGameMemoryImported(entry: GameMemoryEntry): Promise<boolean> {
    const vault = await listVaultEntries(entry.characterId);
    return Boolean(findImportedCopy(entry, vault));
}

export async function countGameMemories(characterId: string): Promise<number> {
    const entries = await listGameMemories(characterId);
    return entries.length;
}
