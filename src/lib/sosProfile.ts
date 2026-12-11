/**
 * The SOS "about me" profile: language and communication needs, kept only in this browser's
 * localStorage when the user opts in. Never sent to the server. Stored data is treated as
 * untrusted and validated on read.
 */
import { getConcept, type Lang } from './intent';

/** Only lasting "about me" needs are saved; situational ones ("I can't talk safely") never are. */
export function isRememberable(id: string): boolean {
  const k = getConcept(id);
  return !!k && k.group === 'about' && !k.situational;
}

export interface SosProfile { lang: Lang; about: string[] }

export const PROFILE_KEY = 'guardian.sos.profile.v1';
export const DEFAULT_PROFILE: SosProfile = { lang: 'en', about: [] };

export function parseProfile(raw: string | null): SosProfile | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object') return null;
    const lang: Lang = v.lang === 'es' ? 'es' : 'en';
    const about = Array.isArray(v.about)
      ? [...new Set(v.about.filter((id: unknown) => typeof id === 'string' && isRememberable(id)))] as string[]
      : [];
    return { lang, about };
  } catch {
    return null;
  }
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function loadProfile(store: Store | undefined): SosProfile | null {
  try { return parseProfile(store?.getItem(PROFILE_KEY) ?? null); } catch { return null; }
}

export function saveProfile(store: Store | undefined, p: SosProfile): boolean {
  try { store?.setItem(PROFILE_KEY, JSON.stringify(p)); return !!store; } catch { return false; }
}

export function forgetProfile(store: Store | undefined): void {
  try { store?.removeItem(PROFILE_KEY); } catch { /* storage unavailable */ }
}
