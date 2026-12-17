import { loadActiveAccountId } from "./account-client";
import { kvGet, kvSet } from "./kv-db";
import { loadChatMessages, isReadingDiscussMessage } from "./chat-storage";
import { favoriteKey, isEntry, mergeEntries, snapshot, visibleFavorites, type Collector, type Entry } from "./message-favorites";

export const FAVORITES_CHANGED = "message-favorites-changed";
const pending = new Map<string, Promise<boolean>>();

function storageKey(id: string) {
    return "ai_phone_message_favorites_v1_" + JSON.stringify([loadActiveAccountId(), id]);
}

function read(key: string): Entry[] {
    const rows = JSON.parse(kvGet(key) || "[]");
    return Array.isArray(rows) ? rows.filter(isEntry) : [];
}

function write(key: string, rows: Entry[]) {
    const value = JSON.stringify(rows);
    if (value === kvGet(key)) return;
    kvSet(key, value);
    window.dispatchEvent(new Event(FAVORITES_CHANGED));
}

export function favoritesFor(id: string) {
    return visibleFavorites(read(storageKey(id)));
}

export function syncFavorites(characterId: string): Promise<boolean> {
    const key = storageKey(characterId);
    const accountId = loadActiveAccountId();
    if (!accountId || !characterId) return Promise.resolve(false);
    const running = pending.get(key);
    if (running) return running;
    const task = (async () => {
        // If a local edit races the response, merge it and send another round.
        while (accountId === loadActiveAccountId()) {
            const rows = read(key);
            const response = await fetch("/api/message-favorites", {
                method: "POST", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ accountId, characterId, rows }), signal: AbortSignal.timeout(15000),
            });
            if (!response.ok) return false;
            const remote = (await response.json()).rows;
            if (!Array.isArray(remote) || !remote.every(r => isEntry(r) && r.characterId === characterId)
                || accountId !== loadActiveAccountId()) return false;
            const current = read(key);
            write(key, mergeEntries(remote, current));
            if (JSON.stringify(current) === JSON.stringify(rows)) return true;
        }
        return false;
    })().catch(() => false).finally(() => pending.delete(key));
    pending.set(key, task);
    return task;
}

export function changeFavorite(characterId: string, sessionId: string, messageId: string, collector: Collector, remove = false) {
    if (!characterId || !loadActiveAccountId()) return false;
    const key = storageKey(characterId);
    const rows = read(key);
    const anchor = { characterId, sessionId, messageId, collector, updatedAt: Date.now() };
    const old = rows.find(r => favoriteKey(r) === favoriteKey(anchor));
    if (remove ? !old || old.deleted : old && !old.deleted) return true;
    const item = remove ? { ...anchor, deleted: true as const }
        : snapshot(loadChatMessages(sessionId).filter(m => !isReadingDiscussMessage(m)), characterId, sessionId, messageId, collector);
    if (!item) return false;
    item.updatedAt = Math.max(item.updatedAt, (old?.updatedAt ?? 0) + 1);
    write(key, mergeEntries(rows, [item]));
    void syncFavorites(characterId);
    return true;
}
