// lib/chat-file/store.ts
// 生成好的文件落到媒体库（AiPhoneMediaCacheDB，category=file），
// 聊天消息里只保留 media-store:// 引用 + 轻量元数据。

import { retainMediaRef, storeMediaBlob } from "@/lib/media-cache-storage";
import type { GeneratedChatFile } from "./types";

export type StoredChatFile = {
    ref: string;
    size: number;
    mimeType: string;
};

export async function storeGeneratedChatFile(file: GeneratedChatFile): Promise<StoredChatFile> {
    const ref = await storeMediaBlob(file.blob, file.mimeType, "file");
    try {
        // 再挂一道显式保留，防止通用清理把刚生成的文件当孤儿删掉。
        await retainMediaRef(ref, "chat:generated-file");
    } catch (error) {
        console.warn("[chat-file] 保留媒体引用失败", error);
    }
    return { ref, size: file.size, mimeType: file.mimeType };
}
