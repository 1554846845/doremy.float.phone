import { loadActiveAccountId } from "./account-client";
import { kvGet, kvSet, registerKvMigration } from './kv-db';
import { serviceDefault } from "./service-defaults";
const KEY = 'cloud_proactive_v1';
registerKvMigration(KEY);
export type CloudProactiveConfig = { daemon?: boolean; account?: string; enabled: boolean; url: string; token: string; device: string; characters: string[]; browse: boolean; interests: string };
export function loadCloudProactive(): CloudProactiveConfig {
  const defaults: CloudProactiveConfig = { enabled: false, daemon: true, url: serviceDefault('heartbeat'), token: '', device: '', characters: [], browse: false, interests: '' };
  try {
    const saved = kvGet(KEY);
    const config = saved ? { ...defaults, daemon: false, ...JSON.parse(saved) } : defaults;
    if (config.daemon && config.url === '/heartbeat') config.url = defaults.url;
    return config;
  } catch { return defaults; }
}
export function saveCloudProactive(config: CloudProactiveConfig) { kvSet(KEY, JSON.stringify(config)); window.dispatchEvent(new Event('cloud-proactive-config')); }
export function usesCloudProactive(characterId: string | null | undefined) { const c = loadCloudProactive(); return c.enabled && (!c.daemon || c.account === loadActiveAccountId()) && !!characterId && c.characters.includes(characterId); }
