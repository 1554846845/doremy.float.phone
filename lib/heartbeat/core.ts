// Pure policy: no chat, storage, network or timers in the Desire engine.
export const DRIVES = ["care", "curiosity", "boredom", "responsibility", "social", "loss", "stress", "fatigue"] as const;
export type Drive = typeof DRIVES[number];
export const DRIVE_LABELS: Record<Drive, string> = { care: "牵挂", curiosity: "好奇", boredom: "厌倦", responsibility: "责任", social: "社交", loss: "失落", stress: "压力", fatigue: "疲惫" };
export type DriveValues = Record<Drive, number>;
export type HeartbeatConfig = {
  enabled: boolean; tickMinutes: number; cooldownMinutes: number; dailyLimit: number;
  threshold: number; quietEnabled: boolean; quietStart: string; quietEnd: string;
};
export type RoleConfig = {
  enabled: boolean; sleepEnabled: boolean; sleepStart: string; sleepEnd: string;
  listenTogether: boolean; perception: boolean; background: boolean;
  actionCooldownMinutes: number; dailyActionLimit: number;
  weights: DriveValues; inflow: DriveValues; outflow: DriveValues;
};
export type HeartbeatState = {
  version: 1; characterId: string; drives: DriveValues; updatedAt: number;
  lastContactAt: number; lastSpokeAt: number; day: string; spoken: number;
  lastActionAt: number; actions: number; lastWakeAt: number;
  seenEvents: string[]; memory: string;
};
export type HeartbeatEvent = {
  id: string; kind: "xhs" | "music" | "photo" | "doodle" | "reminder" | "perception";
  characterId?: string; shared?: boolean; reason: string; at: number;
  noteId?: string; commentId?: string;
};
export const DEFAULT_CONFIG: HeartbeatConfig = {
  enabled: false, tickMinutes: 10, cooldownMinutes: 120, dailyLimit: 3,
  threshold: 60, quietEnabled: true, quietStart: "23:00", quietEnd: "08:00",
};
export const values = (n: number): DriveValues => Object.fromEntries(DRIVES.map(k => [k, n])) as DriveValues;
const clamp = (n: number, min = 0, max = 100) => Math.max(min, Math.min(max, n));
function number(v: unknown, fallback: number, min: number, max: number): number {
  return typeof v === "number" && Number.isFinite(v) ? clamp(v, min, max) : fallback;
}
const clock = (v: unknown, fallback: string) => typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : fallback;
export function normalizeConfig(raw: Partial<HeartbeatConfig> = {}): HeartbeatConfig {
  return {
    enabled: raw.enabled === true,
    tickMinutes: number(raw.tickMinutes, 10, 1, 1440),
    cooldownMinutes: number(raw.cooldownMinutes, 120, 1, 10080),
    dailyLimit: Math.floor(number(raw.dailyLimit, 3, 0, 20)),
    threshold: number(raw.threshold, 60, 0, 100),
    quietEnabled: raw.quietEnabled !== false,
    quietStart: clock(raw.quietStart, "23:00"), quietEnd: clock(raw.quietEnd, "08:00"),
  };
}
export function normalizeRole(raw: Partial<RoleConfig> = {}, personality = ""): RoleConfig {
  const weights = values(1);
  if (/黏|依恋|温柔|体贴/.test(personality)) weights.care = 1.3;
  if (/好奇|探索|活泼/.test(personality)) weights.curiosity = 1.3;
  if (/外向|健谈|社交/.test(personality)) weights.social = 1.3;
  if (/责任|认真|严谨/.test(personality)) weights.responsibility = 1.3;
  if (/内向|安静|寡言/.test(personality)) weights.social = 0.7;
  const flow: DriveValues = { care: 3, curiosity: 2, boredom: 1.5, responsibility: 1, social: 2, loss: 0.5, stress: 0.5, fatigue: 1 };
  const normalizeValues = (v: Partial<DriveValues> | undefined, base: DriveValues, max: number) =>
    Object.fromEntries(DRIVES.map(k => [k, number(v?.[k], base[k], 0, max)])) as DriveValues;
  return {
    enabled: raw.enabled === true, sleepEnabled: raw.sleepEnabled !== false,
    sleepStart: clock(raw.sleepStart, "00:00"), sleepEnd: clock(raw.sleepEnd, "07:00"),
    listenTogether: raw.listenTogether === true, perception: raw.perception === true,
    background: raw.background !== false,
    actionCooldownMinutes: number(raw.actionCooldownMinutes, 60, 5, 1440),
    dailyActionLimit: Math.floor(number(raw.dailyActionLimit, 4, 0, 20)),
    weights: normalizeValues(raw.weights, weights, 3),
    inflow: normalizeValues(raw.inflow, flow, 20), outflow: normalizeValues(raw.outflow, values(12), 50),
  };
}
export function initialState(characterId: string, now: number): HeartbeatState {
  return { version: 1, characterId, drives: values(15), updatedAt: now, lastContactAt: 0,
    lastSpokeAt: 0, day: "", spoken: 0, lastActionAt: 0, actions: 0, lastWakeAt: 0, seenEvents: [], memory: "" };
}
export function localDay(now: number): string {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export function inWindow(now: number, start: string, end: string, timeZone?: string): boolean {
  let hhmm: string;
  try { hhmm = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(now); }
  catch { return true; } // Invalid clock/timezone: stay silent.
  // Equal endpoints mean a full day, useful for an explicit all-day DND.
  return start === end || (start < end ? hhmm >= start && hhmm < end : hhmm >= start || hhmm < end);
}
export function updateDesire(state: HeartbeatState, role: RoleConfig, now: number, lastContactAt: number, sleeping: boolean, events: HeartbeatEvent[]): { state: HeartbeatState; intent: Drive; intensity: number } {
  const next = { ...state, drives: { ...state.drives }, seenEvents: [...state.seenEvents] };
  const hours = clamp((now - state.updatedAt) / 3600000, 0, 6); // No catch-up storm after a suspended tab.
  const contacted = lastContactAt > state.lastContactAt;
  for (const k of DRIVES) {
    const drain = contacted && ["care", "social", "loss", "boredom"].includes(k) ? role.outflow[k] : 0;
    next.drives[k] = clamp(state.drives[k] + role.inflow[k] * hours - drain);
  }
  if (lastContactAt && now - lastContactAt > 6 * 3600000) next.drives.care = clamp(next.drives.care + hours * 2);
  // Couplings use the previous snapshot, so key iteration order has no effect.
  next.drives.stress = clamp(next.drives.stress + state.drives.responsibility * hours * 0.01);
  next.drives.loss = clamp(next.drives.loss + state.drives.care * hours * 0.005);
  next.drives.fatigue = clamp(next.drives.fatigue + state.drives.stress * hours * 0.01 - (sleeping ? hours * 15 : 0));
  const unique = events.filter(e => !next.seenEvents.includes(e.id));
  for (const kind of new Set(unique.map(e => e.kind))) {
    const drive: Drive = kind === "xhs" ? "social" : kind === "reminder" || kind === "perception" ? "responsibility" : "curiosity";
    next.drives[drive] = clamp(next.drives[drive] + 30);
  }
  next.seenEvents = [...next.seenEvents, ...unique.map(e => e.id)].slice(-100);
  next.updatedAt = Math.max(now, state.updatedAt);
  next.lastContactAt = Math.max(state.lastContactAt, lastContactAt);
  if (next.day !== localDay(now)) { next.day = localDay(now); next.spoken = 0; next.actions = 0; }
  const scores = DRIVES.map(k => ({ k, score: clamp(next.drives[k] * role.weights[k] - (["fatigue", "stress"].includes(k) ? 0 : next.drives.fatigue * 0.15)) }));
  scores.sort((a, b) => b.score - a.score);
  return { state: next, intent: scores[0].k, intensity: scores[0].score };
}
export function speechGate(config: HeartbeatConfig, state: HeartbeatState, now: number, intensity: number, quiet: boolean): string | null {
  if (!config.enabled) return "disabled";
  if (quiet) return "quiet_window";
  if (state.lastSpokeAt && now - state.lastSpokeAt < config.cooldownMinutes * 60000) return "cooldown";
  if ((state.day === localDay(now) ? state.spoken : 0) >= config.dailyLimit) return "daily_limit";
  if (intensity < config.threshold) return "low_intensity";
  return null;
}
export type HeartbeatPlan = {
  messages: string[]; action?: { type: "diary" | "memory" | "xhs_browse" | "xhs_like" | "xhs_comment" | "music_browse" | "music_share"; text: string; noteId: string };
};
export function parsePlan(raw: string): HeartbeatPlan {
  const clean = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  if (!clean || /^(?:\[HEARTBEAT_SILENT\]|<HEARTBEAT_SILENT\s*\/?>)$/.test(clean)) return { messages: [] };
  const data = JSON.parse(clean);
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("invalid_plan");
  const messages: string[] = [];
  if (data.silent !== true && Array.isArray(data.messages)) {
    for (const item of data.messages.slice(0, 2)) {
      if (typeof item !== "string" || /[<>\[\]【】]/.test(item) || item.length > 240) throw new Error("invalid_message");
      for (const sentence of item.trim().match(/[^。！？!?\n]+[。！？!?]?/g) || []) {
        if (messages.length < 2 && sentence.trim()) messages.push(sentence.trim().slice(0, 120));
      }
    }
  }
  let action: HeartbeatPlan["action"];
  if (data.action != null) {
    const a = data.action;
    if (!["diary", "memory", "xhs_browse", "xhs_like", "xhs_comment", "music_browse", "music_share"].includes(a.type)) throw new Error("invalid_action");
    action = { type: a.type, text: typeof a.text === "string" ? a.text.trim().slice(0, 1200) : "", noteId: typeof a.noteId === "string" ? a.noteId.slice(0, 160) : "" };
  }
  return { messages, action };
}
