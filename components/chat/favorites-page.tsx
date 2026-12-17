"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, Columns2, Rows2 } from "lucide-react";
import { loadChatMessages } from "@/lib/chat-storage";
import { favoriteKey, type Favorite } from "@/lib/message-favorites";
import { changeFavorite, FAVORITES_CHANGED, favoritesFor, syncFavorites } from "@/lib/message-favorites-store";
import styles from "./favorites-page.module.css";

const tabs = [["all", "全部"], ["user", "我收的"], ["character", "角色收的"]] as const;

export function FavoritesPage({ characterId, sessionId, onBack, onJump }: {
    characterId: string;
    sessionId?: string;
    onBack: () => void;
    onJump?: (id: string) => void;
}) {
    const [rows, setRows] = useState(() => favoritesFor(characterId));
    const [filter, setFilter] = useState<string>("all");
    const [grid, setGrid] = useState(true);
    const [archive, setArchive] = useState<Favorite>();
    const [offline, setOffline] = useState(false);
    useEffect(() => {
        let active = true;
        const refresh = () => {
            setRows(favoritesFor(characterId));
            void syncFavorites(characterId).then(ok => { if (active) setOffline(!ok); });
        };
        refresh();
        window.addEventListener(FAVORITES_CHANGED, refresh);
        window.addEventListener("online", refresh);
        window.addEventListener("focus", refresh);
        return () => {
            active = false;
            window.removeEventListener(FAVORITES_CHANGED, refresh);
            window.removeEventListener("online", refresh);
            window.removeEventListener("focus", refresh);
        };
    }, [characterId]);

    const mine = rows.filter(r => r.collector === "user").length;
    const shown = rows.filter(r => filter === "all" || r.collector === filter);
    const open = (row: Favorite) => {
        if (onJump && sessionId && row.sessionId === sessionId && loadChatMessages(sessionId).some(m => m.id === row.messageId && !m.isRetracted)) {
            onJump(row.messageId);
        } else setArchive(row);
    };

    return <section className={styles.page} aria-label="消息收藏">
        <header>
            <button aria-label="返回" onClick={() => archive ? setArchive(undefined) : onBack()}><ChevronLeft size={21} strokeWidth={1.4} /></button>
            <span>{archive ? "记忆片段" : "拾句"}</span>
        </header>
        {archive ? <div className={styles.archive}>
            <small>{sessionId ? "本机暂无原对话 · " : ""}收藏时的片段</small>
            <time>{new Date(archive.createdAt).toLocaleString("zh-CN")}</time>
            <p>{archive.before}</p>
            <blockquote>{archive.collector === "user" ? "角色" : "我"} · {archive.content}</blockquote>
            <p>{archive.after}</p>
        </div> : <div className={styles.scroll}>
            <div className={styles.hero}>
                <img src="/images/favorites-header.png" alt="" onError={e => { e.currentTarget.hidden = true; }} />
            </div>
            <div className={styles.title}>
                <h2>双向收藏</h2>
                <span>我收的 <b>{mine}</b>　角色收的 <b>{rows.length - mine}</b></span>
            </div>
            <nav aria-label="筛选收藏">
                {tabs.map(([id, title]) => <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{title}</button>)}
                <button aria-label={grid ? "切换为单列" : "切换为双列"} onClick={() => setGrid(!grid)}>
                    {grid ? <Rows2 size={17} strokeWidth={1.3} /> : <Columns2 size={17} strokeWidth={1.3} />}
                </button>
            </nav>
            {offline && <button className={styles.retry} onClick={() => void syncFavorites(characterId).then(ok => setOffline(!ok))}>已保存在本机 · 点击重试同步</button>}
            {!shown.length && <p className={styles.empty}>{filter === "character" ? "角色还没有收藏你的话" : "长按角色消息，收下喜欢的句子"}</p>}
            <div className={styles.cards} data-grid={grid}>
                {shown.map(row => {
                    const date = new Date(row.updatedAt);
                    return <article key={favoriteKey(row)}>
                        <button className={styles.quote} onClick={() => open(row)}>
                            <small>{row.collector === "user" ? "我收的" : "角色收的"} · {date.getMonth()+1}/{date.getDate()}</small>
                            <span>{row.content}</span>
                            <em>{sessionId ? "回到那段对话" : "查看记忆片段"} ›</em>
                        </button>
                        <button className={styles.remove} onClick={() => changeFavorite(characterId, row.sessionId, row.messageId, row.collector, true)}>取消收藏</button>
                    </article>;
                })}
            </div>
        </div>}
    </section>;
}
