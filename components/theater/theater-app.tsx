"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { loadCharacters } from "@/lib/character-storage";
import type { Character } from "@/lib/character-types";
import JSZip from "jszip";
import { streamTheaterChapter, generateTheaterTitle, generateTheaterSummary } from "@/lib/theater-engine";
import {
    addTheaterPromptToLibrary,
    appendTheaterChapter,
    countTheaterChars,
    createTheaterRecord,
    deleteTheaterChapter,
    deleteTheaterRecord,
    loadTheaterIndex,
    loadTheaterPromptLibrary,
    loadTheaterReaderPrefs,
    loadTheaterRecord,
    replaceTheaterChapter,
    updateTheaterChapterSummary,
    DEFAULT_THEATER_READER_PREFS,
    saveTheaterReaderPrefs,
    saveTheaterPromptLibrary,
    updateTheaterTitle,
    THEATER_PERSON_LABELS,
    THEATER_STYLE_LABELS,
    THEATER_TONE_LABELS,
    type TheaterFormat,
    type TheaterPerson,
    type TheaterStyle,
    type TheaterReaderPrefs,
    type TheaterRecord,
    type TheaterSummary,
    type TheaterTone,
} from "@/lib/theater-storage";
import { createOrGetSession, pushChatMessage } from "@/lib/chat-storage";
import { storeMediaBase64 } from "@/lib/media-cache-storage";
import styles from "./theater-app.module.css";
import { WinterSnow } from "@/components/ui/winter-snow";
import { FrostCrystal } from "@/components/ui/frost-crystal";

type View = "list" | "compose" | "reader";

const TONES: TheaterTone[] = ["warm", "sweet", "angst", "auto"];
const PERSONS: TheaterPerson[] = ["auto", "third", "first_char", "first_user"];
const STYLES: TheaterStyle[] = ["auto", "restrained", "delicate", "cinematic", "custom"];

async function readStyleDocument(file: File): Promise<string> {
    const name = file.name.toLowerCase();
    if (name.endsWith(".docx")) {
        const zip = await JSZip.loadAsync(file);
        const xml = await zip.file("word/document.xml")?.async("string");
        if (!xml) return "";
        return xml
            .replace(/<w:tab[^>]*\/>/g, "\t")
            .replace(/<\/w:p>/g, "\n")
            .replace(/<[^>]+>/g, "")
            .replace(/&amp;/g, "&")
            .replace(/&lt;/g, "<")
            .replace(/&gt;/g, ">")
            .replace(/&quot;/g, "\"")
            .replace(/&apos;/g, "'")
            .replace(/\n{3,}/g, "\n\n")
            .trim();
    }
    return (await file.text()).trim();
}
const FORMATS: { value: TheaterFormat; label: string }[] = [
    { value: "text", label: "纯文本" },
    { value: "html", label: "HTML 卡片" },
];

/** 只做最小清洗：去脚本、去事件属性、去 javascript:，其余 HTML/CSS 保留。 */
function sanitizeTheaterHtml(raw: string): string {
    return String(raw || "")
        .replace(/^\s*```(?:html)?\s*/i, "")
        .replace(/```\s*$/i, "")
        .replace(/<script[\s\S]*?<\/script>/gi, "")
        .replace(/<style[\s\S]*?<\/style>/gi, "")
        .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
        .replace(/<(object|embed|form|link|meta)[\s\S]*?>/gi, "")
        .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
        .replace(/javascript:/gi, "");
}
const READER_COLORS = ["#242427", "#45454a", "#68686f", "#87878f", "#b6b6bf", "#f5f5f7"];
const READER_PAPERS = ["#191b21", "#292c35", "#e9e9ed", "#f4f4f5", "#ffffff"];

