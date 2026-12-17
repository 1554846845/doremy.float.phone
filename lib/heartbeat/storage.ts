import { uuid } from "@/lib/uuid";
import Dexie from "dexie";
import { initialState, normalizeConfig, normalizeRole, DRIVES, type HeartbeatConfig, type HeartbeatState, type RoleConfig } from "./core";

type RecordRow = { id: string; json: string };
export type HeartbeatLog = { id: string; accountId: string; characterId: string; at: number; status: "pass" | "sent" | "silent" | "action" | "error"; reason: string; detail: string };
class HeartbeatDatabase extends Dexie {
  configs!: Dexie.Table<RecordRow, string>;
  states!: Dexie.Table<RecordRow, string>;
  logs!: Dexie.Table<HeartbeatLog, string>;
  constructor() {
    super("AiPhoneHeartbeatDB");
    this.version(1).stores({ configs: "id", states: "id", logs: "id,[accountId+characterId]" });
    this.version(2).stores({ configs: "id", states: "id", logs: "id,[accountId+characterId],at" });
  }
}
const db = new HeartbeatDatabase();
const volatileLogs = new Map<string, HeartbeatLog[]>();
const LOG_RETENTION_MS = 3 * 86400000;
function pruneVolatileLogs(cutoff: number) {
  for (const [scope, rows] of volatileLogs) {
    const recent = rows.filter(row => row.at >= cutoff);
    if (recent.length) volatileLogs.set(scope, recent);
    else volatileLogs.delete(scope);
  }
}
const key = (account: string, role: string) => {
  if (!account) throw new Error("missing_account");
  return JSON.stringify([account, role]);
};
const changed = () => { if (typeof window !== "undefined") window.dispatchEvent(new Event("heartbeat-updated")); };
const configChanged = (account: string) => {
  changed();
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("heartbeat-config-changed"));
  try { localStorage.setItem(`ai_phone_heartbeat_config:${encodeURIComponent(account)}`, uuid()); } catch { /* read-side locks remain fail-closed */ }
};
export async function loadHeartbeatConfig(account: string): Promise<HeartbeatConfig> {
  const row = await db.configs.get(key(account, ""));
  return normalizeConfig(row ? JSON.parse(row.json) : {});
}
export async function loadHeartbeatRole(account: string, characterId: string, personality = ""): Promise<RoleConfig> {
  if (!characterId) throw new Error("missing_character");
  const row = await db.configs.get(key(account, characterId));
  return normalizeRole(row ? JSON.parse(row.json) : {}, personality);
}
/** Enable only the account master switch once per app opening; retain role choices and limits. */
export async function enableHeartbeatOnOpen(account: string, isCurrent: () => boolean): Promise<boolean> {
  if (!account || !isCurrent()) return false;
  let changedConfig = false;
  const enabled = await db.transaction("rw", db.configs, async () => {
    const current = await loadHeartbeatConfig(account);
    if (!isCurrent()) return false;
    if (!current.enabled) {
      await db.configs.put({ id: key(account, ""), json: JSON.stringify({ ...current, enabled: true }) });
      changedConfig = true;
    }
    return true;
  });
  if (enabled && changedConfig && isCurrent()) configChanged(account);
  return enabled;
}
export async function saveHeartbeatConfig(account: string, patch: Partial<HeartbeatConfig>): Promise<void> {
  await db.transaction("rw", db.configs, async () => {
    const current = await loadHeartbeatConfig(account);
    await db.configs.put({ id: key(account, ""), json: JSON.stringify(normalizeConfig({ ...current, ...patch })) });
  });
  configChanged(account);
}
export async function saveHeartbeatRole(account: string, characterId: string, patch: Partial<RoleConfig>, personality = ""): Promise<void> {
  await db.transaction("rw", db.configs, async () => {
    const current = await loadHeartbeatRole(account, characterId, personality);
    await db.configs.put({ id: key(account, characterId), json: JSON.stringify(normalizeRole({ ...current, ...patch }, personality)) });
  });
  configChanged(account);
}
export async function loadHeartbeatState(account: string, characterId: string, now: number): Promise<HeartbeatState> {
  const row = await db.states.get(key(account, characterId));
  if (!row) return initialState(characterId, now);
  const state = JSON.parse(row.json) as HeartbeatState;
  // A corrupt/mis-scoped record must never be treated as an empty record and overwritten.
  if (state.version !== 1 || state.characterId !== characterId || !state.drives || !DRIVES.every(k => Number.isFinite(state.drives[k]) && state.drives[k] >= 0 && state.drives[k] <= 100)
    || ![state.updatedAt, state.lastContactAt, state.lastSpokeAt, state.lastActionAt, state.lastWakeAt, state.spoken, state.actions].every(n => Number.isFinite(n) && n >= 0)
    || !Array.isArray(state.seenEvents) || !state.seenEvents.every(id => typeof id === "string") || typeof state.memory !== "string" || typeof state.day !== "string") throw new Error("invalid_role_state");
  return state;
}
export async function saveHeartbeatState(account: string, state: HeartbeatState): Promise<void> {
  await db.states.put({ id: key(account, state.characterId), json: JSON.stringify(state) });
  changed();
}
export async function appendHeartbeatLog(account: string, characterId: string, status: HeartbeatLog["status"], reason: string, detail = ""): Promise<void> {
  const scope = key(account, characterId);
  const entry: HeartbeatLog = { id: uuid(), accountId: account, characterId, at: Date.now(), status, reason: reason.slice(0, 500), detail: detail.slice(0, 1600) };
  pruneVolatileLogs(entry.at - LOG_RETENTION_MS);
  try { await db.transaction("rw", db.logs, async () => {
    await db.logs.where("at").below(entry.at - LOG_RETENTION_MS).delete();
    await db.logs.put(entry);
    const rows = await db.logs.where("[accountId+characterId]").equals([account, characterId]).sortBy("at");
    await db.logs.bulkDelete(rows.slice(0, Math.max(0, rows.length - 100)).map(row => row.id));
  }); } catch (error) {
    volatileLogs.set(scope, [{ ...entry, status: "error" as const, detail: `仅本次运行留痕（存储不可用）；${entry.detail}` }, ...(volatileLogs.get(scope) || [])].slice(0, 30));
    changed();
    throw error; // No durable audit means no provider request or action.
  }
  changed();
}
export async function loadHeartbeatLogs(account: string, characterId: string): Promise<HeartbeatLog[]> {
  const scope = key(account, characterId);
  const cutoff = Date.now() - LOG_RETENTION_MS;
  pruneVolatileLogs(cutoff);
  const fallback = volatileLogs.get(scope) || [];
  await db.logs.where("at").below(cutoff).delete().catch(() => {});
  try { return [...fallback, ...await db.logs.where("[accountId+characterId]").equals([account, characterId]).sortBy("at")].filter(row => row.at >= cutoff).sort((a, b) => b.at - a.at).slice(0, 100); }
  catch { return [...fallback]; }
}
