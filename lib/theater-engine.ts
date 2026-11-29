// lib/theater-engine.ts
// 「小剧场」生成引擎：角色人设 + 与私聊同源的世界书 + 可选记忆 → 平行世界短篇。
// 复用聊天引擎的流式请求（sendLLMStreamRequest），超时/中断/错误处理与聊天一致。

import { loadCharacters } from "./character-storage";
import {
    loadApiConfigs,
    loadBindingConfig,
    loadPresets,
    loadWorldBooks,
    resolveBinding,
    resolveUserIdentity,
} from "./settings-storage";
import { loadMemoryConfig } from "./memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { ChatEngineError, sendLLMRequest, sendLLMStreamRequest } from "./chat-engine";
import type { Character } from "./character-types";
import type { ApiConfig, PresetConfig } from "./settings-types";
import type { TheaterPerson, TheaterRecord, TheaterTone } from "./theater-storage";

const MAX_WORLD_BOOK_CHARS = 6000;
const MAX_PREVIOUS_CHAPTER_CHARS = 1600;
const MAX_PREVIOUS_CHAPTERS = 2;

export type TheaterStreamOptions = {
    signal?: AbortSignal;
    onDelta?: (text: string) => void;
    onReasoning?: (text: string) => void;
    /** 续写时用户临时补的一条新梗。 */
    extraPremise?: string;
};

const TONE_PROMPTS: Record<TheaterTone, string> = {
    warm: "温馨治愈：克制、有生活气，重在陪伴感，不要刻意煽情。",
    sweet: "甜：暧昧与心动，细节取胜，不要油腻、不要土味情话。",
    angst: "虐：遗憾与拉扯，情绪有来处，不要为虐而虐，也不要强行圆满。",
    auto: "按梗本身的气质决定基调，不要额外加戏。",
};

function personPrompt(person: TheaterPerson, characterName: string, userName: string): string {
    switch (person) {
        case "third":
            return `用第三人称叙述，用「${characterName}」和「${userName}」称呼两位主角。`;
        case "first_char":
            return `用第一人称，以「${characterName}」的视角和口吻叙述。`;
        case "first_user":
            return `用第一人称，以用户「${userName}」的视角叙述。`;
        default:
            return "人称随梗的气质自行选择；没有特别理由时用第三人称。";
    }
}

function resolveRuntime(characterId: string): {
    character: Character;
    config: ApiConfig;
    preset: PresetConfig | null;
    userName: string;
} {
    const character = loadCharacters().find((item) => item.id === characterId);
    if (!character) throw new ChatEngineError("找不到这个角色，可能已被删除。");

    const configs = loadApiConfigs();
    if (configs.length === 0) throw new ChatEngineError("还没有配置聊天 API，请先去「设置 → API 设置」添加。");
    const binding = resolveBinding(loadBindingConfig(), character.id, "chat");
    const config = configs.find((item) => item.id === binding.apiConfigId) || configs[0];
    const presets = loadPresets();
    const preset = presets.find((item) => item.builtIn) || presets[0] || null;
    const userIdentity = resolveUserIdentity(character.id, "chat");
    return { character, config, preset, userName: userIdentity?.name || "你" };
}

function buildWorldBookContext(premise: string): string {
    const books = loadWorldBooks();
    const blocks: string[] = [];
    let used = 0;
    for (const book of books) {
        for (const entry of book.entries || []) {
            if (entry.disable) continue;
            const content = (entry.content || "").trim();
            if (!content) continue;
            const keys = String(entry.key || "").split(/[,，]/).map((key) => key.trim()).filter(Boolean);
            const matched = entry.constant || keys.some((key) => premise.includes(key));
            if (!matched) continue;
            if (used + content.length > MAX_WORLD_BOOK_CHARS) break;
            blocks.push(`【${book.name}】\n${content}`);
            used += content.length;
        }
    }
    return blocks.join("\n\n");
}

