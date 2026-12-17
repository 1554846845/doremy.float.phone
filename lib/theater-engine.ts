// lib/theater-engine.ts
// 「小剧场」生成引擎：角色人设 + 与私聊同源的世界书 + 可选记忆 → 平行世界短篇。
// 复用聊天引擎的流式请求（sendLLMStreamRequest），超时/中断/错误处理与聊天一致。

import { loadCharacters } from "./character-storage";
import {
    loadApiConfigs,
    loadBindingConfig,
    loadPresets,
    loadWorldBooks,
    boundAppApi,
    resolveBinding,
    resolveUserIdentity,
} from "./settings-storage";
import { loadMemoryConfig } from "./memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { ChatEngineError, sendLLMRequest, sendLLMStreamRequest } from "./chat-engine";
import type { Character } from "./character-types";
import type { ApiConfig, PresetConfig } from "./settings-types";
import type { TheaterPerson, TheaterRecord, TheaterStyle, TheaterTone } from "./theater-storage";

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

/** 从梗里读用户要的字数（“不少于8000字”“3000字左右”），读不到返回 null。 */
export function parseRequestedLength(text: string): number | null {
    const source = String(text || "");
    const patterns = [
        /(?:不少于|至少|不低于|不小于|多于|超过|目标)\s*(\d{3,6})\s*(?:字|字符)/,
        /(\d{3,6})\s*(?:字|字符)\s*(?:以上|左右|上下)?/,
    ];
    for (const pattern of patterns) {
        const match = pattern.exec(source);
        if (!match) continue;
        const value = Number(match[1]);
        if (Number.isFinite(value) && value >= 300) return Math.min(20000, Math.round(value));
    }
    return null;
}

const STYLE_PROMPTS: Record<TheaterStyle, string> = {
    auto: "按梗的气质选择叙述方式，默认克制、具体、少形容词。",
    restrained: "白描、克制：短句为主，少用形容词和比喻，情绪藏在动作、停顿和物件里，不替读者总结感受。",
    delicate: "细腻：重视感官细节（声音、光线、触感、气味）与心理层次，但每处细节都要推进关系或情绪，不堆砌。",
    cinematic: "电影感：像写分镜，重视画面调度、空间关系与留白；场景切换干脆，对白短，动作有镜头感。",
    custom: "严格模仿用户提供的文风样本：语感、节奏、用词与句式都贴近样本，但不要照抄样本内容。",
};

const ANTI_AI_STYLE = [
    "文笔要求（优先级高于情节套路）：",
    "- 写具体，不写抽象：用可看见、可听见的动作和细节代替“心中五味杂陈”“仿佛整个世界都安静了”这类 AI 腔。",
    "- 少用形容词和副词堆叠；一个段落里不要连续三个比喻。",
    "- 对白口语化、有停顿、有潜台词；不要每个人都像在演讲。",
    "- 不写总结句、不写“这一刻他明白了……”式的点题；把判断留给读者。",
    "- 避免“不禁”“微微一颤”“眼底闪过一丝”等高频套话；同一段不重复使用同一句式。",
    "- 禁用句式：“不是……而是……”“仿佛……一般”“空气中弥漫着”“这一刻”“世界安静了”“五味杂陈”。",
    "- 情绪不要直接命名（不要写“他很难过”），用身体反应、动作失误、沉默或转移话题来表现。",
    "- 对白之间插入动作或停顿，不要让两个人连续说满三句；潜台词不要用旁白解释。",
    "- 每段开头不要都用环境描写；用动作、对话或一个具体物件切入。",
    "- 段落长短交替，节奏有张有弛；每 300—500 字要有一个具体事件推进。",
].join("\n");

const TONE_PROMPTS: Record<TheaterTone, string> = {    warm: "温馨治愈：克制、有生活气，重在陪伴感，不要刻意煽情。",
    sweet: "甜：暧昧与心动，细节取胜，不要油腻、不要土味情话。",
    angst: "虐：遗憾与拉扯，情绪有来处，不要为虐而虐，也不要强行圆满。",
    auto: "按梗本身的气质决定基调，不要额外加戏。",
};

