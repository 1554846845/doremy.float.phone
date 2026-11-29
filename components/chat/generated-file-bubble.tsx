"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ChatMessage } from "@/lib/chat-storage";
import { downloadUrl } from "@/lib/download-utils";
import { isMediaStoreRef, loadMediaBlob, loadMediaObjectUrl } from "@/lib/media-cache-storage";
import styles from "./generated-file-bubble.module.css";

type PreviewKind = "markdown" | "text" | "pdf" | "unsupported";

const TEXT_EXTS = new Set(["txt", "md", "markdown", "json", "csv", "html", "log", "xml", "yaml", "yml"]);

function extensionOf(msg: ChatMessage): string {
    const fromData = (msg.mediaData?.fileExt || "").toLowerCase();
    if (fromData) return fromData;
    const name = msg.mediaData?.fileName || msg.content || "";
    const dot = name.lastIndexOf(".");
    return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

function formatSize(bytes?: number): string {
    if (!bytes || bytes <= 0) return "";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

const EXT_META: Record<string, { label: string; color: string }> = {
    txt: { label: "TXT", color: "#64748b" },
    md: { label: "MD", color: "#2563eb" },
    markdown: { label: "MD", color: "#2563eb" },
    json: { label: "JSON", color: "#b45309" },
    html: { label: "HTML", color: "#dc2626" },
    csv: { label: "CSV", color: "#15803d" },
    docx: { label: "DOCX", color: "#1d4ed8" },
    xlsx: { label: "XLSX", color: "#047857" },
    pdf: { label: "PDF", color: "#b91c1c" },
};

function previewKindOf(ext: string): PreviewKind {
    if (ext === "pdf") return "pdf";
    if (ext === "md" || ext === "markdown") return "markdown";
    if (TEXT_EXTS.has(ext)) return "text";
    return "unsupported";
}

async function resolveBlob(msg: ChatMessage): Promise<Blob | null> {
    const raw = msg.mediaUrl || "";
    if (!raw) return null;
    if (isMediaStoreRef(raw)) {
        const loaded = await loadMediaBlob(raw);
        return loaded?.blob ?? null;
    }
    try {
        const response = await fetch(raw);
        return await response.blob();
    } catch {
        return null;
    }
}

export function GeneratedFileBubble({ msg }: { msg: ChatMessage }) {
    const rawUrl = msg.mediaUrl || "";
    const fileName = msg.mediaData?.fileName || msg.content || "文件";
    const ext = extensionOf(msg);
    const isPdf = ext === "pdf";
    // 聊天里只放媒体库引用；图片型 URL 直接可用，media-store 需要异步换成 objectURL。
    const [resolvedUrl, setResolvedUrl] = useState(() => (isMediaStoreRef(rawUrl) || isPdf ? "" : rawUrl));
    const [expired, setExpired] = useState(false);
    const [open, setOpen] = useState(false);
    const [downloading, setDownloading] = useState(false);

    useEffect(() => {
        let revoke = "";
        let cancelled = false;
        if (!isMediaStoreRef(rawUrl)) {
            setResolvedUrl(isPdf ? "" : rawUrl);
            setExpired(false);
            return;
        }
        loadMediaObjectUrl(rawUrl).then((url) => {
            if (cancelled) {
                if (url) URL.revokeObjectURL(url);
                return;
            }
            if (url) {
                setResolvedUrl(url);
                revoke = url;
            } else {
                setExpired(true);
            }
        });
        return () => {
            cancelled = true;
            if (revoke) URL.revokeObjectURL(revoke);
        };
    }, [rawUrl, isPdf]);

    const meta = EXT_META[ext] || { label: ext.toUpperCase() || "FILE", color: "#475569" };
    const sizeText = formatSize(msg.mediaData?.fileSize);

    const handleDownload = useCallback(async (event?: React.MouseEvent) => {
        event?.stopPropagation();
        if (downloading) return;
        setDownloading(true);
        try {
            const blob = await resolveBlob(msg);
            const objectUrl = blob ? URL.createObjectURL(blob) : (resolvedUrl || rawUrl);
            try {
                await downloadUrl(objectUrl, fileName);
            } finally {
                if (blob) setTimeout(() => URL.revokeObjectURL(objectUrl), 1500);
            }
        } catch (error) {
            console.warn("[chat-file] 下载失败", error);
        } finally {
            setDownloading(false);
        }
    }, [downloading, fileName, msg, rawUrl, resolvedUrl]);

    if (expired) {
        return (
            <div className={styles.card}>
                <span className={styles.icon} style={{ background: meta.color }}>{meta.label}</span>
                <span className={styles.body}>
                    <span className={styles.name}>{fileName}</span>
                    <span className={styles.meta}>文件已清理</span>
                </span>
            </div>
        );
    }

    return (
        <>
            <div
                className={styles.card}
                role="button"
                tabIndex={0}
                onClick={() => setOpen(true)}
                onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") setOpen(true); }}
            >
                <span className={styles.icon} style={{ background: meta.color }}>{meta.label}</span>
                <span className={styles.body}>
                    <span className={styles.name} title={fileName}>{fileName}</span>
                    <span className={styles.meta}>
                        {sizeText ? `${sizeText} · ` : ""}{msg.mediaData?.generatedByAI ? "AI 生成" : "文件"}
                    </span>
                </span>
                <button
                    type="button"
                    className={styles.download}
                    aria-label="保存文件"
                    onClick={(event) => void handleDownload(event)}
                    disabled={downloading}
                >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                        <polyline points="7 10 12 15 17 10" />
                        <line x1="12" y1="15" x2="12" y2="3" />
                    </svg>
                </button>
            </div>

            {open && typeof document !== "undefined" && createPortal(
                <FilePreviewModal
                    msg={msg}
                    fileName={fileName}
                    ext={ext}
                    onClose={() => setOpen(false)}
                    onDownload={() => void handleDownload()}
                />,
                document.body,
            )}
        </>
    );
}

function FilePreviewModal({
    msg,
    fileName,
    ext,
    onClose,
    onDownload,
}: {
    msg: ChatMessage;
    fileName: string;
    ext: string;
    onClose: () => void;
    onDownload: () => void;
}) {
    const kind = previewKindOf(ext);
    const [html, setHtml] = useState("");
    const [pdfUrl, setPdfUrl] = useState("");
    const [error, setError] = useState("");

    useEffect(() => {
        let cancelled = false;
        const source = msg.mediaData?.fileText || "";
        if (kind === "markdown" && source) {
            void (async () => {
                try {
                    const [{ marked }, DOMPurify] = await Promise.all([
                        import("marked"),
                        import("dompurify").then(mod => mod.default),
                    ]);
                    const parsed = marked.parse(source, { async: false }) as string;
                    if (!cancelled) setHtml(DOMPurify.sanitize(parsed, { USE_PROFILES: { html: true } }));
                } catch {
                    if (!cancelled) setHtml("");
                }
            })();
        }
        if (kind === "pdf") {
            void (async () => {
                try {
                    const blob = await resolveBlob(msg);
                    if (!blob) throw new Error("文件数据不可用");
                    const url = URL.createObjectURL(blob);
                    if (cancelled) { URL.revokeObjectURL(url); return; }
                    setPdfUrl(url);
                } catch (err) {
                    if (!cancelled) setError(err instanceof Error ? err.message : String(err));
                }
            })();
        }
        return () => {
            cancelled = true;
            if (pdfUrl) URL.revokeObjectURL(pdfUrl);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [kind, msg]);

    return (
        <div className={styles.overlay} onClick={onClose}>
            <div className={styles.dialog} onClick={(event) => event.stopPropagation()}>
                <header className={styles.header}>
                    <div className={styles.headerText}>
                        <strong>{fileName}</strong>
                        <span>{formatSize(msg.mediaData?.fileSize) || "文件"} · {ext.toUpperCase()}</span>
                    </div>
                    <div className={styles.headerActions}>
                        <button type="button" className={styles.primary} onClick={onDownload}>保存到本地</button>
                        <button type="button" className={styles.ghost} onClick={onClose}>关闭</button>
                    </div>
                </header>

                <div className={styles.content}>
                    {error ? <p className={styles.error}>{error}</p> : null}

                    {kind === "markdown" && (
                        html
                            ? <div className={styles.markdown} dangerouslySetInnerHTML={{ __html: html }} />
                            : <pre className={styles.pre}>{msg.mediaData?.fileText || ""}</pre>
                    )}

                    {kind === "text" && (
                        <pre className={styles.pre}>{msg.mediaData?.fileText || "（没有可预览的文本，请下载查看）"}</pre>
                    )}

                    {kind === "pdf" && (
                        pdfUrl ? <PdfPages url={pdfUrl} /> : <p className={styles.hint}>正在渲染 PDF…</p>
                    )}

                    {kind === "unsupported" && (
                        <div className={styles.hint}>
                            <p>{ext === "docx" || ext === "xlsx" ? "这类格式不支持在聊天里直接预览排版。" : "该格式暂不支持预览。"}</p>
                            {msg.mediaData?.fileText ? (
                                <pre className={styles.pre}>{msg.mediaData.fileText}</pre>
                            ) : null}
                            <p>点右上角「保存到本地」用系统应用打开。</p>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

function PdfPages({ url }: { url: string }) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    useEffect(() => {
        let cancelled = false;
        const host = hostRef.current;
        if (!host) return;
        void (async () => {
            try {
                const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
                pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
                const data = await fetch(url).then(response => response.arrayBuffer());
                const doc = await pdfjs.getDocument({ data }).promise;
                const pages = Math.min(3, doc.numPages);
                host.innerHTML = "";
                for (let index = 1; index <= pages; index += 1) {
                    if (cancelled) return;
                    const page = await doc.getPage(index);
                    const viewport = page.getViewport({ scale: 1.4 });
                    const canvas = document.createElement("canvas");
                    canvas.width = Math.floor(viewport.width);
                    canvas.height = Math.floor(viewport.height);
                    canvas.className = styles.pdfCanvas;
                    const context = canvas.getContext("2d");
                    if (!context) continue;
                    await page.render({ canvasContext: context, viewport }).promise;
                    host.appendChild(canvas);
                }
                if (doc.numPages > pages) {
                    const more = document.createElement("p");
                    more.className = styles.hint;
                    more.textContent = `共 ${doc.numPages} 页，这里只预览前 ${pages} 页，完整内容请下载。`;
                    host.appendChild(more);
                }
                if (!cancelled) setLoading(false);
            } catch (err) {
                if (!cancelled) {
                    setError(err instanceof Error ? err.message : String(err));
                    setLoading(false);
                }
            }
        })();
        return () => { cancelled = true; };
    }, [url]);

    if (error) return <p className={styles.error}>PDF 预览失败：{error}</p>;
    return (
        <div className={styles.pdfWrap}>
            {loading ? <p className={styles.hint}>正在渲染 PDF…</p> : null}
            <div ref={hostRef} className={styles.pdfPages} />
        </div>
    );
}
