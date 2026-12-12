// lib/chat-file/parse.ts
// 从 AI 原文里提取 <chat_file>…</chat_file> 块。
//
// 设计要点：
// - 先提取再交给后面的富媒体解析：文件正文里可能包含 [状态栏]、```html、竖线表格，
//   不能被后续解析器误伤，所以用 \u0000 占位符替换，最后按占位符还原成文件气泡。
// - 未闭合的标签（模型被截断）整段丢弃并给出告警，避免把半个标签渲染进聊天气泡。
// - 文件名做路径穿越/非法字符清洗，扩展名走白名单。

import {
    MAX_CHAT_FILE_CHARS,
    normalizeChatFileExt,
    type ChatFileExt,
    type ChatFileSpec,
} from "./types";

export const CHAT_FILE_TOKEN_PREFIX = "\u0000CFILE:";
export const CHAT_FILE_TOKEN_SUFFIX = "\u0000";

const COMPLETE_TAG_RE = /<chat_file\b([^>]*)>([\s\S]*?)<\/chat_file\s*>/gi;
const OPEN_TAG_RE = /<chat_file\b[^>]*>/i;
const ATTR_RE = /([a-zA-Z_][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

const FORBIDDEN_NAME_CHARS = /[\\/:*?"<>|\u0000-\u001f]/g;

function attrMap(raw: string): Record<string, string> {
    const map: Record<string, string> = {};
    let match: RegExpExecArray | null;
    ATTR_RE.lastIndex = 0;
    while ((match = ATTR_RE.exec(raw)) !== null) {
        map[match[1].toLowerCase()] = (match[2] ?? match[3] ?? "").trim();
    }
    return map;
}

function extensionOf(name: string): string {
    const dot = name.lastIndexOf(".");
    return dot >= 0 ? name.slice(dot + 1) : "";
}

/** 清洗文件名：去掉路径、非法字符、超长截断，并保证扩展名在白名单里。 */
export function sanitizeChatFileName(rawName: string, declaredFormat?: string): { fileName: string; ext: ChatFileExt } {
    // 先按路径取最后一段（模型偶尔会写 ../x.md 或 C:\x.md），再清非法字符。
    let name = String(rawName || "").trim().split(/[\\/]/).pop() || "";
    name = name.replace(FORBIDDEN_NAME_CHARS, "");
    name = name.replace(/^\.+/, "").replace(/\s+/g, " ").trim();

    const ext = normalizeChatFileExt(extensionOf(name) || declaredFormat || "txt");
    let base = name;
    if (extensionOf(name)) {
        base = name.slice(0, name.lastIndexOf("."));
    } else if (declaredFormat) {
        base = base.replace(new RegExp(`\\.${declaredFormat}$`, "i"), "");
    }
    base = base.trim().replace(/[.\s]+$/, "") || "ai_file";
    if (base.length > 64) base = base.slice(0, 64).trim() || "ai_file";
    return { fileName: `${base}.${ext}`, ext };
}

export type ChatFileExtraction = {
    cleaned: string;
    specs: ChatFileSpec[];
    warnings: string[];
};

/** 提取所有文件块，把原文替换成占位符，并返回完整文件描述。 */
export function extractChatFileBlocks(raw: string): ChatFileExtraction {
    const specs: ChatFileSpec[] = [];
    const warnings: string[] = [];
    if (!raw || raw.indexOf("<chat_file") < 0) {
        return { cleaned: raw, specs, warnings };
    }

    let cleaned = raw.replace(COMPLETE_TAG_RE, (full, attrRaw: string, body: string) => {
        const attrs = attrMap(attrRaw);
        const { fileName, ext } = sanitizeChatFileName(attrs.name || attrs.filename || "", attrs.format);
        let content = String(body ?? "").replace(/^\n+/, "").replace(/\s+$/, "");
        let truncated = false;
        if (content.length > MAX_CHAT_FILE_CHARS) {
            content = content.slice(0, MAX_CHAT_FILE_CHARS);
            truncated = true;
            warnings.push(`文件「${fileName}」正文超过 ${MAX_CHAT_FILE_CHARS} 字符，已截断。`);
        }
        if (!content.trim()) {
            warnings.push(`文件「${fileName}」正文为空，已忽略。`);
            return "";
        }
        if (ext === "txt" && attrs.format && !["txt", "text", "plain"].includes(attrs.format.toLowerCase())) {
            warnings.push(`文件「${fileName}」的格式不受支持，已按 .txt 生成。`);
        }
        const token = `${CHAT_FILE_TOKEN_PREFIX}${specs.length}${CHAT_FILE_TOKEN_SUFFIX}`;
        specs.push({ fileName, ext, content, format: attrs.format, truncated });
        return `\n\n${token}\n\n`;
    });

    // 模型被截断时会留下一个没有闭合的开标签：整段丢弃，不能让它漏进气泡。
    if (OPEN_TAG_RE.test(cleaned)) {
        warnings.push("文件标签没有闭合（回复可能被截断），该文件已跳过。");
        cleaned = cleaned.replace(/<chat_file\b[\s\S]*$/i, "");
    }

    return { cleaned, specs, warnings };
}

/** 在纯文本段里找到占位符并切分，供解析器生成文件 part。 */
export function splitByChatFileTokens(text: string): Array<{ kind: "text"; value: string } | { kind: "file"; index: number }> {
    const result: Array<{ kind: "text"; value: string } | { kind: "file"; index: number }> = [];
    const re = new RegExp(`${CHAT_FILE_TOKEN_PREFIX}(\\d+)${CHAT_FILE_TOKEN_SUFFIX}`, "g");
    let last = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
        const before = text.slice(last, match.index);
        if (before.trim()) result.push({ kind: "text", value: before });
        result.push({ kind: "file", index: Number(match[1]) });
        last = match.index + match[0].length;
    }
    const tail = text.slice(last);
    if (tail.trim()) result.push({ kind: "text", value: tail });
    return result;
}
