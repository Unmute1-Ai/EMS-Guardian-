/**
 * What 911 Access keeps in this browser, and nothing else:
 * - display preferences (text size, contrast, alerts, silent mode, online lookup): not personal;
 * - a home address, only when the person turns on "Save my home address".
 * Communication needs are kept by the shared Argus profile (src/lib/sosProfile.ts).
 * Messages, locations and lookups are never stored. Stored values are untrusted and validated on read.
 */
import { cleanField, isBorough, type Borough } from './nyc';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export type TextSize = 'standard' | 'large' | 'xlarge';
export type Contrast = 'system' | 'high';

export interface Prefs {
  textSize: TextSize;
  contrast: Contrast;
  /** Vibration and slow flashing on the full-screen message. */
  alerts: boolean;
  /** No vibration or flashing at all, whatever else is chosen. */
  silent: boolean;
  /** Allow sending GPS coordinates to NYC GeoSearch to find the nearest address. */
  onlineLookup: boolean;
}

export const PREFS_KEY = 'argus911.prefs.v1';
export const HOME_KEY = 'argus911.home.v1';

export const DEFAULT_PREFS: Prefs = { textSize: 'standard', contrast: 'system', alerts: true, silent: false, onlineLookup: true };

export function parsePrefs(raw: string | null): Prefs {
  if (!raw) return { ...DEFAULT_PREFS };
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object') return { ...DEFAULT_PREFS };
    return {
      textSize: v.textSize === 'large' || v.textSize === 'xlarge' ? v.textSize : 'standard',
      contrast: v.contrast === 'high' ? 'high' : 'system',
      alerts: typeof v.alerts === 'boolean' ? v.alerts : DEFAULT_PREFS.alerts,
      silent: typeof v.silent === 'boolean' ? v.silent : DEFAULT_PREFS.silent,
      onlineLookup: typeof v.onlineLookup === 'boolean' ? v.onlineLookup : DEFAULT_PREFS.onlineLookup,
    };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export interface Home { address: string; apt: string; crossStreets: string; borough: Borough | null }

export function parseHome(raw: string | null): Home | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    if (!v || typeof v !== 'object') return null;
    const home: Home = {
      address: cleanField(v.address),
      apt: cleanField(v.apt, 20),
      crossStreets: cleanField(v.crossStreets),
      borough: isBorough(v.borough) ? v.borough : null,
    };
    return home.address || home.crossStreets ? home : null;
  } catch {
    return null;
  }
}

function read(store: Store | undefined, key: string): string | null {
  try { return store?.getItem(key) ?? null; } catch { return null; }
}
function write(store: Store | undefined, key: string, value: string): boolean {
  try { store?.setItem(key, value); return !!store; } catch { return false; }
}
function remove(store: Store | undefined, key: string): void {
  try { store?.removeItem(key); } catch { /* storage unavailable */ }
}

export const loadPrefs = (s: Store | undefined) => parsePrefs(read(s, PREFS_KEY));
export const savePrefs = (s: Store | undefined, p: Prefs) => write(s, PREFS_KEY, JSON.stringify(p));
export const loadHome = (s: Store | undefined) => parseHome(read(s, HOME_KEY));
export const saveHome = (s: Store | undefined, h: Home) => write(s, HOME_KEY, JSON.stringify(h));
export const forgetHome = (s: Store | undefined) => remove(s, HOME_KEY);

export function browserStore(): Store | undefined {
  try { return typeof window !== 'undefined' ? window.localStorage : undefined; } catch { return undefined; }
}