function formatTime(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    const now = Date.now();
    const diff = now - date.getTime();
    if (diff < 60_000) return "刚刚";
    if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
    if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
    return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

function initialOf(name: string): string {
    return (name || "?").trim().slice(0, 1).toUpperCase();
}

export function TheaterApp({ onClose }: { onClose: () => void }) {
    const [view, setView] = useState<View>("list");
    const [characters, setCharacters] = useState<Character[]>([]);
    const [summaries, setSummaries] = useState<TheaterSummary[]>([]);
    const [library, setLibrary] = useState<string[]>([]);

    const [characterId, setCharacterId] = useState("");
    const [premise, setPremise] = useState("");
    const [tone, setTone] = useState<TheaterTone>("auto");
    const [person, setPerson] = useState<TheaterPerson>("auto");
    const [style, setStyle] = useState<TheaterStyle>("auto");
    const [customStyleText, setCustomStyleText] = useState("");
    const styleFileRef = useRef<HTMLInputElement>(null);
    const [format, setFormat] = useState<TheaterFormat>("text");
    const [wordCount, setWordCount] = useState("auto");
    const [memoryLinked, setMemoryLinked] = useState(true);

    const [shareOpen, setShareOpen] = useState(false);
    const [shareNotice, setShareNotice] = useState("");

    const [active, setActive] = useState<TheaterRecord | null>(null);
    const [chapterIndex, setChapterIndex] = useState(0);
    const [streamingText, setStreamingText] = useState("");
    const [generating, setGenerating] = useState(false);
    const [error, setError] = useState("");
    const [showToc, setShowToc] = useState(false);
    const [continueOpen, setContinueOpen] = useState(false);
    const [extraDraft, setExtraDraft] = useState("");
    const [showPremise, setShowPremise] = useState(false);
    const [fontOpen, setFontOpen] = useState(false);
    const [prefs, setPrefs] = useState<TheaterReaderPrefs>(DEFAULT_THEATER_READER_PREFS);

    const abortRef = useRef<AbortController | null>(null);
    const streamRef = useRef("");
    const finishRequestedRef = useRef(false);

    const refresh = useCallback(() => {
        setSummaries(loadTheaterIndex());
        setLibrary(loadTheaterPromptLibrary());
    }, []);

    useEffect(() => {
        const list = loadCharacters();
        setCharacters(list);
        if (list[0]) setCharacterId((current) => current || list[0].id);
        setPrefs(loadTheaterReaderPrefs());
        refresh();
        return () => {
            abortRef.current?.abort();
        };
    }, [refresh]);

    const selectedCharacter = useMemo(
        () => characters.find((item) => item.id === characterId) || null,
        [characters, characterId],
    );

    const startGenerate = useCallback(async (
        record: TheaterRecord,
        index: number,
        extraPremise = "",
        mode: "append" | "replace" = "append",
        replaceChapterId?: string,
    ) => {
        setView("reader");
        setActive(record);
        setChapterIndex(index);
        setStreamingText("");
        setError("");
        setGenerating(true);
        setContinueOpen(false);
        setShareOpen(false);
        finishRequestedRef.current = false;
        streamRef.current = "";
        const controller = new AbortController();
        abortRef.current = controller;
        const isHtml = record.format === "html";

        const savePartial = (partial: string) => {
            const saved = mode === "replace" && replaceChapterId
                ? replaceTheaterChapter(record, replaceChapterId, partial, { interrupted: true, html: isHtml })
                : appendTheaterChapter(record, partial, { premise: extraPremise.trim() || undefined, interrupted: true, html: isHtml });
            setActive(saved);
            setChapterIndex(mode === "replace" ? index : saved.chapters.length - 1);
            setStreamingText("");
        };

        try {
            const text = await streamTheaterChapter(record, index, {
                signal: controller.signal,
                extraPremise,
                onDelta: (delta) => {
                    streamRef.current += delta;
                    setStreamingText(streamRef.current);
                },
            });
            let saved = mode === "replace" && replaceChapterId
                ? replaceTheaterChapter(record, replaceChapterId, text, { html: isHtml })
                : appendTheaterChapter(record, text, { premise: extraPremise.trim() || undefined, html: isHtml });
            setActive(saved);
            setChapterIndex(mode === "replace" ? index : saved.chapters.length - 1);
            setStreamingText("");
            setGenerating(false);
            const savedChapterId = mode === "replace" && replaceChapterId
                ? replaceChapterId
                : saved.chapters[saved.chapters.length - 1]?.id;
            try {
                // 标题与剧情提要都只是锦上添花，失败不影响正文。
                const [title, summary] = await Promise.all([
                    index === 0 ? generateTheaterTitle(saved, text) : Promise.resolve(""),
                    savedChapterId ? generateTheaterSummary(saved, text) : Promise.resolve(""),
                ]);
                if (title) saved = updateTheaterTitle(saved, title);
                if (summary && savedChapterId) saved = updateTheaterChapterSummary(saved, savedChapterId, summary);
                setActive(saved);
            } catch { /* ignore */ }
            refresh();
        } catch (err) {
            const partial = streamRef.current.trim();
            if (controller.signal.aborted) {
                // 用户点「完成并保存」：把已生成的部分落库，不报错。
                if (finishRequestedRef.current && partial) savePartial(partial);
                return;
            }
            const message = err instanceof Error ? err.message : String(err);
            if (partial) {
                // 超时/断流时把已经吐出来的正文落库，不能让用户白等。
                savePartial(partial);
                setError(`${message}（已保留 ${countTheaterChars(partial)} 字，点「续写下一幕」接着写）`);
            } else {
                setError(message);
            }
        } finally {
            setGenerating(false);
            abortRef.current = null;
        }
    }, [refresh]);

    const handleStart = useCallback(() => {
        if (!selectedCharacter || !premise.trim()) return;
        const record = createTheaterRecord({
            characterId: selectedCharacter.id,
            characterName: selectedCharacter.name,
            premise: wordCount === "auto" ? premise.trim() : `${premise.trim()}\n\n篇幅要求：本幕正文约 ${wordCount} 字，完整展开场景与人物细节。`,
            tone,
            person,
            style,
            format,
            customStyleText: style === "custom" ? customStyleText : undefined,
            memoryLinked,
        });
        void startGenerate(record, 0);
    }, [customStyleText, format, memoryLinked, person, premise, selectedCharacter, startGenerate, style, tone, wordCount]);

    const handleContinue = useCallback(() => {
        if (!active || generating) return;
        setExtraDraft("");
        setContinueOpen(true);
    }, [active, generating]);

    const confirmContinue = useCallback((withExtra: boolean) => {
        if (!active || generating) return;
        void startGenerate(active, active.chapters.length, withExtra ? extraDraft.trim() : "");
    }, [active, extraDraft, generating, startGenerate]);

    const handleFinish = useCallback(() => {
        finishRequestedRef.current = true;
        abortRef.current?.abort();
    }, []);

    const handleRegenerate = useCallback(() => {
        if (!active || generating) return;
        const chapter = active.chapters[chapterIndex];
        if (!chapter) return;
        if (!window.confirm("重新生成这一幕？现有内容会被覆盖。")) return;
        void startGenerate(active, chapterIndex, chapter.premise || "", "replace", chapter.id);
    }, [active, chapterIndex, generating, startGenerate]);

    const handleDeleteChapter = useCallback((chapterId: string) => {
        if (!active || generating) return;
        if (!window.confirm("删除这一幕？")) return;
        const saved = deleteTheaterChapter(active, chapterId);
        setActive(saved);
        setChapterIndex((index) => Math.min(index, Math.max(0, saved.chapters.length - 1)));
        refresh();
    }, [active, generating, refresh]);

    const handleShare = useCallback(async (character: Character) => {
        if (!active) return;
        const chapter = active.chapters[chapterIndex];
        if (!chapter) return;
        const session = createOrGetSession(character.id);
        const plain = chapter.content
            .replace(/<style[\s\S]*?<\/style>/gi, "")
            .replace(/<[^>]*>/g, " ")
            .replace(/\s+/g, " ")
            .trim();
        const fileName = `theater-${active.id.slice(-6)}-${chapterIndex + 1}.md`;
        const content = `# ${active.title}\n\n${plain}`;
        try {
            const base64 = btoa(unescape(encodeURIComponent(content)));
            const stored = await storeMediaBase64(base64, "text/markdown");
            pushChatMessage({
                sessionId: session.id,
                role: "user",
                content: `[File] ${fileName}`,
                mediaType: "media_file",
                mediaUrl: stored.ref,
                mediaData: {
                    fileName,
                    fileType: "file",
                    fileExt: "md",
                    mimeType: "text/markdown",
                    label: fileName,
                    fileText: plain.slice(0, 10000),
                    fileTextTruncated: plain.length > 10000,
                    fileSize: content.length,
                },
            });
        } catch {
            pushChatMessage({
                sessionId: session.id,
                role: "user",
                content: plain.slice(0, 3000),
            });
        }
        setShareNotice(`已分享到与「${character.name}」的私聊`);
        setShareOpen(false);
        window.setTimeout(() => setShareNotice(""), 4000);
    }, [active, chapterIndex]);

    const handleOpen = useCallback((summary: TheaterSummary) => {
        const record = loadTheaterRecord(summary.id);
        if (!record) return;
        setActive(record);
        setChapterIndex(Math.max(0, record.chapters.length - 1));
        setStreamingText("");
        setError("");
        setView("reader");
    }, []);

    const handleBack = useCallback(() => {
        abortRef.current?.abort();
        setGenerating(false);
        setStreamingText("");
        setActive(null);
        setError("");
        setView("list");
        refresh();
    }, [refresh]);

    const handleDelete = useCallback((id: string) => {
        if (!window.confirm("删除这篇小剧场？删除后不可恢复。")) return;
        deleteTheaterRecord(id);
        refresh();
    }, [refresh]);

    const handleSavePrompt = useCallback(() => {
        if (!premise.trim()) return;
        setLibrary(addTheaterPromptToLibrary(premise.trim()));
    }, [premise]);

    const updatePrefs = useCallback((patch: Partial<TheaterReaderPrefs>) => {
        setPrefs((prev) => {
            const next = { ...prev, ...patch };
            saveTheaterReaderPrefs(next);
            return next;
        });
    }, []);

    const removePrompt = useCallback((value: string) => {
        const next = library.filter((item) => item !== value);
        saveTheaterPromptLibrary(next);
        setLibrary(next);
    }, [library]);

    // ── 列表 ────────────────────────────────────────────
    if (view === "list") {
        return (
            <div className={styles.app}>
                <WinterSnow />
                <header className={styles.header}>
                    <button type="button" className={styles.iconButton} onClick={onClose} aria-label="返回">
                        ‹
                    </button>
                    <div className={styles.headerTitle}>
                        <span className={styles.kicker}>PRIVATE SCREENING ROOM</span>
                        <h1>小剧场</h1>
                    </div>
                    <button type="button" className={styles.iconButton} onClick={() => setView("compose")} aria-label="写一篇">
                        ＋
                    </button>
                </header>

                <div className={styles.collectionIntro}>
                    <p className={styles.subtitle}>那些未曾发生的，正在放映。</p>
                    <span className={styles.collectionCount}>VOL. {String(summaries.length).padStart(2, "0")}</span>
                </div>

                {summaries.length === 0 ? (
                    <div className={styles.empty}>
                        <div className={styles.emptyMark}>No. 001</div>
                        <p>还没有小剧场。<br />写一个平行世界的梗，让角色演给你看。</p>
                        <button type="button" className={styles.primary} onClick={() => setView("compose")}>写一篇</button>
                    </div>
                ) : (
                    <div className={styles.list}>
                        {summaries.map((item, index) => {
                            return (
                                <article key={item.id} className={styles.card}>
                                    <button type="button" className={styles.cardOpen} onClick={() => handleOpen(item)} aria-label={`阅读：${item.title}`} />
                                    <div className={styles.avatar} data-frame={index % 3}>
                                        <FrostCrystal />
                                        <span className={styles.frameNumber}>NO. {String(index + 1).padStart(3, "0")}</span>
                                    </div>
                                    <div className={styles.cardBody}>
                                        <div className={styles.cardTop}>
                                            <h2>{item.title}</h2>
                                            <span className={styles.toneTag}>{THEATER_TONE_LABELS[item.tone] ?? "随它"}</span>
                                        </div>
                                        <p className={styles.preview}>{item.lastPreview?.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() || "还没有正文"}</p>
                                        <div className={styles.cardMeta}>
                                            <span>{item.characterName}</span>
                                            <span>{item.chapterCount} 幕</span>
                                            <span>{formatTime(item.updatedAt)}</span>
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        className={styles.deleteButton}
                                        aria-label="删除"
                                        onClick={(event) => { event.stopPropagation(); handleDelete(item.id); }}
                                    >
                                        ×
                                    </button>
                                </article>
                            );
                        })}
                        <button type="button" className={styles.newCard} onClick={() => setView("compose")}>
                            <span>＋</span> 写一篇
                        </button>
                    </div>
                )}
            </div>
        );
    }

    // ── 创作页 ──────────────────────────────────────────
    if (view === "compose") {
        return (
            <div className={styles.app}>
                <header className={styles.header}>
                    <button type="button" className={styles.iconButton} onClick={() => setView("list")} aria-label="返回">×</button>
                    <div className={`${styles.headerTitle} ${styles.centered}`}>
                        <span className={styles.kicker}>A FILM BY YOU</span>
                        <h1>新的一幕</h1>
                    </div>
                    <span className={styles.headerSpacer} />
                </header>

                <div className={styles.form}>
                    <section className={styles.section}>
                        <div className={styles.sectionHead}><h3>写谁</h3><span>Who</span></div>
                        {characters.length === 0 ? (
                            <p className={styles.hint}>还没有角色，先去创建或导入角色卡。</p>
                        ) : (
                            <div className={styles.characterRow}>
                                {characters.map((character) => (
                                    <button
                                        key={character.id}
                                        type="button"
                                        className={`${styles.characterChip} ${character.id === characterId ? styles.characterChipActive : ""}`}
                                        onClick={() => setCharacterId(character.id)}
                                    >
                                        <span className={styles.characterAvatar}>
                                            {character.avatar ? <img src={character.avatar} alt="" /> : initialOf(character.name)}
                                        </span>
                                        <span>{character.name}</span>
                                    </button>
                                ))}
                            </div>
                        )}
                    </section>

                    <section className={styles.section}>
                        <div className={styles.sectionHead}>
                            <h3>仓库里的梗</h3>
                            <span>点一下填进来</span>
                        </div>
                        <div className={styles.chips}>
                            {library.length === 0 ? <span className={styles.hint}>还没有存过梗，写完可以点「存为梗」。</span> : null}
                            {library.map((item) => (
                                <span key={item} className={styles.libChip}>
                                    <button type="button" onClick={() => setPremise((current) => current ? `${current}\n${item}` : item)}>
                                        {item.length > 18 ? `${item.slice(0, 18)}…` : item}
                                    </button>
                                    <button type="button" className={styles.chipRemove} onClick={() => removePrompt(item)} aria-label="移除">×</button>
                                </span>
                            ))}
                        </div>
                    </section>

                    <section className={styles.section}>
                        <div className={styles.sectionHead}>
                            <h3>梗</h3>
                            <span>{premise.length} / 3000</span>
                        </div>
                        <textarea
                            className={styles.textarea}
                            maxLength={3000}
                            value={premise}
                            placeholder="写下想看的梗，字数、写法有要求也一起写上。&#10;&#10;比如：他们结婚很久，都老了。他得了老年痴呆，却把关于她的事记得很清楚。"
                            onChange={(event) => setPremise(event.target.value)}
                        />
                        <div className={styles.inlineActions}>
                            <button type="button" className={styles.ghost} onClick={handleSavePrompt} disabled={!premise.trim()}>
                                存为梗
                            </button>
                        </div>
                    </section>

                    <section className={styles.section}>
                        <div className={styles.sectionHead}><h3>基调</h3><span>Tone</span></div>
                        <div className={styles.chips}>
                            {TONES.map((item) => (
                                <button
                                    key={item}
                                    type="button"
                                    className={`${styles.chip} ${tone === item ? styles.chipActive : ""}`}
                                    onClick={() => setTone(item)}
                                >
                                    {THEATER_TONE_LABELS[item]}
                                </button>
                            ))}
                        </div>
                    </section>

                    <section className={styles.section}>
                        <div className={styles.sectionHead}><h3>人称</h3><span>POV</span></div>
                        <div className={styles.chips}>
                            {PERSONS.map((item) => (
                                <button
                                    key={item}
                                    type="button"
                                    className={`${styles.chip} ${person === item ? styles.chipActive : ""}`}
                                    onClick={() => setPerson(item)}
                                >
                                    {THEATER_PERSON_LABELS[item]}
                                </button>
                            ))}
                        </div>
                    </section>

                    <section className={styles.section}>
                        <div className={styles.sectionHead}><h3>文风</h3><span>Style</span></div>
                        <div className={styles.chips}>
                            {STYLES.map((item) => (
                                <button
                                    key={item}
                                    type="button"
                                    className={`${styles.chip} ${style === item ? styles.chipActive : ""}`}
                                    onClick={() => setStyle(item)}
                                >
                                    {THEATER_STYLE_LABELS[item]}
                                </button>
                            ))}
                        </div>
                        {style === "custom" ? (
                            <div style={{ marginTop: 10 }}>
                                <textarea
                                    className={styles.textarea}
                                    style={{ minHeight: 96 }}
                                    maxLength={12000}
                                    value={customStyleText}
                                    placeholder="粘贴一段你喜欢的文风样本，或导入 docx / txt 文档。生成时会严格模仿它的语感、节奏和用词。"
                                    onChange={(event) => setCustomStyleText(event.target.value)}
                                />
                                <div className={styles.inlineActions} style={{ gap: 10, alignItems: "center" }}>
                                    <span className={styles.hint}>{customStyleText.length} 字</span>
                                    <button type="button" className={styles.ghost} onClick={() => styleFileRef.current?.click()}>
                                        导入 docx / txt
                                    </button>
                                </div>
                                <input
                                    ref={styleFileRef}
                                    type="file"
                                    accept=".docx,.txt,.md"
                                    style={{ display: "none" }}
                                    onChange={async (event) => {
                                        const file = event.target.files?.[0];
                                        event.target.value = "";
                                        if (!file) return;
                                        try {
                                            const text = await readStyleDocument(file);
                                            if (text) setCustomStyleText(text.slice(0, 12000));
                                        } catch {
                                            window.alert("文档读取失败，试试 txt 或另存为 docx 后再导入。");
                                        }
                                    }}
                                />
                            </div>
                        ) : null}
                    </section>

                    <section className={styles.section}>
                        <div className={styles.sectionHead}><h3>排版</h3><span>Format</span></div>
                        <div className={styles.segments} role="group" aria-label="排版规格">
                            {FORMATS.map((item) => (
                                <button
                                    key={item.value}
                                    type="button"
                                    className={`${styles.chip} ${format === item.value ? styles.chipActive : ""}`}
                                    onClick={() => setFormat(item.value)}
                                    aria-pressed={format === item.value}
                                >
                                    {item.label}
                                </button>
                            ))}
                        </div>
                        {format === "html" ? (
                            <p className={styles.hint} style={{ marginTop: 8 }}>
                                HTML 卡片会模拟手机界面排版（聊天气泡、短信、便签等），在阅读页直接渲染；不支持脚本与外部资源。
                            </p>
                        ) : null}
                    </section>

                    <section className={styles.section}>
                        <div className={styles.sectionHead}><h3>篇幅</h3><span>Length</span></div>
                        <div className={styles.segments} role="group" aria-label="字数选择">
                            {[{ value: "auto", label: "自由" }, { value: "600～1000", label: "短片" }, { value: "1500～2500", label: "长片" }].map(item => (
                                <button key={item.value} type="button" className={`${styles.chip} ${wordCount === item.value ? styles.chipActive : ""}`} aria-pressed={wordCount === item.value} onClick={() => setWordCount(item.value)}>
                                    {item.label}<small>{item.value === "auto" ? "随故事展开" : `${item.value} 字`}</small>
                                </button>
                            ))}
                        </div>
                    </section>

                    <section className={styles.section}>
                        <div className={styles.sectionHead}><h3>与私聊记忆互通</h3><span>Memory</span></div>
                        <label className={styles.toggleRow}>
                            <span>{memoryLinked ? "开启：角色会记得你们在私聊里的事" : "关闭：只用人设和这篇世界书"}</span>
                            <input
                                type="checkbox"
                                checked={memoryLinked}
                                onChange={(event) => setMemoryLinked(event.target.checked)}
                            />
                            <span className={styles.toggleTrack} aria-hidden><span /></span>
                        </label>
                    </section>
                </div>

                <div className={styles.bottomBar}>
                    <button
                        type="button"
                        className={styles.primary}
                        disabled={!selectedCharacter || !premise.trim()}
                        onClick={handleStart}
                    >
                        开始放映 <span aria-hidden="true">↗</span>
                    </button>
                </div>
            </div>
        );
    }

    // ── 阅读 / 流式页 ───────────────────────────────────
    const darkPaper = ["#1f1d1a", "#191b21", "#292c35"].includes(prefs.paper);
    const readerStyle = {
        "--th-reader-size": `${prefs.fontSize}px`,
        "--th-reader-family": prefs.family === "sans"
            ? `"PingFang SC","Microsoft YaHei",sans-serif`
            : prefs.family === "system"
                ? "system-ui,-apple-system,sans-serif"
                : `"Songti SC","Noto Serif CJK SC",Georgia,serif`,
        "--th-reader-line": String(prefs.lineHeight),
        "--th-reader-color": prefs.color,
        "--th-bg": prefs.paper,
        "--th-text": darkPaper ? "#f5efe4" : "#211f1c",
        "--th-sub": darkPaper ? "rgba(245,239,228,0.62)" : "rgba(33,31,28,0.55)",
        "--th-line": darkPaper ? "rgba(245,239,228,0.16)" : "rgba(33,31,28,0.1)",
        "--th-card": darkPaper ? "#2a2723" : "#fffdf8",
    } as CSSProperties;

    const chapter = active?.chapters[chapterIndex];
    const displayText = generating ? streamingText : (chapter?.content || "");
    const isLastChapter = !!active && chapterIndex >= active.chapters.length - 1;

    return (
        <div className={styles.app} style={readerStyle}>
            <header className={styles.readerHeader}>
                <button type="button" className={styles.iconButton} onClick={handleBack} aria-label="返回">‹</button>
                <div className={styles.readerTitle}>
                    <h1>{active?.title || "小剧场"}</h1>
                    <span>
                        {active?.characterName} · 第 {chapterIndex + 1} 幕
                        {displayText ? ` · ${countTheaterChars(displayText)} 字` : ""}
                        {generating ? " · 生成中" : ""}
                    </span>
                </div>
                <button
                    type="button"
                    className={styles.iconButton}
                    onClick={handleRegenerate}
                    aria-label="重新生成"
                    disabled={!chapter || generating}
                >
                    ↻
                </button>
                <button
                    type="button"
                    className={styles.iconButton}
                    onClick={() => setShareOpen(true)}
                    aria-label="分享到私聊"
                    disabled={!chapter || generating}
                >
                    ↗
                </button>
                <button type="button" className={styles.iconButton} onClick={() => setFontOpen(true)} aria-label="字体">Aa</button>
                <button type="button" className={styles.iconButton} onClick={() => setShowToc((value) => !value)} aria-label="目录">
                    ☰
                </button>
            </header>

            {error ? (
                <div className={styles.errorBar}>
                    <span>{error}</span>
                    <button type="button" onClick={() => active && startGenerate(active, active.chapters.length)}>接着写</button>
                </div>
            ) : null}

            {active ? (
                <button type="button" className={styles.premiseBar} onClick={() => setShowPremise((value) => !value)}>
                    <span className={styles.premiseLabel}>本幕梗</span>
                    <span className={showPremise ? styles.premiseFull : styles.premiseShort}>
                        {[active.premise, chapter?.premise].filter(Boolean).join(" ／ ")}
                    </span>
                </button>
            ) : null}

            <article className={styles.reader}>
                {displayText ? (
                    <>
                        {(chapter?.html || active?.format === "html") ? (
                            <div
                                className={styles.htmlCard}
                                dangerouslySetInnerHTML={{ __html: sanitizeTheaterHtml(displayText) }}
                            />
                        ) : (
                            <div className={styles.prose}>
                                {displayText.split(/\n{2,}/).map((paragraph, index) => (
                                    <p key={index}>{paragraph}</p>
                                ))}
                                {generating ? <span className={styles.cursor} /> : null}
                            </div>
                        )}
                        {!generating && chapter?.interrupted ? (
                            <p className={styles.interruptedNote}>这一幕生成中断，已保留上面的内容；点「续写下一幕」可以接着写。</p>
                        ) : null}
                    </>
                ) : (
                    <div className={styles.readerLoading}>
                        <span className={styles.loadingDot} />
                        <p>正在铺开这个世界…</p>
                    </div>
                )}
            </article>

            <div className={styles.readerBar}>
                <button
                    type="button"
                    className={styles.ghost}
                    disabled={chapterIndex <= 0 || generating}
                    onClick={() => setChapterIndex((index) => Math.max(0, index - 1))}
                >
                    ‹ 上一篇
                </button>
                {generating ? (
                    <button type="button" className={styles.primarySmall} onClick={handleFinish}>
                        完成并保存
                    </button>
                ) : (
                    <button
                        type="button"
                        className={styles.primarySmall}
                        disabled={!active}
                        onClick={handleContinue}
                    >
                        {isLastChapter ? "续写下一幕" : "续写到最新"}
                    </button>
                )}
                <button
                    type="button"
                    className={styles.ghost}
                    disabled={isLastChapter || generating || !active}
                    onClick={() => setChapterIndex((index) => Math.min((active?.chapters.length ?? 1) - 1, index + 1))}
                >
                    下一篇 ›
                </button>
            </div>

            {fontOpen ? (
                <div className={styles.sheetOverlay} onClick={() => setFontOpen(false)}>
                    <div className={styles.sheet} onClick={(event) => event.stopPropagation()}>
                        <h3>阅读字体</h3>
                        <div className={styles.fontRow}>
                            <span className={styles.fontLabel}>字号</span>
                            <div className={styles.chips}>
                                {[14, 16, 17, 18, 20, 22].map((size) => (
                                    <button
                                        key={size}
                                        type="button"
                                        className={`${styles.chip} ${prefs.fontSize === size ? styles.chipActive : ""}`}
                                        onClick={() => updatePrefs({ fontSize: size })}
                                    >
                                        {size}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div className={styles.fontRow}>
                            <span className={styles.fontLabel}>字体</span>
                            <div className={styles.chips}>
                                {([["serif", "宋体"], ["sans", "黑体"], ["system", "系统"]] as const).map(([value, label]) => (
                                    <button
                                        key={value}
                                        type="button"
                                        className={`${styles.chip} ${prefs.family === value ? styles.chipActive : ""}`}
                                        onClick={() => updatePrefs({ family: value })}
                                    >
                                        {label}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div className={styles.fontRow}>
                            <span className={styles.fontLabel}>行距</span>
                            <div className={styles.chips}>
                                {[1.8, 2, 2.2].map((value) => (
                                    <button
                                        key={value}
                                        type="button"
                                        className={`${styles.chip} ${prefs.lineHeight === value ? styles.chipActive : ""}`}
                                        onClick={() => updatePrefs({ lineHeight: value })}
                                    >
                                        {value.toFixed(1)}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div className={styles.fontRow}>
                            <span className={styles.fontLabel}>字色</span>
                            <div className={styles.chips}>
                                {READER_COLORS.map((value) => (
                                    <button
                                        key={value}
                                        type="button"
                                        className={`${styles.swatch} ${prefs.color === value ? styles.swatchActive : ""}`}
                                        style={{ background: value }}
                                        aria-label={`字色 ${value}`}
                                        onClick={() => updatePrefs({ color: value })}
                                    />
                                ))}
                            </div>
                        </div>
                        <div className={styles.fontRow}>
                            <span className={styles.fontLabel}>纸张</span>
                            <div className={styles.chips}>
                                {READER_PAPERS.map((value) => {
                                    const dark = value === "#1f1d1a";
                                    return (
                                        <button
                                            key={value}
                                            type="button"
                                            className={`${styles.swatch} ${prefs.paper === value ? styles.swatchActive : ""}`}
                                            style={{ background: value }}
                                            aria-label={`纸张 ${value}`}
                                            onClick={() => updatePrefs({
                                                paper: value,
                                                ...(dark
                                                    ? { color: "#f5efe4" }
                                                    : (prefs.color === "#f5efe4" ? { color: "#211f1c" } : {})),
                                            })}
                                        />
                                    );
                                })}
                            </div>
                        </div>
                        <div className={styles.sheetActions}>
                            <button type="button" className={styles.primarySmall} onClick={() => setFontOpen(false)}>完成</button>
                        </div>
                    </div>
                </div>
            ) : null}

            {continueOpen && active ? (
                <div className={styles.sheetOverlay} onClick={() => setContinueOpen(false)}>
                    <div className={styles.sheet} onClick={(event) => event.stopPropagation()}>
                        <h3>续写第 {active.chapters.length + 1} 幕</h3>
                        <p className={styles.sheetHint}>留空就直接续写；也可以补一条这一幕想看的梗，方便展开新剧情。</p>
                        <textarea
                            className={styles.sheetTextarea}
                            maxLength={1000}
                            value={extraDraft}
                            placeholder="比如：这一幕想让他在雨里等她两个小时。"
                            onChange={(event) => setExtraDraft(event.target.value)}
                        />
                        <div className={styles.sheetActions}>
                            <button type="button" className={styles.ghost} onClick={() => confirmContinue(false)}>
                                直接续写
                            </button>
                            <button
                                type="button"
                                className={styles.primarySmall}
                                disabled={!extraDraft.trim()}
                                onClick={() => confirmContinue(true)}
                            >
                                带这个梗续写
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}

            {showToc && active ? (
                <div className={styles.toc} onClick={() => setShowToc(false)}>
                    <div className={styles.tocPanel} onClick={(event) => event.stopPropagation()}>
                        <h3>目录</h3>
                        <div className={styles.tocActions}>
                            <button
                                type="button"
                                className={styles.ghost}
                                disabled={generating || !chapter}
                                onClick={() => { setShowToc(false); handleRegenerate(); }}
                            >
                                重新生成本幕
                            </button>
                            <button
                                type="button"
                                className={styles.ghost}
                                disabled={generating || !chapter}
                                onClick={() => { setShowToc(false); setShareOpen(true); }}
                            >
                                分享本幕
                            </button>
                        </div>
                        {active.chapters.map((item, index) => (
                            <div key={item.id} className={styles.tocRow}>
                                <button
                                    type="button"
                                    className={`${styles.tocItem} ${index === chapterIndex ? styles.tocItemActive : ""}`}
                                    onClick={() => { setChapterIndex(index); setShowToc(false); }}
                                >
                                    <span>第 {index + 1} 幕</span>
                                    <small>{item.content.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").slice(0, 26)}</small>
                                </button>
                                <button
                                    type="button"
                                    className={styles.tocDelete}
                                    aria-label="删除本幕"
                                    onClick={() => handleDeleteChapter(item.id)}
                                >
                                    ×
                                </button>
                            </div>
                        ))}
                    </div>
                </div>
            ) : null}

            {shareOpen && active ? (
                <div className={styles.sheetOverlay} onClick={() => setShareOpen(false)}>
                    <div className={styles.sheet} onClick={(event) => event.stopPropagation()}>
                        <h3>分享本幕给角色</h3>
                        <p className={styles.sheetHint}>会作为一条私聊消息发给所选角色（超过 3000 字会截断）。</p>
                        <div className={styles.shareList}>
                            {characters.map((character) => (
                                <button
                                    key={character.id}
                                    type="button"
                                    className={styles.shareItem}
                                    onClick={() => void handleShare(character)}
                                >
                                    <span className={styles.characterAvatar}>
                                        {character.avatar ? <img src={character.avatar} alt="" /> : initialOf(character.name)}
                                    </span>
                                    <span>{character.name}</span>
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            ) : null}

            {shareNotice ? <div className={styles.toast}>{shareNotice}</div> : null}
        </div>
    );
}
