// lib/chat-file/materialize.ts
// 把解析器产出的 "chat_file" 占位 part 变成真正的文件消息 part：
// 生成 Blob → 存媒体库 → 换成 media_file + media-store 引用。

import type { ParsedMessagePart } from "@/lib/rich-message-parser";
import { buildChatFile } from "./generate";
import { storeGeneratedChatFile } from "./store";
import { normalizeChatFileExt, type ChatFileSpec } from "./types";

export type MaterializeResult = {
    parts: ParsedMessagePart[];
    warnings: string[];
};

export async function materializeChatFileParts(parts: ParsedMessagePart[]): Promise<MaterializeResult> {
    const warnings: string[] = [];
    if (!parts.some((part) => part.mediaType === "chat_file")) {
        return { parts, warnings };
    }

    const result: ParsedMessagePart[] = [];
    for (const part of parts) {
        if (part.mediaType !== "chat_file") {
            result.push(part);
            continue;
        }
        const fileName = part.mediaData?.fileName || "ai_file.txt";
        const content = part.mediaData?.chatFileContent || "";
        const spec: ChatFileSpec = {
            fileName,
            ext: normalizeChatFileExt(part.mediaData?.fileExt || fileName.split(".").pop() || "txt"),
            content,
            format: part.mediaData?.chatFileFormat,
        };
        try {
            const generated = await buildChatFile(spec);
            const stored = await storeGeneratedChatFile(generated);
            result.push({
                content: generated.fileName,
                mediaType: "media_file",
                mediaUrl: stored.ref,
                mediaData: {
                    fileType: "file",
                    fileName: generated.fileName,
                    fileExt: generated.fileName.split(".").pop() || spec.ext,
                    mimeType: stored.mimeType,
                    fileSize: stored.size,
                    fileText: generated.previewText,
                    fileTextTruncated: generated.previewTruncated,
                    generatedByAI: true,
                },
            });
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            console.warn("[chat-file] 生成失败", fileName, error);
            warnings.push(`文件「${fileName}」生成失败：${reason}`);
            // 不让整轮回复消失：降级成一句可见的说明。
            result.push({ content: `（文件「${fileName}」没生成成功：${reason}）` });
        }
    }
    return { parts: result, warnings };
}
