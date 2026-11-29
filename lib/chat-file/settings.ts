// lib/chat-file/settings.ts
// 文件发送总开关。默认开启；后续要在设置页暴露时直接调 setter 即可。

import { kvGet, kvSet } from "@/lib/kv-db";

const KEY = "ai_phone_chat_file_send_v1";

export function isChatFileSendEnabled(): boolean {
    const raw = kvGet(KEY);
    if (raw === null || raw === "") return true;
    return raw !== "0";
}

export function setChatFileSendEnabled(enabled: boolean): void {
    kvSet(KEY, enabled ? "1" : "0");
}
