// lib/chat-file/types.ts
// AI 生成文件的类型、上限与 MIME 约定。

export type ChatFileExt = "txt" | "md" | "markdown" | "json" | "html" | "csv" | "docx" | "xlsx" | "pdf";

export const CHAT_FILE_EXTS: ChatFileExt[] = ["txt", "md", "markdown", "json", "html", "csv", "docx", "xlsx", "pdf"];

/** 单文件正文上限（字符）：再大就不该塞进一条聊天回复里。 */
export const MAX_CHAT_FILE_CHARS = 200_000;
/** 生成后的二进制上限（20MB）。 */
export const MAX_CHAT_FILE_BYTES = 20 * 1024 * 1024;
/** PDF 最多渲染页数。 */
export const MAX_PDF_PAGES = 20;
/** 预览里最多回显的字符数。 */
export const MAX_CHAT_FILE_PREVIEW_CHARS = 20_000;

export const CHAT_FILE_MIME: Record<ChatFileExt, string> = {
    txt: "text/plain;charset=utf-8",
    md: "text/markdown;charset=utf-8",
    markdown: "text/markdown;charset=utf-8",
    json: "application/json;charset=utf-8",
    html: "text/html;charset=utf-8",
    csv: "text/csv;charset=utf-8",
    docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    pdf: "application/pdf",
};

export type ChatFileSpec = {
    fileName: string;
    ext: ChatFileExt;
    content: string;
    /** AI 在标签里声明的格式，仅用于兜底推断扩展名。 */
    format?: string;
    /** 正文是否因为超限被截断。 */
    truncated?: boolean;
};

export type GeneratedChatFile = {
    blob: Blob;
    mimeType: string;
    fileName: string;
    /** 供气泡/预览直接显示的文字内容（PDF 逐页渲染不需要）。 */
    previewText?: string;
    previewTruncated?: boolean;
    size: number;
};

export function isChatFileExt(value: string): value is ChatFileExt {
    return (CHAT_FILE_EXTS as string[]).includes(value);
}

export function normalizeChatFileExt(value: string): ChatFileExt {
    const ext = value.toLowerCase().replace(/^\./, "");
    if (ext === "htm") return "html";
    if (ext === "text") return "txt";
    if (ext === "markdown") return "markdown";
    return isChatFileExt(ext) ? ext : "txt";
}
