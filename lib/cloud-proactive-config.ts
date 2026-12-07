import { kvGet, kvSet, registerKvMigration } from './kv-db';
const KEY = 'cloud_proactive_v1';
registerKvMigration(KEY);
export type CloudProactiveConfig = { enabled: boolean; url: string; token: string; device: string; characters: string[]; browse: boolean; interests: string };
export function loadCloudProactive(): CloudProactiveConfig {
  const defaults: CloudProactiveConfig = { enabled: false, url: 'https://float-proactive.float-proactive-worker.workers.dev', token: '', device: '', characters: [], browse: false, interests: '' };
  try { return { ...defaults, ...JSON.parse(kvGet(KEY) || '{}') }; } catch { return defaults; }
}
export function saveCloudProactive(config: CloudProactiveConfig) { kvSet(KEY, JSON.stringify(config)); window.dispatchEvent(new Event('cloud-proactive-config')); }
export function usesCloudProactive(characterId: string | null | undefined) { const c = loadCloudProactive(); return c.enabled && !!characterId && c.characters.includes(characterId); }
