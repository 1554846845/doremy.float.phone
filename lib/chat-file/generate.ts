// lib/chat-file/generate.ts
// 纯前端把 AI 输出的正文编译成真正的文件 Blob。
// 所有重依赖（docx / exceljs / jspdf / html2canvas）都动态 import，
// 只有真的发文件时才加载，不影响聊天首屏。

import {
    CHAT_FILE_MIME,
    MAX_CHAT_FILE_BYTES,
    MAX_CHAT_FILE_PREVIEW_CHARS,
    MAX_PDF_PAGES,
    type ChatFileSpec,
    type GeneratedChatFile,
} from "./types";

function blobOf(content: string, mime: string): Blob {
    return new Blob([content], { type: mime });
}

function previewOf(content: string): { previewText: string; previewTruncated: boolean } {
    const text = content.trim();
    if (text.length <= MAX_CHAT_FILE_PREVIEW_CHARS) return { previewText: text, previewTruncated: false };
    return { previewText: text.slice(0, MAX_CHAT_FILE_PREVIEW_CHARS), previewTruncated: true };
}

function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

// ── Markdown 轻解析（DOCX / XLSX 共用） ────────────────

type MdBlock =
    | { type: "heading"; level: number; text: string }
    | { type: "paragraph"; text: string }
    | { type: "bullet"; text: string; level: number }
    | { type: "code"; text: string }
    | { type: "table"; rows: string[][] };

function splitTableRow(line: string): string[] {
    return line.replace(/^\s*\|/, "").replace(/\|\s*$/, "").split("|").map(cell => cell.trim());
}

function isTableSeparator(line: string): boolean {
    return /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(line) && line.includes("-");
}

export function parseMarkdownBlocks(markdown: string): MdBlock[] {
    const lines = markdown.replace(/\r\n/g, "\n").split("\n");
    const blocks: MdBlock[] = [];
    let index = 0;
    while (index < lines.length) {
        const line = lines[index];
        if (!line.trim()) { index += 1; continue; }

        if (/^```/.test(line.trim())) {
            const code: string[] = [];
            index += 1;
            while (index < lines.length && !/^```/.test(lines[index].trim())) {
                code.push(lines[index]);
                index += 1;
            }
            index += 1;
            blocks.push({ type: "code", text: code.join("\n") });
            continue;
        }

        const heading = /^(#{1,6})\s+(.*)$/.exec(line);
        if (heading) {
            blocks.push({ type: "heading", level: heading[1].length, text: heading[2].trim() });
            index += 1;
            continue;
        }

        if (line.trim().startsWith("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
            const rows: string[][] = [splitTableRow(line)];
            index += 2;
            while (index < lines.length && lines[index].trim().startsWith("|")) {
                rows.push(splitTableRow(lines[index]));
                index += 1;
            }
            blocks.push({ type: "table", rows });
            continue;
        }

        const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(line);
        if (bullet) {
            blocks.push({ type: "bullet", text: bullet[2].trim(), level: Math.min(2, Math.floor(bullet[1].length / 2)) });
            index += 1;
            continue;
        }

        const paragraph: string[] = [line.trim()];
        index += 1;
        while (index < lines.length && lines[index].trim() && !/^(#{1,6}\s|\s*[-*+]\s|\s*\|)/.test(lines[index])) {
            paragraph.push(lines[index].trim());
            index += 1;
        }
        blocks.push({ type: "paragraph", text: paragraph.join(" ") });
    }
    return blocks;
}

// ── DOCX ──────────────────────────────────────────────

async function buildDocx(spec: ChatFileSpec): Promise<Blob> {
    const docx = await import("docx");
    const { Document, Packer, Paragraph, TextRun, HeadingLevel, Table, TableRow, TableCell, WidthType, AlignmentType } = docx;
    const blocks = parseMarkdownBlocks(spec.content);
    const children: Array<InstanceType<typeof Paragraph> | InstanceType<typeof Table>> = [];

    const headingLevels: Record<number, (typeof HeadingLevel)[keyof typeof HeadingLevel]> = {
        1: HeadingLevel.HEADING_1,
        2: HeadingLevel.HEADING_2,
        3: HeadingLevel.HEADING_3,
        4: HeadingLevel.HEADING_4,
        5: HeadingLevel.HEADING_5,
        6: HeadingLevel.HEADING_6,
    };

    for (const block of blocks) {
        if (block.type === "heading") {
            children.push(new Paragraph({
                heading: headingLevels[block.level] ?? HeadingLevel.HEADING_6,
                children: [new TextRun({ text: block.text, bold: true })],
                spacing: { before: 200, after: 120 },
            }));
        } else if (block.type === "bullet") {
            children.push(new Paragraph({
                bullet: { level: block.level },
                children: [new TextRun(block.text)],
                spacing: { after: 60 },
            }));
        } else if (block.type === "code") {
            for (const line of block.text.split("\n")) {
                children.push(new Paragraph({
                    children: [new TextRun({ text: line, font: "Consolas", size: 18 })],
                    spacing: { after: 0 },
                }));
            }
        } else if (block.type === "table") {
            const rows = block.rows.map((cells, rowIndex) => new TableRow({
                tableHeader: rowIndex === 0,
                children: cells.map(cell => new TableCell({
                    width: { size: Math.floor(100 / Math.max(1, cells.length)), type: WidthType.PERCENTAGE },
                    children: [new Paragraph({
                        children: [new TextRun({ text: cell, bold: rowIndex === 0 })],
                        alignment: AlignmentType.LEFT,
                    })],
                })),
            }));
            children.push(new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE } }));
            children.push(new Paragraph({ children: [], spacing: { after: 120 } }));
        } else {
            children.push(new Paragraph({
                children: [new TextRun(block.text)],
                spacing: { after: 120, line: 320 },
            }));
        }
    }

    const title = spec.fileName.replace(/\.[^.]+$/, "");
    const doc = new Document({
        creator: "Float Phone",
        title,
        sections: [{ properties: {}, children }],
    });
    return Packer.toBlob(doc);
}

