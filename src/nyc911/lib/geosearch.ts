/**
 * Nearest-address lookup with NYC Planning's GeoSearch (Pelias), the City's free, keyless geocoder.
 * https://geosearch.planninglabs.nyc/v2/reverse?point.lat=..&point.lon=..
 *
 * Privacy: this sends the phone's coordinates to NYC Planning. The UI says so next to the button,
 * the lookup can be switched off in Settings, and nothing is stored. The response is untrusted
 * input and is validated field by field.
 */
import type { GeoFix } from '../../lib/intent';
import { cleanField, parseBorough, titleCaseAddress, type Borough } from './nyc';

export const GEOSEARCH_BASE = 'https://geosearch.planninglabs.nyc/v2';

/** Beyond this distance (km) the "nearest address" may be a different building; the UI asks to check it. */
export const NEAR_KM = 0.1;

export interface AddressMatch {
  /** House number and street, e.g. "1540 Broadway", or a place name. */
  address: string;
  borough: Borough | null;
  postalcode: string;
  neighbourhood: string;
  /** Distance in km from the GPS point to the match, when GeoSearch reports it. */
  distanceKm: number | null;
}

export function buildReverseUrl(fix: Pick<GeoFix, 'lat' | 'lng'>): string {
  const lat = fix.lat.toFixed(6);
  const lon = fix.lng.toFixed(6);
  return `${GEOSEARCH_BASE}/reverse?point.lat=${lat}&point.lon=${lon}&size=1`;
}

export function parseReverse(json: unknown): AddressMatch | null {
  if (!json || typeof json !== 'object') return null;
  const features = (json as { features?: unknown }).features;
  if (!Array.isArray(features) || features.length === 0) return null;
  const props = (features[0] as { properties?: unknown })?.properties;
  if (!props || typeof props !== 'object') return null;
  const p = props as Record<string, unknown>;

  const house = cleanField(p.housenumber, 20);
  const street = cleanField(p.street, 80);
  const name = cleanField(p.name, 100);
  const raw = house && street ? `${house} ${street}` : name;
  if (!raw) return null;

  const d = typeof p.distance === 'number' && Number.isFinite(p.distance) && p.distance >= 0 ? p.distance : null;
  return {
    address: titleCaseAddress(raw),
    borough: parseBorough(p.borough),
    postalcode: /^\d{5}$/.test(String(p.postalcode ?? '')) ? String(p.postalcode) : '',
    neighbourhood: cleanField(p.neighbourhood, 60),
    distanceKm: d,
  };
}

export interface LookupOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/** Resolves to null on any failure (offline, timeout, bad response); never throws. */
export async function reverseGeocode(fix: GeoFix, { fetchImpl = fetch, timeoutMs = 6000 }: LookupOptions = {}): Promise<AddressMatch | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(buildReverseUrl(fix), {
      signal: ctrl.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    return parseReverse(await res.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
