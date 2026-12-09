import type { NativeTimelineEntry } from "../short-term-assembler";

// A phone conversation that explicitly recalled a game stays visible in chat,
// but neither that user message nor the corresponding replies are promoted to
// the ordinary long-term/core memory pipeline.
export function excludeGameRecallTurns(entries: NativeTimelineEntry[], ids: Set<string>): NativeTimelineEntry[] {
    const suppressReplies = new Map<string, boolean>();
    return entries.filter(entry => {
        if (entry.sourceApp !== "chat" || entry.sourceDetail !== "direct") return true;
        const session = entry.sessionId || "";
        if (entry.authorType === "user") {
            const suppress = ids.has(entry.id) || /泰拉瑞亚|星露谷|terraria|stardew/i.test(entry.content);
            suppressReplies.set(session, suppress);
            return !suppress;
        }
        return !suppressReplies.get(session);
    });
}
