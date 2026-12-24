import { GUEST, isProfileId, parseProfiles, profileDatabase } from "../domain/account/profile.js";
import type { AccountProfile } from "../domain/account/profile";

export const ACTIVE_KEY = "mafiko.account.active", PROFILES_KEY = "mafiko.account.profiles";
function read(key: string): string | null { try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; } }

/** "guest", a profile id, or undefined when nobody has chosen yet. */
export function readActive(): string | undefined {
    const value = read(ACTIVE_KEY);
    return value === GUEST || isProfileId(value) ? value : undefined;
}
/**
 * Fixed for the life of the document. A page that is open while another tab switches
 * account keeps writing to the ledger it was opened with, and is then reloaded.
 */
export const activeId = readActive() ?? GUEST;
export const isAccountActive = activeId !== GUEST;
export const readProfiles = (): AccountProfile[] => parseProfiles(read(PROFILES_KEY));
export const activeProfile = (): AccountProfile | undefined => readProfiles().find(profile => profile.id === activeId);
export const ledgerName = (id = activeId): string => profileDatabase("mafiko", id);
export const mindName = (id = activeId): string => profileDatabase("mafiko-mind", id);

export function rememberProfile(profile: AccountProfile): void {
    localStorage.setItem(PROFILES_KEY, JSON.stringify([...readProfiles().filter(item => item.id !== profile.id), profile]));
}
export function selectProfile(id: string): void { profileDatabase("mafiko", id); localStorage.setItem(ACTIVE_KEY, id); }
export function clearSelection(): void { localStorage.removeItem(ACTIVE_KEY); }
