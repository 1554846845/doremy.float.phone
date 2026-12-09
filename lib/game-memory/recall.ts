// Game experiences stay in their own stores. Only relevant excerpts are returned
// as ordinary context; this module never copies anything into chat memory.
import { listGameDialogue, listGameMemories } from "./storage";
import { loadInstalledCustomApps, readCustomAppCollection } from "../custom-app-storage";

type RecallRow = { game: string; text: string; at: string; score?: number };
const GENERIC = new Set(["我们", "你们", "刚才", "时候", "现在", "什么", "那个", "这个", "一起", "记得", "游戏", "小澪", "是不是", "之前", "还是"]);

export function gameRecallTerms(input: string): string[] {
    const terms = new Set<string>();
    for (const chunk of input.toLowerCase().match(/[\u4e00-\u9fff]+|[a-z0-9]{3,}/g) ?? []) {
        if (/^[a-z0-9]+$/.test(chunk)) { terms.add(chunk); continue; }
        for (let i = 0; i + 1 < chunk.length; i++) {
            const word = chunk.slice(i, i + 2);
            if (!GENERIC.has(word)) terms.add(word);
        }
    }
    return [...terms];
}

export function selectGameRecall(rows: RecallRow[], query: string, limit = 6): RecallRow[] {
    const terms = gameRecallTerms(query);
    if (!terms.length) return [];
    const wantsTerraria = /泰拉瑞亚|terraria/i.test(query);
    const wantsStardew = /星露谷|stardew/i.test(query);
    const scoped = wantsTerraria === wantsStardew ? rows : rows.filter(row => row.game === (wantsTerraria ? "terraria" : "stardew"));
    return scoped.map(row => {
        const text = row.text.toLowerCase();
        return { ...row, score: terms.reduce((sum, term) => sum + (text.includes(term) ? 1 : 0), 0) };
    }).filter(row => (row.score ?? 0) >= 2)
        .sort((a, b) => (b.score ?? 0) - (a.score ?? 0) || b.at.localeCompare(a.at))
        .slice(0, limit);
}

export async function recallGameContext(characterId: string, query: string): Promise<string> {
    if (!characterId || !query.trim()) return "";
    const [summaries, dialogue] = await Promise.all([listGameMemories(characterId), listGameDialogue(characterId)]);
    const rows: RecallRow[] = summaries.map(entry => ({ game: entry.game || "terraria", text: entry.content, at: entry.createdAt }));
    for (const row of dialogue) {
        rows.push({game: row.game, at: row.at, text: `玩家：${row.playerText}\n你：${row.reply}`});
    }
    const ids = new Set<string>(["terraria.channel"]);
    for (const app of loadInstalledCustomApps()) {
        if (app.manifest?.id === "terraria.channel" || app.id === "terraria.channel" || app.id.startsWith("app_terraria.channel_")) ids.add(app.id);
    }
    for (const id of ids) {
        // Channel summaries remain in the channel's own storage. Read them as
        // recall context only; never import them into the main memory vault.
        for (const row of readCustomAppCollection(id, "game_short_memory")) {
            if (String(row.characterId || "") !== characterId || row.game !== "terraria") continue;
            if (Array.isArray(row.turns)) {
                for (const item of row.turns) {
                    if (!item || typeof item !== "object") continue;
                    const turn = item as Record<string, unknown>;
                    const text = String(turn.text || "").trim();
                    if (text) rows.push({ game: "terraria", at: String(turn.at || row.endAt || ""), text });
                }
                continue;
            }
            const content = String(row.content || "").trim();
            if (content) rows.push({ game: "terraria", at: String(row.endAt || row.createdAt || ""), text: content });
        }
        for (const row of readCustomAppCollection(id, "game_dialogue")) {
            if (String(row.characterId || "") !== characterId || (row.game && row.game !== "terraria")) continue;
            const player = String(row.playerText || "").trim();
            const reply = String(row.reply || "").trim();
            if (!player && !reply) continue;
            rows.push({game: "terraria", at: String(row.at || row.createdAt || ""), text: `玩家：${player}\n你：${reply}`});
        }
    }
    const unique = new Map<string, RecallRow>();
    for (const row of rows) if (!unique.has(`${row.game}\0${row.at}\0${row.text}`)) unique.set(`${row.game}\0${row.at}\0${row.text}`, row);
    let matches = selectGameRecall([...unique.values()], query);
    if (!matches.length && /刚才|刚刚|游戏里|游戏中|刚说/.test(query)) {
        const now = Date.now();
        const wantsTerraria = /泰拉瑞亚|terraria/i.test(query);
        const wantsStardew = /星露谷|stardew/i.test(query);
        matches = [...unique.values()].filter(row => {
            const at = Date.parse(row.at);
            return (wantsTerraria === wantsStardew || row.game === (wantsTerraria ? "terraria" : "stardew"))
                && Number.isFinite(at) && now >= at && now - at <= 2 * 60 * 60 * 1000;
        }).sort((a,b) => b.at.localeCompare(a.at)).slice(0, 3);
    }
    if (!matches.length) return "";
    return ["【按话题找回的游戏经历】以下是游戏中的对话或总结，用作回忆参考，并非现实中的事实或核心设定：",
        ...matches.map(row => `· [${row.game === "terraria" ? "泰拉瑞亚" : row.game}${row.at ? ` ${row.at}` : ""}] ${row.text.slice(0, 650)}`),
    ].join("\n").slice(0, 4000);
}