// ── XLSX ──────────────────────────────────────────────

function jsonRows(content: string): string[][] | null {
    const trimmed = content.trim();
    if (!trimmed.startsWith("[") && !trimmed.startsWith("{")) return null;
    try {
        const data = JSON.parse(trimmed) as unknown;
        const list = Array.isArray(data) ? data : [data];
        if (list.length === 0) return null;
        const objects = list.filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null && !Array.isArray(item));
        if (objects.length === 0) {
            return list.map((item) => [String(item)]);
        }
        const headers = Array.from(new Set(objects.flatMap((item) => Object.keys(item))));
        return [headers, ...objects.map((item) => headers.map((key) => {
            const value = item[key];
            if (value === null || value === undefined) return "";
            if (typeof value === "object") return JSON.stringify(value);
            return String(value);
        }))];
    } catch {
        return null;
    }
}

function tablesFromMarkdown(content: string): string[][][] {
    const tables: string[][][] = [];
    const lines = content.replace(/\r\n/g, "\n").split("\n");
    let index = 0;
    while (index < lines.length) {
        if (lines[index].trim().startsWith("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
            const rows: string[][] = [splitTableRow(lines[index])];
            index += 2;
            while (index < lines.length && lines[index].trim().startsWith("|")) {
                rows.push(splitTableRow(lines[index]));
                index += 1;
            }
            tables.push(rows);
            continue;
        }
        index += 1;
    }
    return tables;
}

async function buildXlsx(spec: ChatFileSpec): Promise<Blob> {
    const mod: unknown = await import("exceljs");
    const ExcelJS = ((mod as { default?: unknown }).default ?? mod) as {
        Workbook: new () => {
            addWorksheet: (name: string) => {
                addRow: (row: unknown[]) => { font?: unknown };
                getRow: (index: number) => { font: unknown; fill?: unknown };
                getColumn: (index: number) => { width?: number };
                columns?: Array<{ width?: number }>;
                rowCount: number;
            };
            xlsx: { writeBuffer: () => Promise<unknown> };
        };
    };

    const workbook = new ExcelJS.Workbook();
    let sheets: string[][][] = [];

    const fromJson = jsonRows(spec.content);
    if (fromJson) {
        sheets = [fromJson];
    } else {
        sheets = tablesFromMarkdown(spec.content);
        if (sheets.length === 0) {
            // 没有表格：按行拆列（制表符/逗号），至少让内容落进 Excel。
            sheets = [spec.content.split(/\r?\n/).filter((line) => line.trim()).map((line) => {
                if (line.includes("\t")) return line.split("\t");
                if (line.split(",").length > 1) return line.split(",").map((cell) => cell.trim());
                return [line];
            })];
        }
    }

    sheets.slice(0, 8).forEach((rows, sheetIndex) => {
        const worksheet = workbook.addWorksheet(`Sheet${sheetIndex + 1}`);
        const width = Math.max(1, ...rows.map((row) => row.length));
        for (let col = 0; col < width; col++) {
            const maxLen = Math.max(8, ...rows.map((row) => String(row[col] ?? "").length));
            worksheet.getColumn(col + 1).width = Math.min(40, maxLen + 2);
        }
        rows.forEach((row, rowIndex) => {
            const added = worksheet.addRow(row);
            if (rowIndex === 0) {
                added.font = { bold: true };
            }
        });
    });

    const buffer = await workbook.xlsx.writeBuffer();
    return new Blob([buffer as unknown as ArrayBuffer], { type: CHAT_FILE_MIME.xlsx });
}

// ── PDF（HTML → canvas → 分页） ───────────────────────

async function buildPdfHtml(spec: ChatFileSpec): Promise<string> {
    if (spec.ext === "md" || spec.ext === "markdown") {
        try {
            const { marked } = await import("marked");
            const parsed = marked.parse(spec.content, { async: false }) as string;
            const DOMPurify = (await import("dompurify")).default;
            // 外链图片会污染 canvas（CORS），导致导出 PDF 时 toDataURL 抛错；
            // 文件内容以文字为主，直接去掉 <img> 最稳。
            return DOMPurify.sanitize(parsed, { USE_PROFILES: { html: true } }).replace(/<img\b[^>]*>/gi, "");
        } catch {
            // 落回纯文本
        }
    }
    if (spec.ext === "html") {
        try {
            const DOMPurify = (await import("dompurify")).default;
            return DOMPurify.sanitize(spec.content, { USE_PROFILES: { html: true } }).replace(/<img\b[^>]*>/gi, "");
        } catch {
            // ignore
        }
    }
    return `<pre>${escapeHtml(spec.content)}</pre>`;
}

async function buildPdf(spec: ChatFileSpec): Promise<Blob> {
    const [{ jsPDF }, html2canvasModule] = await Promise.all([
        import("jspdf"),
        import("html2canvas"),
    ]);
    const html2canvas = html2canvasModule.default;
    const body = await buildPdfHtml(spec);

    const host = document.createElement("div");
    host.setAttribute("data-chat-file-pdf", "1");
    host.style.cssText = [
        "position:fixed", "left:-10000px", "top:0", "width:794px",
        "padding:48px", "box-sizing:border-box", "background:#ffffff", "color:#111111",
        "font-family:'PingFang SC','Microsoft YaHei','Noto Sans CJK SC','Hiragino Sans GB',system-ui,sans-serif",
        "font-size:14px", "line-height:1.8", "word-break:break-word",
    ].join(";");
    host.innerHTML = `<style>
        h1{font-size:24px;margin:0 0 16px}
        h2{font-size:20px;margin:20px 0 10px}
        h3{font-size:17px;margin:16px 0 8px}
        p{margin:0 0 10px}
        ul,ol{margin:0 0 10px 22px}
        pre{white-space:pre-wrap;word-break:break-word;font-family:Consolas,monospace;font-size:12px;background:#f5f6f8;padding:10px;border-radius:6px}
        table{border-collapse:collapse;width:100%;margin:0 0 12px}
        th,td{border:1px solid #d0d5dd;padding:6px 8px;font-size:12px;text-align:left}
        th{background:#f2f4f7}
        img{max-width:100%}
    </style>${body}`;
    document.body.appendChild(host);
    try {
        const canvas = await html2canvas(host, {
            scale: 2,
            backgroundColor: "#ffffff",
            logging: false,
            useCORS: true,
            windowWidth: 794,
        });
        const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
        const pageWidthMm = 210;
        const pageHeightMm = 297;
        const pxPerMm = canvas.width / pageWidthMm;
        const pageHeightPx = Math.floor(pageHeightMm * pxPerMm);
        const totalPages = Math.ceil(canvas.height / pageHeightPx);
        if (totalPages > MAX_PDF_PAGES) {
            throw new Error(`PDF 超过 ${MAX_PDF_PAGES} 页，请精简内容或拆成多个文件。`);
        }
        for (let page = 0; page < totalPages; page += 1) {
            const sliceHeight = Math.min(pageHeightPx, canvas.height - page * pageHeightPx);
            const slice = document.createElement("canvas");
            slice.width = canvas.width;
            slice.height = sliceHeight;
            const ctx = slice.getContext("2d");
            if (!ctx) throw new Error("PDF 渲染失败：无法创建画布");
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, slice.width, slice.height);
            ctx.drawImage(canvas, 0, page * pageHeightPx, canvas.width, sliceHeight, 0, 0, canvas.width, sliceHeight);
            const image = slice.toDataURL("image/jpeg", 0.92);
            if (page > 0) pdf.addPage();
            pdf.addImage(image, "JPEG", 0, 0, pageWidthMm, sliceHeight / pxPerMm);
        }
        return pdf.output("blob");
    } finally {
        host.remove();
    }
}

