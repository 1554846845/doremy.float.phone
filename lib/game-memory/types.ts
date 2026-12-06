// lib/game-memory/types.ts
// 游戏记忆库（泰拉瑞亚）：与主记忆库 ai_phone_memory_vault_v1 完全隔离。
// 游戏里的“一起打过 Boss / 答应做铁砧 / 玩家送的围巾”先落这里；
// 只有用户在小手机里手动点“导入”，才复制一份到主记忆库。

export type GameMemoryCategory = "milestone" | "promise" | "preference" | "relationship";

export type GameMemoryEntry = {
    id: string;
    /** 归属角色；游戏记忆必须绑定角色。 */
    characterId: string;
    category: GameMemoryCategory;
    content: string;
    /** 重要程度 0-100；Boss/约定建议 80+。 */
    weight: number;
    pinned: boolean;
    createdAt: string;
    updatedAt: string;
    /** 来源游戏；目前只有 terraria。 */
    game: "terraria";
};

export type GameMemoryDraft = {
    id?: string;
    characterId: string;
    category: GameMemoryCategory;
    content: string;
    weight?: number;
    pinned?: boolean;
};

export const GAME_MEMORY_CATEGORIES: Array<{
    id: GameMemoryCategory;
    label: string;
    hint: string;
    color: string;
}> = [
    { id: "milestone", label: "里程碑", hint: "第一次打过的 Boss、建成的房子、挖到的矿", color: "#f0a03c" },
    { id: "promise", label: "约定", hint: "答应对方的事、下次要一起做的", color: "#8b6cf0" },
    { id: "preference", label: "偏好", hint: "喜欢的东西、称呼、雷点", color: "#39b98b" },
    { id: "relationship", label: "关系", hint: "一起经历后关系的变化", color: "#e0679c" },
];

export function gameMemoryCategoryLabel(category: GameMemoryCategory): string {
    return GAME_MEMORY_CATEGORIES.find((item) => item.id === category)?.label ?? "游戏";
}

export const GAME_MEMORY_MAX_CONTENT = 600;
export const GAME_MEMORY_PREFIX = "泰拉瑞亚：";
