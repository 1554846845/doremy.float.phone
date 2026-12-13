import { kvGet, kvSetAsync, registerDynamicPrefix } from "./kv-db";
import { loadActiveAccountId } from "./account-client";
const PREFIX = "ai_phone_study_ui_v1:";
registerDynamicPrefix(PREFIX);
export function loadStudyCollapse(): boolean {
  try { return JSON.parse(kvGet(PREFIX + encodeURIComponent(loadActiveAccountId())) || "{}").collapseCompleted !== false; }
  catch { return true; }
}
export async function saveStudyCollapse(collapseCompleted: boolean): Promise<void> {
  await kvSetAsync(PREFIX + encodeURIComponent(loadActiveAccountId()), JSON.stringify({ collapseCompleted }));
}
