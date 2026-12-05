"use client";

import { useCallback, useEffect, useState } from "react";
import { loadCharacters } from "@/lib/character-storage";
import { loadChatSessions, loadChatMessages, deleteChatMessagesByIds } from "@/lib/chat-storage";
import { loadChatContextSettings, saveChatContextSettings, type ChatContextSettings } from "@/lib/chat-context-settings";
import { loadMemoryConfig, saveMemoryConfig, loadMemoryEntriesByType } from "@/lib/memory-storage";
import { saveVaultEntry, listVaultEntries } from "@/lib/memory-vault/storage";
import { estimateMessagesTokens } from "@/lib/token-counter";
import type { MemoryConfig } from "@/lib/memory-types";

type Notice = { kind: "ok" | "warn" | "error"; text: string };

type Stats = {
    sessions: number;
    messages: number;
    tokens: number;
};

export function ChatMemorySettings({ onNotice }: { onNotice?: (message: string) => void }) {
    const [context, setContext] = useState<ChatContextSettings>({ maxHistoryMessages: 0, maxInjectedMemories: 0 });
    const [memory, setMemory] = useState<MemoryConfig | null>(null);
    const [stats, setStats] = useState<Stats>({ sessions: 0, messages: 0, tokens: 0 });
    const [keepCount, setKeepCount] = useState("0");
    const [busy, setBusy] = useState(false);
    const [merging, setMerging] = useState(false);

    const notify = useCallback((notice: Notice) => {
        onNotice?.(notice.text);
    }, [onNotice]);

    const refreshStats = useCallback(() => {
        const sessions = loadChatSessions();
        let messages = 0;
        let tokens = 0;
        for (const session of sessions) {
            const list = loadChatMessages(session.id);
            messages += list.length;
            tokens += estimateMessagesTokens(list.map(item => ({ role: item.role, content: item.content })));
        }
        setStats({ sessions: sessions.length, messages, tokens });
    }, []);

    useEffect(() => {
        setContext(loadChatContextSettings());
        setMemory(loadMemoryConfig());
        refreshStats();
    }, [refreshStats]);

    const updateContext = (patch: Partial<ChatContextSettings>) => {
        setContext(prev => ({ ...prev, ...patch }));
    };

    const saveContext = () => {
        saveChatContextSettings(context);
        notify({ kind: "ok", text: "上下文设置已保存。" });
    };

    const updateMemory = (patch: Partial<MemoryConfig>) => {
        setMemory(prev => (prev ? { ...prev, ...patch } : prev));
    };

    const saveMemory = () => {
        if (!memory) return;
        saveMemoryConfig(memory);
        notify({ kind: "ok", text: "记忆设置已保存。" });
    };

    const deleteOldMessages = () => {
        const keep = Math.max(0, Math.min(10000, Math.round(Number(keepCount) || 0)));
        const sessions = loadChatSessions();
        const all: { sessionId: string; id: string; createdAt: string }[] = [];
        for (const session of sessions) {
            for (const message of loadChatMessages(session.id)) {
                all.push({ sessionId: session.id, id: message.id, createdAt: message.createdAt });
            }
        }
        if (all.length === 0) {
            notify({ kind: "warn", text: "现在没有任何聊天记录。" });
            return;
        }
        all.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
        const remove = all.slice(0, Math.max(0, all.length - keep));
        if (remove.length === 0) {
            notify({ kind: "warn", text: `当前只有 ${all.length} 条，不需要删除。` });
            return;
        }
        const confirmed = window.confirm(
            `将删除最早 ${remove.length} 条聊天记录，保留最近 ${Math.min(keep, all.length)} 条。\n\n记忆库、核心记忆和长期记忆都不会被删除。继续？`,
        );
        if (!confirmed) return;
        const bySession = new Map<string, string[]>();
        for (const item of remove) {
            const list = bySession.get(item.sessionId) ?? [];
            list.push(item.id);
            bySession.set(item.sessionId, list);
        }
        let deleted = 0;
        for (const [sessionId, ids] of bySession) {
            deleted += deleteChatMessagesByIds(sessionId, ids);
        }
        refreshStats();
        notify({ kind: "ok", text: `已删除 ${deleted} 条聊天记录，记忆库未改动。` });
    };

    const mergeLongTermIntoVault = async () => {
        if (merging) return;
        setMerging(true);
        try {
            const characters = loadCharacters();
            let added = 0;
            let skipped = 0;
            for (const character of characters) {
                const [longTerm, vault] = await Promise.all([
                    loadMemoryEntriesByType(character.id, "long_term"),
                    listVaultEntries(character.id),
                ]);
                const existing = new Set(vault.map(entry => entry.content.trim()));
                for (const memory of longTerm) {
                    const content = memory.content.trim();
                    if (!content || existing.has(content)) {
                        skipped += 1;
                        continue;
                    }
                    await saveVaultEntry({
                        characterId: character.id,
                        category: "other",
                        content,
                        weight: 50,
                        pinned: false,
                    });
                    existing.add(content);
                    added += 1;
                }
            }
            notify({ kind: "ok", text: `合并完成：新增 ${added} 条到记忆库，跳过重复 ${skipped} 条。` });
        } catch (error) {
            notify({ kind: "error", text: `合并失败：${error instanceof Error ? error.message : String(error)}` });
        } finally {
            setMerging(false);
        }
    };

    return (
        <div style={{ display: "grid", gap: 18, paddingBottom: 24 }}>
            <section className="app-card" style={{ padding: 16 }}>
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>私聊上下文</h3>
                <p className="menu-desc">控制每次发给模型的历史消息条数，越大越连贯，也越费 token。</p>
                <label className="menu-desc" style={{ display: "block", marginTop: 10 }}>上下文消息条数（0 = 全部）</label>
                <input
                    className="ui-input"
                    type="number"
                    min={0}
                    max={1000}
                    value={context.maxHistoryMessages}
                    onChange={(event) => updateContext({ maxHistoryMessages: Math.max(0, Math.min(1000, Math.round(Number(event.target.value) || 0))) })}
                />
                <label className="menu-desc" style={{ display: "block", marginTop: 10 }}>单次最多注入记忆条数（0 = 不限制）</label>
                <input
                    className="ui-input"
                    type="number"
                    min={0}
                    max={200}
                    value={context.maxInjectedMemories}
                    onChange={(event) => updateContext({ maxInjectedMemories: Math.max(0, Math.min(200, Math.round(Number(event.target.value) || 0))) })}
                />
                <button type="button" className="ui-btn ui-btn-primary" style={{ marginTop: 12 }} onClick={saveContext}>
                    保存上下文设置
                </button>
            </section>

            <section className="app-card" style={{ padding: 16 }}>
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>聊天记录统计</h3>
                <p className="menu-desc">
                    会话 {stats.sessions} 个 · 消息 {stats.messages} 条 · 估算 {stats.tokens.toLocaleString()} tokens
                </p>
                <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                    <button type="button" className="ui-btn" onClick={refreshStats}>刷新统计</button>
                </div>
                <label className="menu-desc" style={{ display: "block", marginTop: 12 }}>保留最近多少条（0 = 全部删除）</label>
                <input
                    className="ui-input"
                    type="number"
                    min={0}
                    max={10000}
                    value={keepCount}
                    onChange={(event) => setKeepCount(event.target.value)}
                />
                <p className="menu-desc" style={{ marginTop: 6 }}>只删聊天记录；记忆库、核心/长期记忆不受影响。</p>
                <button type="button" className="ui-btn ui-btn-danger" style={{ marginTop: 10 }} onClick={deleteOldMessages}>
                    按范围删除聊天记录
                </button>
            </section>

            {memory ? (
                <section className="app-card" style={{ padding: 16 }}>
                    <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>记忆总结与向量检索</h3>
                    <p className="menu-desc">控制自动总结、核心记忆重建和向量召回；关掉可以省 token。</p>

                    <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 12 }}>
                        <span>自动总结长期记忆</span>
                        <input type="checkbox" checked={memory.autoSummarizeEnabled} onChange={(event) => updateMemory({ autoSummarizeEnabled: event.target.checked })} />
                    </label>
                    <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 8 }}>
                        <span>自动重建核心记忆</span>
                        <input type="checkbox" checked={memory.autoBuildCoreEnabled} onChange={(event) => updateMemory({ autoBuildCoreEnabled: event.target.checked })} />
                    </label>
                    <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 8 }}>
                        <span>向量检索（需要 Embedding API）</span>
                        <input type="checkbox" checked={memory.vectorRecallEnabled} onChange={(event) => updateMemory({ vectorRecallEnabled: event.target.checked })} />
                    </label>
                    <label style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 8 }}>
                        <span>让私聊记得泰拉瑞亚</span>
                        <input type="checkbox" checked={memory.includeGameMemories === true} onChange={(event) => updateMemory({ includeGameMemories: event.target.checked })} />
                    </label>
                    <p className="menu-desc" style={{ marginTop: 4 }}>
                        游戏通道写的记忆会单独放在「泰拉瑞亚」分类里；关闭时仍然保存，但不会进普通私聊。想让他提起游戏里的事再打开。
                    </p>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginTop: 12 }}>
                        <label className="menu-desc">总结间隔（事件）
                            <input className="ui-input" type="number" min={1} max={500} value={memory.summarizationEventInterval} onChange={(event) => updateMemory({ summarizationEventInterval: Math.max(1, Math.round(Number(event.target.value) || 1)) })} />
                        </label>
                        <label className="menu-desc">核心重建间隔（条）
                            <input className="ui-input" type="number" min={1} max={500} value={memory.coreSummarizationInterval} onChange={(event) => updateMemory({ coreSummarizationInterval: Math.max(1, Math.round(Number(event.target.value) || 1)) })} />
                        </label>
                        <label className="menu-desc">短期预算（token）
                            <input className="ui-input" type="number" min={200} max={20000} value={memory.shortTermTokenBudget} onChange={(event) => updateMemory({ shortTermTokenBudget: Math.max(200, Math.round(Number(event.target.value) || 200)) })} />
                        </label>
                        <label className="menu-desc">核心预算（token）
                            <input className="ui-input" type="number" min={200} max={20000} value={memory.coreMemoryTokenBudget} onChange={(event) => updateMemory({ coreMemoryTokenBudget: Math.max(200, Math.round(Number(event.target.value) || 200)) })} />
                        </label>
                        <label className="menu-desc">长期预算（token）
                            <input className="ui-input" type="number" min={200} max={20000} value={memory.longTermTokenBudget} onChange={(event) => updateMemory({ longTermTokenBudget: Math.max(200, Math.round(Number(event.target.value) || 200)) })} />
                        </label>
                        <label className="menu-desc">注入条数上限
                            <input className="ui-input" type="number" min={0} max={200} value={memory.maxInjectedMemories ?? 0} onChange={(event) => updateMemory({ maxInjectedMemories: Math.max(0, Math.round(Number(event.target.value) || 0)) })} />
                        </label>
                    </div>

                    <button type="button" className="ui-btn ui-btn-primary" style={{ marginTop: 12 }} onClick={saveMemory}>
                        保存记忆设置
                    </button>
                </section>
            ) : null}

            <section className="app-card" style={{ padding: 16 }}>
                <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600 }}>记忆合并</h3>
                <p className="menu-desc">把自动总结出的长期记忆去重后合并进记忆库，让置顶事实更完整。</p>
                <button type="button" className="ui-btn" style={{ marginTop: 10 }} disabled={merging} onClick={() => void mergeLongTermIntoVault()}>
                    {merging ? "合并中…" : "把长期记忆合并进记忆库"}
                </button>
            </section>
        </div>
    );
}
