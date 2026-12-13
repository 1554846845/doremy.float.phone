import type { ToolCall, ToolExecutionContext, ToolResult } from "./tool-executor";
import { loadActiveAccountId } from "./account-client";
import { loadChatSessions, resolveSessionCharacterId } from "./chat-storage";
import { loadCharacters } from "./character-storage";
import { manageStudyTask, studySnapshot, syncStudyPlan } from "./study-plan";

export const STUDY_TOOLS = [
  { name: "get_study_plan", description: "读取用户真实学习计划、考试倒计时、任务 ID、今日打卡与完成率。关心进度时先查询，不猜测。", parameterSchema: JSON.stringify({ type: "object", properties: {}, additionalProperties: false }) },
  { name: "manage_study_task", description: "帮助用户新建/编辑/拆分小任务、打卡或留下简短温和鼓励。操作前先查询任务 ID，尊重用户节奏。", parameterSchema: JSON.stringify({ type: "object", properties: {
    action: { type: "string", enum: ["create", "update", "split", "complete", "comment", "delete"] }, id: { type: "string", description: "除 create 外必填，从 get_study_plan 获取" }, title: { type: "string" }, date: { type: "string", description: "YYYY-MM-DD；默认今天" }, category: { type: "string" }, cadence: { type: "string", enum: ["daily", "stage"] }, target: { type: "number" }, unit: { type: "string" }, completed: { type: "boolean", description: "默认勾选今天；false 撤销今天的勾选" }, titles: { type: "array", items: { type: "string" }, description: "拆分为 1～12 个小任务" }, note: { type: "string", description: "comment 的简短温和鼓励" },
  }, required: ["action"], additionalProperties: false }) },
];
export async function executeStudyTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
  try {
    if (context?.appId !== "chat" || !context.characterId || !context.sessionId || context.signal?.aborted) throw new Error("学习工具仅在角色私聊中可用");
    const session = loadChatSessions().find(s => s.id === context.sessionId && !s.isGroup && !s.isBlacklisted && resolveSessionCharacterId(s) === context.characterId);
    if (!session) throw new Error("请在有效的角色私聊中操作");
    const account = loadActiveAccountId();
    let cloud = "本机数据";
    try { cloud = await syncStudyPlan(account); } catch { cloud = "云端暂不可用，以下为本机最新数据"; }
    if (account !== loadActiveAccountId() || context.signal?.aborted) throw new Error("操作已取消");
    if (call.name === "manage_study_task") {
      await manageStudyTask(call.args, loadCharacters().find(c => c.id === context.characterId)?.name || "", account);
      cloud = "已保存本机，后台尝试同步云端";
    }
    return { name: call.name, success: true, data: JSON.stringify({ cloud, ...studySnapshot(account) }), continueConversation: true, persistToHistory: true };
  } catch (e) { return { name: call.name, success: false, error: e instanceof Error ? e.message : "学习操作失败" }; }
}
