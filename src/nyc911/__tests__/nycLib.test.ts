/**
 * NYC place helpers, GeoSearch parsing, sms: links, stored preferences and interpreter cards.
 * Run: npm test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBorough, inNycBounds, formatAddress, titleCaseAddress, cleanField, validFix, EMPTY_PLACE, BOROUGHS } from '../lib/nyc';
import { buildReverseUrl, parseReverse, reverseGeocode } from '../lib/geosearch';
import { smsHref, telHref, isAppleMobile } from '../lib/sms';
import { parsePrefs, parseHome, loadHome, saveHome, forgetHome, savePrefs, loadPrefs, DEFAULT_PREFS, HOME_KEY } from '../lib/storage';
import { INTERPRETER_LANGUAGES, interpreterRequest } from '../lib/interpreters';
import { parseProfile } from '../../lib/sosProfile';

// Shape of a real GeoSearch v2 reverse response (trimmed), captured 2026-12-11 for a public point in Times Square.
const GEOSEARCH_SAMPLE = {
  type: 'FeatureCollection',
  features: [{
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [-73.984814, 40.758067] },
    properties: {
      name: '1540 BROADWAY', housenumber: '1540', street: 'BROADWAY', postalcode: '10036', confidence: 0.8,
      distance: 0.058, borough: 'Manhattan', neighbourhood: 'Midtown West', label: '1540 BROADWAY, New York, NY, USA',
    },
  }],
};

test('boroughs parse from GeoSearch, county and everyday names', () => {
  assert.equal(parseBorough('Manhattan'), 'manhattan');
  assert.equal(parseBorough('The Bronx'), 'bronx');
  assert.equal(parseBorough('kings county'), 'brooklyn');
  assert.equal(parseBorough('Staten  Island'), 'staten_island');
  assert.equal(parseBorough('Richmond County'), 'staten_island');
  assert.equal(parseBorough('Hoboken'), null);
  assert.equal(parseBorough(42), null);
  assert.equal(BOROUGHS.length, 5);
});

test('NYC bounds reject points that are certainly outside the city', () => {
  assert.ok(inNycBounds({ lat: 40.758, lng: -73.9855 })); // Times Square
  assert.ok(inNycBounds({ lat: 40.5795, lng: -74.1502 })); // Staten Island
  assert.ok(!inNycBounds({ lat: 42.6526, lng: -73.7562 })); // Albany
  assert.ok(!inNycBounds({ lat: 40.7357, lng: -74.3 })); // west of the city
});

test('address formatting, cleaning and title case', () => {
  assert.equal(formatAddress({ ...EMPTY_PLACE, address: '1 Main St', apt: '2F', borough: 'queens' }, 'en'), '1 Main St, Apt 2F, Queens');
  assert.equal(formatAddress({ ...EMPTY_PLACE, address: '1 Main St', apt: '2F', borough: 'bronx' }, 'es'), '1 Main St, Apto 2F, El Bronx');
  assert.equal(titleCaseAddress('W 42ND ST'), 'W 42nd St');
  assert.equal(titleCaseAddress('1540 BROADWAY'), '1540 Broadway');
  assert.equal(cleanField('  a\u0000b \n c  '), 'a b c');
  assert.equal(cleanField('x'.repeat(500)).length, 120);
  assert.equal(cleanField(undefined), '');
});

test('validFix accepts real coordinates only', () => {
  assert.deepEqual(validFix({ lat: 40.7, lng: -74, accuracy: 5 }), { lat: 40.7, lng: -74, accuracy: 5 });
  assert.deepEqual(validFix({ lat: 40.7, lng: -74, accuracy: -1 }), { lat: 40.7, lng: -74, accuracy: null });
  assert.equal(validFix({ lat: 91, lng: 0 }), null);
  assert.equal(validFix({ lat: '40', lng: 0 }), null);
  assert.equal(validFix(null), null);
});

test('GeoSearch reverse URL and response parsing', () => {
  assert.equal(buildReverseUrl({ lat: 40.758, lng: -73.9855 }),
    'https://geosearch.planninglabs.nyc/v2/reverse?point.lat=40.758000&point.lon=-73.985500&size=1');
  assert.deepEqual(parseReverse(GEOSEARCH_SAMPLE), {
    address: '1540 Broadway', borough: 'manhattan', postalcode: '10036', neighbourhood: 'Midtown West', distanceKm: 0.058,
  });
  assert.equal(parseReverse({ features: [] }), null);
  assert.equal(parseReverse('nope'), null);
  assert.equal(parseReverse({ features: [{ properties: { housenumber: 7 } }] }), null);
  // Hostile values are cleaned, not trusted.
  const odd = parseReverse({ features: [{ properties: { name: 'PIER 17\u0000', borough: 'Atlantis', postalcode: '<b>', distance: -3 } }] });
  assert.deepEqual(odd, { address: 'Pier 17', borough: null, postalcode: '', neighbourhood: '', distanceKm: null });
});

test('reverseGeocode never throws: offline, HTTP errors and timeouts give null', async () => {
  const fix = { lat: 40.758, lng: -73.9855, accuracy: 10 };
  const ok = async () => new Response(JSON.stringify(GEOSEARCH_SAMPLE), { status: 200 });
  assert.equal((await reverseGeocode(fix, { fetchImpl: ok as typeof fetch }))?.address, '1540 Broadway');
  const offline = async () => { throw new TypeError('Failed to fetch'); };
  assert.equal(await reverseGeocode(fix, { fetchImpl: offline as typeof fetch }), null);
  const err = async () => new Response('busy', { status: 503 });
  assert.equal(await reverseGeocode(fix, { fetchImpl: err as typeof fetch }), null);
  const hang = (_u: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_r, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });
  assert.equal(await reverseGeocode(fix, { fetchImpl: hang as typeof fetch, timeoutMs: 20 }), null);
});

test('sms: and tel: links for iPhone and Android', () => {
  assert.equal(smsHref('911', 'Fire.\nAddress: 1 Main St', true), 'sms:911&body=Fire.%0AAddress%3A%201%20Main%20St');
  assert.equal(smsHref('9-1-1', 'Fire.', false), 'sms:911?body=Fire.');
  assert.equal(telHref('911'), 'tel:911');
  assert.equal(smsHref('988', '', false), 'sms:988');
  assert.ok(isAppleMobile({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' }));
  assert.ok(isAppleMobile({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5, platform: 'MacIntel' }));
  assert.ok(!isAppleMobile({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0, platform: 'MacIntel' }));
  assert.ok(!isAppleMobile({ userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9)' }));
});

test('stored preferences and home address are validated on read', () => {
  assert.deepEqual(parsePrefs(null), DEFAULT_PREFS);
  assert.deepEqual(parsePrefs('{bad'), DEFAULT_PREFS);
  assert.deepEqual(parsePrefs(JSON.stringify({ textSize: 'huge', contrast: 'high', alerts: 'yes', silent: true, onlineLookup: false })),
    { textSize: 'standard', contrast: 'high', alerts: true, silent: true, onlineLookup: false });
  assert.deepEqual(parseHome(JSON.stringify({ address: ' 1 Main St ', apt: '2', borough: 'queens', crossStreets: '' })),
    { address: '1 Main St', apt: '2', crossStreets: '', borough: 'queens' });
  assert.deepEqual(parseHome(JSON.stringify({ address: '1 Main St', borough: 'Narnia' }))?.borough, null);
  assert.equal(parseHome(JSON.stringify({ address: '', crossStreets: '' })), null);
  assert.equal(parseHome('[]'), null);
});

test('home address round-trips and storage failures do not throw', () => {
  const m = new Map<string, string>();
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  assert.ok(saveHome(store, { address: '1 Main St', apt: '', crossStreets: 'Elm St', borough: 'brooklyn' }));
  assert.equal(loadHome(store)?.crossStreets, 'Elm St');
  forgetHome(store);
  assert.equal(m.has(HOME_KEY), false);
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
  assert.equal(loadHome(broken), null);
  assert.deepEqual(loadPrefs(broken), DEFAULT_PREFS);
  assert.equal(savePrefs(broken, DEFAULT_PREFS), false);
  assert.doesNotThrow(() => forgetHome(broken));
});

test('"I can\'t talk safely" is never saved to the on-device profile', () => {
  assert.deepEqual(parseProfile(JSON.stringify({ lang: 'en', about: ['deaf', 'cant_talk_safely'] })), { lang: 'en', about: ['deaf'] });
});

test('interpreter cards: unique ids, English request, RTL marked', () => {
  const ids = new Set(INTERPRETER_LANGUAGES.map((l) => l.id));
  assert.equal(ids.size, INTERPRETER_LANGUAGES.length);
  const ru = INTERPRETER_LANGUAGES.find((l) => l.id === 'russian')!;
  assert.equal(interpreterRequest(ru), 'I speak Russian. I need a Russian interpreter.');
  assert.match(interpreterRequest(INTERPRETER_LANGUAGES.find((l) => l.signed)!), /ASL interpreter/);
  assert.ok(INTERPRETER_LANGUAGES.filter((l) => l.rtl).every((l) => ['ar', 'ur', 'yi'].includes(l.tag)));
});
