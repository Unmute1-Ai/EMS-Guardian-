/**
 * New York City facts the 911 Access screens depend on, kept in one place so they can be
 * reviewed against official sources. Pure data and functions: no DOM, no network.
 *
 * Sources (checked 2026-12-11):
 * - NYC Text-to-911: https://www.nyc.gov/site/text911/index.page
 *   "Always call 911 if you can. Text only if you can't." English and Spanish in the five boroughs.
 *   Text the reason, full address, cross streets and borough; complete words; no group chats,
 *   photos, videos, GIFs or emojis; tell the operator if you are Deaf; the operator ends the chat.
 * - MOPD emergency assistance: https://www.nyc.gov/site/mopd/resources/emergency-assistance.page
 *   LinkNYC kiosks: red 911 button, then "Connect to VRS"; kiosks have hearing loops.
 * - NYPD Language Access Plan (2022): 911 calls needing interpretation are handled through
 *   Language Line and Spanish-speaking call-takers.
 */
import type { GeoFix, Lang } from '../../lib/intent';

export const EMERGENCY_NUMBER = '911';
export const NON_EMERGENCY_NUMBER = '311';
export const CRISIS_NUMBER = '988';

export const OFFICIAL_LINKS = {
  text911: 'https://www.nyc.gov/site/text911/index.page',
  mopdEmergency: 'https://www.nyc.gov/site/mopd/resources/emergency-assistance.page',
  linkNycVrs: 'https://www.link.nyc/faq.html#vrs',
  notifyNyc: 'https://a858-nycnotify.nyc.gov/notifynyc/',
  portal311: 'https://portal.311.nyc.gov/',
  lifeline988: 'https://988lifeline.org/',
} as const;

export type Borough = 'manhattan' | 'bronx' | 'brooklyn' | 'queens' | 'staten_island';

export const BOROUGHS: readonly { id: Borough; label: Record<Lang, string> }[] = [
  { id: 'manhattan', label: { en: 'Manhattan', es: 'Manhattan' } },
  { id: 'bronx', label: { en: 'The Bronx', es: 'El Bronx' } },
  { id: 'brooklyn', label: { en: 'Brooklyn', es: 'Brooklyn' } },
  { id: 'queens', label: { en: 'Queens', es: 'Queens' } },
  { id: 'staten_island', label: { en: 'Staten Island', es: 'Staten Island' } },
];

export function boroughLabel(b: Borough, lang: Lang): string {
  return BOROUGHS.find((x) => x.id === b)!.label[lang];
}

/** Accepts names as GeoSearch, people and county names write them. Unknown input gives null. */
export function parseBorough(raw: unknown): Borough | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase().replace(/^the\s+/, '').replace(/\s+/g, ' ');
  switch (s) {
    case 'manhattan': case 'new york county': return 'manhattan';
    case 'bronx': case 'bronx county': case 'el bronx': return 'bronx';
    case 'brooklyn': case 'kings county': return 'brooklyn';
    case 'queens': case 'queens county': return 'queens';
    case 'staten island': case 'richmond county': return 'staten_island';
    default: return null;
  }
}

export const isBorough = (v: unknown): v is Borough => typeof v === 'string' && BOROUGHS.some((b) => b.id === v);

/**
 * Bounding box around the five boroughs. A point inside is not proof of being in NYC (the box
 * includes parts of New Jersey and Nassau County), but a point outside is certainly not in NYC,
 * which is what the "outside NYC" warning needs.
 */
export const NYC_BOUNDS = { minLat: 40.4774, maxLat: 40.9176, minLng: -74.2591, maxLng: -73.7004 } as const;

export function inNycBounds(fix: Pick<GeoFix, 'lat' | 'lng'>): boolean {
  return fix.lat >= NYC_BOUNDS.minLat && fix.lat <= NYC_BOUNDS.maxLat
    && fix.lng >= NYC_BOUNDS.minLng && fix.lng <= NYC_BOUNDS.maxLng;
}

/** Where the person is. Every text field is user-entered or looked up, and always editable. */
export interface Place {
  address: string;
  apt: string;
  crossStreets: string;
  landmark: string;
  borough: Borough | null;
  gps: GeoFix | null;
}

export const EMPTY_PLACE: Place = { address: '', apt: '', crossStreets: '', landmark: '', borough: null, gps: null };

export const MAX_FIELD = 120;

/** Collapses whitespace, strips control characters and caps length. */
export function cleanField(raw: unknown, max = MAX_FIELD): string {
  if (typeof raw !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function validFix(v: unknown): GeoFix | null {
  if (!v || typeof v !== 'object') return null;
  const { lat, lng, accuracy } = v as Record<string, unknown>;
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const acc = typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null;
  return { lat, lng, accuracy: acc };
}

export function hasLocation(p: Place): boolean {
  return !!(p.address || p.crossStreets || p.landmark || p.gps);
}

/** "123 Main St, Apt 4B, Brooklyn" style line, in the chosen language. Empty when nothing is known. */
export function formatAddress(p: Place, lang: Lang): string {
  const parts: string[] = [];
  if (p.address) parts.push(p.address);
  if (p.apt) parts.push(`${lang === 'es' ? 'Apto' : 'Apt'} ${p.apt}`);
  if (p.borough) parts.push(boroughLabel(p.borough, lang));
  return parts.join(', ');
}

/** Turns "1540 BROADWAY" or "W 42ND ST" into "1540 Broadway" / "W 42nd St" for reading aloud and texting. */
export function titleCaseAddress(raw: string): string {
  return raw.toLowerCase().replace(/(^|[\s\-/])([a-z])/g, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
}
