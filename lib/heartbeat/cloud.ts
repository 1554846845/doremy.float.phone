import { upsertEvent } from "../xiaohongshu-memory";
import { loadActiveAccountId } from "../account-client";
import type { Character } from "../character-types";
import type { ChatMessage } from "../chat-storage";
import type { CloudProactiveConfig } from "../cloud-proactive-config";
import { loadPushQuietHours } from "../push-client";
import { loadHeartbeatConfig, loadHeartbeatRole, loadHeartbeatState, saveHeartbeatState } from "./storage";
import type { HeartbeatEvent, HeartbeatState } from "./core";
import { replyToUrgentXhs } from "./xhs-urgent";

export function current(account?: string) {
    return !!account && account === loadActiveAccountId();
}

export async function snapshot(account: string, c: Character, history: ChatMessage[], muted: boolean) {
    const config = await loadHeartbeatConfig(account);
    const role = await loadHeartbeatRole(account, c.id, c.personality || c.persona);
    const state = await loadHeartbeatState(account, c.id, Date.now());
    const lastContact = history.reduce((t,m) => ["assistant","user"].includes(m.role) ? Math.max(t, Date.parse(m.createdAt) || 0) : t, 0);
    return { account, muted, config, role, state, lastContact, timeZone: c.timeZone, quiet: loadPushQuietHours() };
}

export async function restore(config: CloudProactiveConfig, data: {
    deliveries?: {status:string; key:string; characterId:string; account:string; at:number; title:string; name:string; uid:string; quote:string; actor:string; content:string; noteId:string}[];
    states: HeartbeatState[];
    urgent: { event: HeartbeatEvent; reply: string }[];
    account?: string;
}) {
    const account = config.account!;
    if (data.account && data.account !== account) throw Error("云端心跳属于其他账号，请分开部署");
    for (const d of data.deliveries || []) {
        if (!current(account) || d.status !== "sent" || d.account !== account || !config.characters.includes(d.characterId)) continue;
        const timestamp = new Date(d.at).toISOString();
        upsertEvent(d.characterId,{id:d.key,timestamp,content:`[小红书 ${timestamp}] ${d.actor}在《${d.title || d.noteId}》回复${d.name}（UID ${d.uid}），对方原话：“${d.quote.slice(0,360)}”，我回复：“${d.content}”。`});
    }
    for (const remote of data.states) {
        if (!current(account) || !config.characters.includes(remote.characterId) || !navigator.locks) continue;
        await navigator.locks.request("ai-phone-heartbeat:" + JSON.stringify(account), async () => {
            const local = await loadHeartbeatState(account, remote.characterId, Date.now());
            if (!current(account) || remote.version !== 1 || remote.lastSpokeAt <= local.lastSpokeAt && remote.updatedAt <= local.updatedAt) return;
            const next = remote.updatedAt > local.updatedAt ? remote : local;
            await saveHeartbeatState(account, {
                ...next, memory: local.memory, lastActionAt: local.lastActionAt,
                actions: local.day === next.day ? local.actions : next.actions,
                lastSpokeAt: Math.max(remote.lastSpokeAt, local.lastSpokeAt),
                spoken: local.day === remote.day ? Math.max(remote.spoken, local.spoken) : next.spoken,
                seenEvents: [...new Set([...local.seenEvents, ...remote.seenEvents])].slice(-100),
            });
        });
    }
    for (const {event} of data.urgent) {
        if (!event.characterId || !current(account) || !config.characters.includes(event.characterId)) continue;
        if ((await loadHeartbeatState(account, event.characterId, Date.now())).seenEvents.includes(event.id)) continue;
        await replyToUrgentXhs(account, event, () => current(account), new Set());
    }
}