function personPrompt(person: TheaterPerson, characterName: string, userName: string): string {    switch (person) {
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
    const config = boundAppApi(character.id, "theater") || configs.find((item) => item.id === binding.apiConfigId) || configs[0];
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
    requestedLength: number | null,
): Array<{ role: "system" | "user"; content: string }> {
    const tone = TONE_PROMPTS[record.tone] || TONE_PROMPTS.auto;
    const person = personPrompt(record.person, characterName, userName);
    const previousChapters = record.chapters.slice(Math.max(0, chapterIndex - 8), chapterIndex);
    const previous = previousChapters
        .map((chapter) => `【第 ${chapter.index + 1} 幕提要】${chapter.summary || chapter.content.replace(/<[^>]*>/g, " ").slice(-700)}`)
        .join("\n");
    const lastTail = chapterIndex > 0
        ? record.chapters[chapterIndex - 1].content.replace(/<[^>]*>/g, " ").slice(-MAX_PREVIOUS_CHAPTER_CHARS)
        : "";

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
        "- 前情提要里已经发生的事件、说过的对白，禁止重复、禁止换个说法再写一遍；每一幕必须推进新事件。",
        "",
        "# 本篇设定",
        `梗：${currentPremise}`,
        `基调：${tone}`,
        `人称：${person}`,
        record.memoryLinked ? "记忆互通：开启（可以使用角色的核心/长期记忆）" : "记忆互通：关闭（只根据人设与这个世界已写的内容）",
        "",
        record.format === "html" ? "# 输出格式：HTML 卡片" : "# 写作要求",
        record.style === "custom" && record.customStyleText
            ? `文风：必须严格模仿下面这段样本的语感、节奏、用词和句式；只学写法，不要照抄它的内容：\n${record.customStyleText.slice(0, 6000)}`
            : `文风：${STYLE_PROMPTS[record.style] || STYLE_PROMPTS.auto}`,
        ANTI_AI_STYLE,
        record.format === "html"
            ? "- 直接输出可渲染的 HTML 片段，不要标题、不要大纲、不要解释。"
            : "- 直接输出正文，不要标题、不要大纲、不要解释你在写什么。",
        record.format === "html"
            ? "- 只输出一个 HTML 片段：不要 <html>/<head>/<script>，不要 markdown 代码围栏，不要解释。\n- 用内联 style 排版，模拟手机界面（聊天气泡、短信、日记、便签等），宽度 100%、字号 14–16px、浅色背景；不要外部图片/字体/链接。\n- 对白放在气泡里用“”，心理描写用「」，场景说明用【】。\n- 把这一段剧情讲完整，可以拆成多屏卡片。"
            : "- 对白用“”，心理描写用「」，场景切换单独一行用【】。",
        requestedLength
            ? `- 目标长度约 ${requestedLength} 字，必须一次写完，不要因为篇幅长就压缩剧情或提前收尾；接近输出上限时停在自然句末，下一轮会接着写。`
            : record.format === "html"
                ? "- 以完整讲完这一段为准，通常 800—1500 字；结尾留一个钩子。"
                : "- 1200—1800 字，节奏紧凑，结尾留一个自然的钩子，方便续写。",
        "- 不要出现 AI、提示词、设定集等元叙事。",
    ];

    if (worldBookText.trim()) {
        systemParts.push("", "# 世界书设定（与私聊同源，仅取与本题相关的条目）", worldBookText.trim());
    }
    if (memoryText.trim()) {
        systemParts.push("", "# 角色记忆（用户允许互通）", memoryText.trim());
    }
    if (previous.trim()) {
        systemParts.push("", "# 前情提要（已发生的事，禁止重复）", previous);
    }
    if (lastTail.trim()) {
        systemParts.push("", "# 上一幕结尾（从这里接着写，不要复述）", lastTail);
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
    const requestedLength = parseRequestedLength(`${record.premise}\n${extraPremise}`);
    const messages = buildMessages(record, character.name, persona, userName, worldBookText, memoryText, chapterIndex, extraPremise, requestedLength);

    // 不在请求里强制 max_tokens：思维链模型会把额度先花在 reasoning 上，
    // 强制 4096 可能导致正文为空。长文靠多轮续写拼起来。

    const requestOptions = {
        appId: "chat",
        appTags: ["chat"],
        signal: options.signal,
        // 长文一次可能要几分钟：超时放宽到 10 分钟；真超时也会保留已写部分。
        requestTimeoutMs: 600_000,
    };
    const callbacks = {
        onDelta: (text: string) => options.onDelta?.(text),
        onReasoningDelta: (text: string) => options.onReasoning?.(text),
    };

    let text = "";
    try {
        const first = await sendLLMStreamRequest(
            config,
            preset,
            messages as Parameters<typeof sendLLMStreamRequest>[2],
            [],
            { characterName: character.name, userName },
            requestOptions,
            callbacks,
        );
        text = String(first?.content || "").trim();
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // 有的中转对“流式”支持不完整（只回一个空 delta），退化成整段请求再试一次。
        if (!/没有解析到文本增量|流式响应没有|没有返回正文/.test(message)) throw error;
        const fallback = await sendLLMRequest(
            config,
            preset,
            messages as Parameters<typeof sendLLMRequest>[2],
            [],
            { characterName: character.name, userName },
            { appId: "chat", appTags: ["chat"], signal: options.signal, requestTimeoutMs: 180_000 },
        );
        text = String(fallback || "").trim();
    }
    if (!text) throw new ChatEngineError("模型没有返回正文。请在设置里换一个支持流式的模型，或稍后重试。");

    // 用户明确要长文时，模型经常写到一半就收尾。这里按目标字数自动续 1–2 次，
    // 每次都从最后一句接着写，不重复前文。
    if (requestedLength && record.format !== "html") {
        for (let round = 0; round < 6 && text.length < requestedLength * 0.9; round += 1) {
            const tail = text.slice(-1200);
            const continueMessages = [
                messages[0],
                {
                    role: "user" as const,
                    content: [
                        `继续写第 ${chapterIndex + 1} 幕的后半段。`,
                        "从下面这段的最后一句直接接着写，不要重复已经写过的内容，不要总结，不要另起一段回忆。",
                        `目前约 ${text.length} 字，目标是 ${requestedLength} 字。`,
                        "----- 已写内容结尾 -----",
                        tail,
                    ].join("\n"),
                },
            ];
            let piece = "";
            try {
                const more = await sendLLMStreamRequest(
                    config,
                    preset,
                    continueMessages as Parameters<typeof sendLLMStreamRequest>[2],
                    [],
                    { characterName: character.name, userName },
                    requestOptions,
                    callbacks,
                );
                piece = String(more?.content || "").trim();
            } catch {
                // 续写失败就保留已经写出来的部分，不能再把整章丢掉。
                break;
            }
            if (piece.length < 80) break;
            text = `${text.trimEnd()}\n\n${piece}`;
        }
    }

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

/** 为每一幕生成 3—5 句剧情提要，供后续幕次防重复与保持连贯。 */
export async function generateTheaterSummary(record: TheaterRecord, chapterText: string): Promise<string> {
    const { character, config, preset } = resolveRuntime(record.characterId);
    const plain = chapterText.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    if (!plain) return "";
    const raw = await sendLLMRequest(
        config,
        preset,
        [
            { role: "system", content: "你是剧情编辑。用 3—5 句话概括这一幕新发生的事件、关系变化和结尾状态；只输出摘要，不要评价，不要重复原文对白。" },
            { role: "user", content: `角色：${character.name}\n本剧梗：${record.premise}\n正文：\n${plain.slice(0, 5000)}` },
        ] as Parameters<typeof sendLLMRequest>[2],
        [],
        { characterName: character.name },
        { appId: "chat", appTags: ["chat"], requestTimeoutMs: 60_000, skipOutputRegex: true },
    );
    return String(raw || "").replace(/\s+/g, " ").trim().slice(0, 600);
}