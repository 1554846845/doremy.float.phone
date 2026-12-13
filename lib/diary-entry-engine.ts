import { loadActiveAccountId } from "./account-client";
import { listCharacterMusic, assertAccount } from "./listen-together/storage";
import { loadCharacters } from "./character-storage";
import type { Character } from "./character-types";
import { previewMessagesForApi, sendLLMRequest, ChatEngineError } from "./chat-engine";
import { assemblePromptPayload, type LLMMessage } from "./llm-prompt-assembler";
import { loadBindingConfig, loadApiConfigs, loadPresets, loadWorldBooks, loadRegexes, resolveBinding, resolveUserIdentity } from "./settings-storage";
import type { ApiConfig, PresetConfig, RegexConfig, WorldBookConfig } from "./settings-types";
import { loadMemoryConfig } from "./memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { prepareShortTermContext } from "./short-term-assembler";
import { formatDiaryEntryContext, parseDiaryEntryContent, type ParsedDiaryEntry } from "./diary-entry-utils";
import type { DiaryEntry, DiaryEntryTrigger } from "./diary-entry-types";
import { beginDiaryGeneration, endDiaryGeneration } from "./diary-generating-tracker";

type ResolvedDiaryEntryGeneration = {
  character: Character;
  apiConfig: ApiConfig;
  preset: PresetConfig | null;
  regexes: RegexConfig[];
  messages: LLMMessage[];
  userName: string;
};

async function resolveDiaryEntryGeneration(
  characterId: string,
  entries: DiaryEntry[],
): Promise<ResolvedDiaryEntryGeneration> {
  const character = loadCharacters().find(entry => entry.id === characterId);
  if (!character) throw new ChatEngineError("找不到要写日记的角色。");

  const bindings = loadBindingConfig();
  const slot = resolveBinding(bindings, character.id, "diary");
  if (!slot.apiConfigId) {
    throw new ChatEngineError(`未给「日记」绑定 ${character.name} 的 API 配置。`);
  }

  const apiConfig = loadApiConfigs().find(entry => entry.id === slot.apiConfigId);
  if (!apiConfig) throw new ChatEngineError(`找不到 ${character.name} 的 API 配置。`);

  const presets = loadPresets();
  let preset = slot.presetId ? presets.find(entry => entry.id === slot.presetId) ?? null : null;
  if (!preset) preset = presets.find(entry => entry.builtIn) ?? null;

  const allWorldBooks = loadWorldBooks();
  const worldBooks = (slot.worldBookIds || [])
    .map(id => allWorldBooks.find(entry => entry.id === id))
    .filter(Boolean) as WorldBookConfig[];

  const allRegexes = loadRegexes();
  const regexes = (slot.regexIds || [])
    .map(id => allRegexes.find(entry => entry.id === id))
    .filter(Boolean) as RegexConfig[];

  const userIdentity = resolveUserIdentity(character.id, "diary");
  const userName = userIdentity?.name ?? "用户";
  const memConfig = loadMemoryConfig();
  const prepared = prepareShortTermContext(character.id, "diary", { history: [] });

  const [memories, coreMemories] = await Promise.all([
    retrieveMemoriesForPrompt(character.id, prepared.wbActivationContext, memConfig).catch(() => []),
    retrieveCoreMemoriesForPrompt(character.id, memConfig).catch(() => []),
  ]);

  const messages = assemblePromptPayload({
    character,
    history: [],
    preset,
    worldBooks,
    regexes,
    userIdentity,
    appId: "diary",
    appTags: ["diary", "entries"],
    longTermMemories: formatLongTermMemories(memories),
    coreMemories: formatCoreMemories(coreMemories),
    worldBookActivationContext: prepared.wbActivationContext,
    recentBlocks: prepared.recentBlocks,
    unifiedRecentItems: prepared.unifiedRecentItems,
    diaryEntryContext: formatDiaryEntryContext(entries),
  });

  return { character, apiConfig, preset, regexes, messages, userName };
}

export async function generateDiaryEntryForCharacter(
  characterId: string,
  entries: DiaryEntry[],
  _trigger: DiaryEntryTrigger = "manual",
): Promise<ParsedDiaryEntry> {
  // Tracked at the engine so every caller (manual + background timer) shows up
  // in the diary app's "generating" indicator, even across app re-entry.
  beginDiaryGeneration(characterId);
  try {
    const account = loadActiveAccountId();
    const ownSongs = account ? await listCharacterMusic({ accountId: account, characterId }).catch(() => []) : [];
    const resolved = await resolveDiaryEntryGeneration(characterId, entries);
    if (ownSongs.length) resolved.messages.push({ role: "system", content: `你可以从自己独立的酷狗收藏中自选一首作为这篇日记配乐，也可不选。在日记JSON额外输出musicTrackId，必须为以下真实ID之一，不输出收藏备注或听歌笔记正文：${JSON.stringify(ownSongs.slice(0,30).map(row => ({ id: row.track.id, title: row.track.title, artist: row.track.artist })))}` });
    const raw = await sendLLMRequest(
      resolved.apiConfig,
      resolved.preset,
      resolved.messages,
      resolved.regexes,
      { characterName: `日记:${resolved.character.name}`, userName: resolved.userName },
      { appId: "diary", appTags: ["diary", "entries"] },
    );
    if (account) assertAccount(account);
    const parsed = parseDiaryEntryContent(raw);
    const selected = ownSongs.slice(0,30).find(row => row.track.id === parsed.musicTrackId)?.track;
    if (selected) parsed.music = { id: selected.id, title: selected.title, artist: selected.artist, duration: selected.duration, kugou: selected.kugou, listenScope: selected.listenScope, liked: false, addedAt: selected.addedAt };
    return parsed;
  } finally {
    endDiaryGeneration(characterId);
  }
}

export async function previewDiaryEntryPromptPayload(
  characterId: string,
  entries: DiaryEntry[],
): Promise<{ messages: LLMMessage[]; characterName: string; model: string; presetName: string }> {
  const resolved = await resolveDiaryEntryGeneration(characterId, entries);
  return {
    messages: previewMessagesForApi(resolved.apiConfig, resolved.preset, resolved.messages),
    characterName: `日记:${resolved.character.name}`,
    model: resolved.apiConfig.defaultModel,
    presetName: resolved.preset?.name ?? "默认预设",
  };
}

export async function generateDiaryAnnotation(entry: DiaryEntry): Promise<string> {
  const resolved = await resolveDiaryEntryGeneration(entry.characterId, [entry]);
  resolved.messages.push({ role: "user", content: `请以${resolved.character.name}的身份，在这篇日记的页边回应用户批注。仅输出一段自然的批注正文，不重写日记，不输出JSON。日记：${entry.title}\n${entry.body}\n批注对话：${JSON.stringify((entry.annotations || []).slice(-20))}` });
  const raw = await sendLLMRequest(resolved.apiConfig, resolved.preset, resolved.messages, resolved.regexes, { characterName: resolved.character.name, userName: resolved.userName }, { appId: "diary", appTags: ["diary", "annotation"] });
  const content = raw.trim().slice(0, 2000);
  if (!content) throw new Error("角色没有返回批注，请重试。");
  return content;
}