function buildMessages(
    record: TheaterRecord,
    characterName: string,
    persona: string,
    userName: string,
    worldBookText: string,
    memoryText: string,
    chapterIndex: number,
    extraPremise: string,
): Array<{ role: "system" | "user"; content: string }> {
    const tone = TONE_PROMPTS[record.tone] || TONE_PROMPTS.auto;
    const person = personPrompt(record.person, characterName, userName);
    const previous = record.chapters
        .slice(Math.max(0, chapterIndex - MAX_PREVIOUS_CHAPTERS), chapterIndex)
        .map((chapter) => `【第 ${chapter.index + 1} 幕】\n${chapter.content.slice(-MAX_PREVIOUS_CHAPTER_CHARS)}`)
        .join("\n\n");

    const currentPremise = [record.premise, extraPremise].filter((item) => item && item.trim()).join("\n这一幕新增的梗：");

    const systemParts = [
        "# 平行世界小剧场",
        `你正在写一部与主线无关的独立短篇，主角是「${characterName}」和用户「${userName}」。这不是聊天，是小说正文。`,
        "",
        "# 角色（必须严格遵守）",
        persona || characterName,
        "",
        "# 用户",
        userName,
        "",
        "# 平行世界规则",
        "- 可以改变身份、时代、关系起点、相遇方式，但角色的性格、说话方式、核心欲望不能变。",
        "- 不引用未在本篇出现的剧情；只有下面「记忆」里的内容才可以当作既定事实。",
        "- 不替用户做重大决定，不替用户说话；用户的行为只在必要时用一句话带过。",
        "",
        "# 本篇设定",
        `梗：${currentPremise}`,
        `基调：${tone}`,
        `人称：${person}`,
        record.memoryLinked ? "记忆互通：开启（可以使用角色的核心/长期记忆）" : "记忆互通：关闭（只根据人设与这个世界已写的内容）",
        "",
        "# 写作要求",
        "- 直接输出正文，不要标题、不要大纲、不要解释你在写什么。",
        "- 对白用「」，心理活动用 *…*，场景切换单独一行用【】。",
        "- 1200—1800 字，节奏紧凑，结尾留一个自然的钩子，方便续写。",
        "- 不要出现 AI、提示词、设定集等元叙事。",
    ];

    if (worldBookText.trim()) {
        systemParts.push("", "# 世界书设定（与私聊同源，仅取与本题相关的条目）", worldBookText.trim());
    }
    if (memoryText.trim()) {
        systemParts.push("", "# 角色记忆（用户允许互通）", memoryText.trim());
    }
    if (previous.trim()) {
        systemParts.push("", "# 前情（上一幕结尾）", previous);
    }

    const instruction = chapterIndex === 0
        ? "请开始写第 1 幕。"
        : `请续写第 ${chapterIndex + 1} 幕，承接上一幕结尾，不要重复前文${extraPremise ? "，并把这一幕新增的梗自然融进去" : ""}。`;

    return [
        { role: "system", content: systemParts.join("\n") },
        { role: "user", content: instruction },
    ];
}

export async function streamTheaterChapter(
    record: TheaterRecord,
    chapterIndex: number,
    options: TheaterStreamOptions = {},
): Promise<string> {
    const { character, config, preset, userName } = resolveRuntime(record.characterId);
    const extraPremise = (options.extraPremise || "").trim();

    let memoryText = "";
    if (record.memoryLinked) {
        try {
            const memConfig = loadMemoryConfig();
            const [core, longTerm] = await Promise.all([
                retrieveCoreMemoriesForPrompt(character.id, memConfig).catch(() => null),
                retrieveMemoriesForPrompt(character.id, record.premise, memConfig).catch(() => null),
            ]);
            memoryText = [
                core ? `核心记忆：\n${formatCoreMemories(core)}` : "",
                longTerm ? `长期记忆：\n${formatLongTermMemories(longTerm)}` : "",
            ].filter(Boolean).join("\n\n");
        } catch {
            memoryText = "";
        }
    }

    const persona = [character.persona, character.personality].filter(Boolean).join("\n").slice(0, 6000);
    const worldBookText = buildWorldBookContext(`${record.premise}\n${extraPremise}\n${character.name}`);
    const messages = buildMessages(record, character.name, persona, userName, worldBookText, memoryText, chapterIndex, extraPremise);

    const result = await sendLLMStreamRequest(
        config,
        preset,
        messages as Parameters<typeof sendLLMStreamRequest>[2],
        [],
        { characterName: character.name, userName },
        {
            appId: "chat",
            appTags: ["chat"],
            signal: options.signal,
            requestTimeoutMs: 180_000,
        },
        {
            onDelta: (text) => options.onDelta?.(text),
            onReasoningDelta: (text) => options.onReasoning?.(text),
        },
    );

    const text = String(result?.content || "").trim();
    if (!text) throw new ChatEngineError("模型没有返回正文，请重试一次。");
    return text;
}

/** 根据第一幕正文起一个短标题；失败时返回空串，由调用方回退到梗的前几个字。 */
export async function generateTheaterTitle(record: TheaterRecord, firstChapter: string): Promise<string> {
    const { character, config, preset } = resolveRuntime(record.characterId);
    const raw = await sendLLMRequest(
        config,
        preset,
        [
            { role: "system", content: "你是起名助手。只输出一个 4—8 个汉字的中文标题，不要引号、书名号、标点或解释。" },
            { role: "user", content: `角色：${character.name}\n梗：${record.premise}\n\n正文开头：\n${firstChapter.slice(0, 800)}` },
        ] as Parameters<typeof sendLLMRequest>[2],
        [],
        { characterName: character.name },
        { appId: "chat", appTags: ["chat"], requestTimeoutMs: 60_000, skipOutputRegex: true },
    );
    const title = String(raw || "")
        .replace(/[\r\n]+/g, " ")
        .replace(/^[\s"'“”‘’《》【】]+|[\s"'“”‘’《》【】]+$/g, "")
        .slice(0, 12)
        .trim();
    return title;
}
