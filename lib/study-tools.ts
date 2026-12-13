import type { ToolCall, ToolExecutionContext, ToolResult } from "./tool-executor";
import { loadActiveAccountId } from "./account-client";
import { loadChatSessions, resolveSessionCharacterId } from "./chat-storage";
import { loadCharacters } from "./character-storage";
import { manageStudyTask, studySnapshot, syncStudyPlan } from "./study-plan";

const properties = {
  action: { type: "string", enum: ["create", "update", "pin", "delete", "split", "complete", "progress", "subtask", "comment"] },
  id: { type: "string", description: "除create外必填，从get_study_plan获取任务或考试ID" },
  kind: { type: "string", enum: ["task", "exam"], description: "create时选择任务或考试倒计时；编辑时保持原类型" },
  title: { type: "string" }, date: { type: "string", description: "YYYY-MM-DD，考试日期或任务起始日，默认今天" },
  pinned: { type: "boolean" }, color: { type: "string", description: "分类/目标标签色，#RRGGBB" },
  description: { type: "string", description: "任务具体章节、题号、注意事项，或考试备考备注" },
  category: { type: "string", description: "预置或自定义分类名称" },
  cadence: { type: "string", enum: ["once", "daily", "weekly", "stage"] },
  weekdays: { type: "array", items: { type: "integer", minimum: 0, maximum: 6 }, description: "weekly必填：0周日，1～6周一至周六" },
  target: { type: "number" }, unit: { type: "string" }, expectedMinutes: { type: "number", description: "预期专注分钟数0～720" },
  subtasks: { type: "array", items: { type: "object", properties: { id: { type: "string", description: "编辑已有步骤时保留ID以保留打卡" }, title: { type: "string" }, completed: { type: "boolean", description: "当前周期的子步骤勾选状态" } }, required: ["title"] }, description: "任务子步骤，最多40条；省略则保留，[]清空。独立勾选使用subtask动作" },
  progress: { type: "number", description: "当前周期已完成数量，如1/2传1；create/update/progress动作均可设置" },
  subtaskId: { type: "string", description: "subtask动作必填" }, completed: { type: "boolean", description: "complete/subtask默认勾选，false撤销" },
  titles: { type: "array", items: { type: "string" }, description: "split拆分成1～12个独立小任务" },
  note: { type: "string", description: "温和督促/鼓励批注；创建和编辑也会保存，区别于详细说明description" },
};
export const STUDY_TOOLS = [
  { name: "get_study_plan", description: "读取用户完整学习计划：考试倒计时ID/名称/日期/剩余天数/备注/置顶/颜色、全部任务详细说明/定量进度/周期/子步骤/角色note批注、自定义分类、本周打卡与实际专注统计。跟进学习先查询。", parameterSchema: JSON.stringify({ type: "object", properties: {}, additionalProperties: false }) },
  { name: "manage_study_task", description: "完整管理学习内容：kind=exam创建/编辑/删除/置顶考试目标；kind=task管理任务、详细说明、自定义分类颜色、灵活周期、子步骤、完成数量和温和note批注。先查询真实ID，尊重用户节奏。", parameterSchema: JSON.stringify({ type: "object", properties, required: ["action"], additionalProperties: false }) },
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
