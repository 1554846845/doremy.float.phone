// lib/tool-result-compact.ts
// 工具结果进模型上下文之前先瘦身。
//
// 典型问题：小红书详情接口一次返回几十 KB 的 JSON，里面全是带签名参数的图片
// 长链接、评论列表和内部字段。原样塞进下一轮请求，轻则让请求体暴涨、首字延迟
// 变长，重则直接 413/503/超时，表现为「工具调用完就卡死」。
//
// 这里做三件事：
//   1) 丢掉无用/敏感字段（token、签名、share_url、raw、html 等）
//   2) 长 URL 去掉 query/hash，只留 origin+path 并截断
//   3) 数组限长、字符串限长，最后整体再限一次总字符数

const DROP_KEY_RE = /^(?:xsec_?token|xsec_?source|token|access_?token|refresh_?token|signature|sign|cookie|authorization|share_?url|share_?link|trace_?id|request_?id|raw|raw_?html|html|headers|debug)$/i;

const DEFAULT_MAX_CHARS = 6000;
const MAX_ARRAY_ITEMS = 8;
const MAX_OBJECT_KEYS = 40;
const MAX_STRING_CHARS = 500;
const MAX_URL_CHARS = 160;
const MAX_DEPTH = 6;

/** 把长链接压成 origin + path，并去掉签名 query；保留一点可读性。 */
export function shortenUrl(value: string): string {
    try {
        const url = new URL(value);
        const combined = `${url.origin}${url.pathname}`;
        return combined.length > MAX_URL_CHARS ? `${combined.slice(0, MAX_URL_CHARS)}…` : combined;
    } catch {
        return value.length > MAX_URL_CHARS ? `${value.slice(0, MAX_URL_CHARS)}…` : value;
    }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalize(value: unknown, depth: number): unknown {
    if (depth > MAX_DEPTH) return "[…]";
    if (typeof value === "string") {
        if (value.startsWith("data:")) return "[内嵌图片数据已省略]";
        if (/^https?:\/\//i.test(value)) return shortenUrl(value);
        if (value.length > MAX_STRING_CHARS) return `${value.slice(0, MAX_STRING_CHARS)}…`;
        return value;
    }
    if (Array.isArray(value)) {
        const items = value.slice(0, MAX_ARRAY_ITEMS).map(item => normalize(item, depth + 1));
        if (value.length > MAX_ARRAY_ITEMS) items.push(`…还有 ${value.length - MAX_ARRAY_ITEMS} 项`);
        return items;
    }
    if (isPlainObject(value)) {
        const result: Record<string, unknown> = {};
        let kept = 0;
        for (const [key, item] of Object.entries(value)) {
            if (DROP_KEY_RE.test(key)) continue;
            if (kept >= MAX_OBJECT_KEYS) break;
            result[key] = normalize(item, depth + 1);
            kept++;
        }
        return result;
    }
    return value;
}

function hardTruncate(text: string, maxChars: number): { text: string; truncated: boolean } {
    if (text.length <= maxChars) return { text, truncated: false };
    const head = Math.floor(maxChars * 0.75);
    const tail = maxChars - head - 40;
    return {
        text: `${text.slice(0, head)}\n…（中间省略 ${text.length - head - tail} 字符）…\n${text.slice(-tail)}`,
        truncated: true,
    };
}

/**
 * 把工具返回的原始内容压成适合放进提示词的一段文本。
 * 不是 JSON 的文本（纯文本/错误信息）也会做 URL 缩短与长度截断。
 */
export function compactToolResultText(toolName: string, raw: unknown, maxChars = DEFAULT_MAX_CHARS): string {
    if (raw === null || raw === undefined) return "";
    const text = typeof raw === "string" ? raw : (() => {
        try { return JSON.stringify(raw); } catch { return String(raw); }
    })();

    if (!text.trim()) return "";
    if (text.length <= 300) return text;

    let compacted = text;
    const trimmed = text.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        try {
            const parsed = JSON.parse(trimmed);
            compacted = JSON.stringify(normalize(parsed, 0));
        } catch {
            // JSON 不完整（被中转截断）：退化成文本处理
        }
    }

    if (compacted === text) {
        // 纯文本：只压缩长 URL，避免一屏全是带签名的链接
        compacted = text.replace(/https?:\/\/[^\s"'<>]+/g, (match) => shortenUrl(match));
    }

    const { text: finalText, truncated } = hardTruncate(compacted, maxChars);
    const saved = Math.max(0, text.length - finalText.length);
    const note = truncated || saved > 500
        ? `【工具结果已精简：原始 ${text.length} 字符，本次传入 ${finalText.length} 字符】\n`
        : "";
    return `${note}${finalText}`;
}
