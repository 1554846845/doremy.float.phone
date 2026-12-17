import type { Character } from "./character-types";
import type { CheckPhoneXiaohongshuPayload } from "./checkphone-config";
import { readPhoneSnapshotCache } from "./checkphone-storage";

export function resolveCharacterXiaohongshuDisplayName(character: Pick<Character, "id" | "name">): string {
  const snapshot = readPhoneSnapshotCache<CheckPhoneXiaohongshuPayload>(character.id, "xiaohongshu");
  const profileName = snapshot?.payload?.profile?.name?.trim();
  return profileName || character.name;
}

/** The mention picker can use a followed account nickname instead of the role's name. */
export function isCharacterXiaohongshuMention(text: string, character: Pick<Character, "id" | "name">, accounts: Array<{ id: string; name: string }> = []): boolean {
  const names = [character.name, resolveCharacterXiaohongshuDisplayName(character), ...accounts.filter(a => a.id === character.id).map(a => a.name)];
  return names.some(name => !!name?.trim() && text.replaceAll("＠", "@").includes(`@${name.trim()}`));
}