// ── 入口 ──────────────────────────────────────────────

export async function buildChatFile(spec: ChatFileSpec): Promise<GeneratedChatFile> {
    const mimeType = CHAT_FILE_MIME[spec.ext] ?? "application/octet-stream";
    let blob: Blob;

    switch (spec.ext) {
        case "docx":
            blob = await buildDocx(spec);
            break;
        case "xlsx":
            blob = await buildXlsx(spec);
            break;
        case "pdf":
            blob = await buildPdf(spec);
            break;
        case "csv":
            // Excel 打开 UTF-8 CSV 需要 BOM，否则中文乱码。
            blob = blobOf(`\uFEFF${spec.content}`, mimeType);
            break;
        case "json": {
            try {
                JSON.parse(spec.content);
                blob = blobOf(spec.content, mimeType);
            } catch {
                blob = blobOf(spec.content, "text/plain;charset=utf-8");
            }
            break;
        }
        case "html": {
            const html = /<html[\s>]/i.test(spec.content)
                ? spec.content
                : `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(spec.fileName)}</title></head><body>${spec.content}</body></html>`;
            blob = blobOf(html, mimeType);
            break;
        }
        default:
            blob = blobOf(spec.content, mimeType);
    }

    if (blob.size > MAX_CHAT_FILE_BYTES) {
        throw new Error(`文件超过 ${Math.round(MAX_CHAT_FILE_BYTES / 1024 / 1024)}MB 上限，请精简内容。`);
    }

    const preview = previewOf(spec.content);
    return {
        blob,
        mimeType: blob.type || mimeType,
        fileName: spec.fileName,
        previewText: spec.ext === "pdf" ? undefined : preview.previewText,
        previewTruncated: spec.ext === "pdf" ? undefined : preview.previewTruncated,
        size: blob.size,
    };
}
