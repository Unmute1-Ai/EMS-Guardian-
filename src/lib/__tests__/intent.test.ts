/**
 * Emergency Communication: intent model and on-device profile.
 * Run: npm test   (pure functions; no DOM, network or AI)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CONCEPTS, RESPONDER_REPLIES, createIntent, toggleConcept, urgencyOf, summarize, toSpeech, toSms,
  hapticPattern, isEmpty, cleanText, MAX_FREE_TEXT, FLASH_INTERVAL_MS, getConcept,
} from '../intent';
import { parseProfile, loadProfile, saveProfile, forgetProfile, PROFILE_KEY } from '../sosProfile';

test('every concept and reply has text in both languages and a unique id', () => {
  const ids = new Set<string>();
  for (const k of CONCEPTS) {
    assert.ok(!ids.has(k.id), `duplicate id ${k.id}`);
    ids.add(k.id);
    for (const lang of ['en', 'es'] as const) {
      assert.ok(k.label[lang].trim(), `${k.id} label ${lang}`);
      assert.ok(k.phrase[lang].trim(), `${k.id} phrase ${lang}`);
    }
  }
  for (const r of RESPONDER_REPLIES) assert.ok(r.text.en && r.text.es, r.id);
});

test('createIntent drops unknown and duplicate concepts and cleans text', () => {
  const i = createIntent({ concepts: ['medical', 'nope', 'medical', 'deaf'], freeText: '  my   son\n is  sick  ' });
  assert.deepEqual(i.concepts, ['medical', 'deaf']);
  assert.equal(i.freeText, 'my son is sick');
  assert.equal(cleanText('x'.repeat(500)).length, MAX_FREE_TEXT);
});

test('createIntent rejects invalid coordinates', () => {
  assert.equal(createIntent({ location: { lat: 91, lng: 0, accuracy: 5 } }).location, null);
  assert.equal(createIntent({ location: { lat: NaN, lng: 0, accuracy: 5 } }).location, null);
  assert.ok(createIntent({ location: { lat: 40.7, lng: -74, accuracy: 12 } }).location);
});

test('toggleConcept adds, removes and ignores unknown ids', () => {
  let s = toggleConcept([], 'fire');
  s = toggleConcept(s, 'deaf');
  assert.deepEqual(s, ['fire', 'deaf']);
  assert.deepEqual(toggleConcept(s, 'fire'), ['deaf']);
  assert.deepEqual(toggleConcept(s, 'bogus'), s);
});

test('urgency is the most urgent selected concept', () => {
  assert.equal(urgencyOf(createIntent({ concepts: ['deaf'] })), 'normal');
  assert.equal(urgencyOf(createIntent({ concepts: ['deaf', 'pain'] })), 'high');
  assert.equal(urgencyOf(createIntent({ concepts: ['pain', 'cant_breathe', 'deaf'] })), 'critical');
  assert.equal(urgencyOf(createIntent({ concepts: ['pain', 'chest'] })), 'critical'); // chest pain escalates
  assert.equal(urgencyOf(createIntent({ freeText: 'hello' })), 'normal');
});

test('summary puts what is happening first, then body, then how to talk to me, then words, then location', () => {
  const i = createIntent({
    concepts: ['deaf', 'pain', 'chest', 'medical'],
    freeText: 'started 10 minutes ago',
    location: { lat: 40.712776, lng: -74.005974, accuracy: 8.4 },
  });
  const s = summarize(i, 'en');
  assert.equal(s.urgency, 'critical');
  assert.equal(s.headline, 'EMERGENCY');
  assert.deepEqual(s.lines, [
    'I need medical help.',
    'I am in pain.',
    'My chest hurts.',
    'I am Deaf or hard of hearing. Please write or sign.',
    '“started 10 minutes ago”',
    'My location: 40.71278, -74.00597 (±8 m)',
  ]);
});

test('generic "I need help" is dropped once a specific need is chosen', () => {
  assert.deepEqual(summarize(createIntent({ concepts: ['help'] }), 'en').lines, ['I need help.']);
  assert.deepEqual(summarize(createIntent({ concepts: ['help', 'fire'] }), 'en').lines, ['There is a fire.']);
  // About-me details alone keep the generic line.
  assert.deepEqual(summarize(createIntent({ concepts: ['help', 'nonspeaking'] }), 'en').lines,
    ['I need help.', 'I cannot speak. I use this app to communicate.']);
});

test('Spanish summary uses Spanish phrases, headline and location label', () => {
  const s = summarize(createIntent({ concepts: ['lost', 'interpreter'], location: { lat: 1, lng: 2, accuracy: null } }), 'es');
  assert.equal(s.headline, 'NECESITO AYUDA');
  assert.deepEqual(s.lines, ['No sé dónde estoy.', 'Necesito un intérprete.', 'Mi ubicación: 1.00000, 2.00000']);
});

test('speech and SMS renderings', () => {
  const s = summarize(createIntent({ concepts: ['fire'], freeText: 'kitchen' }), 'en');
  assert.equal(toSpeech(s), 'Emergency. There is a fire. kitchen');
  assert.equal(toSms(s), 'EMERGENCY\nThere is a fire.\n“kitchen”');
});

test('empty intent', () => {
  assert.ok(isEmpty(createIntent()));
  assert.ok(!isEmpty(createIntent({ freeText: 'hi' })));
});

test('haptics escalate with urgency and flashing stays under 3 per second', () => {
  const total = (p: number[]) => p.filter((_, i) => i % 2 === 0).reduce((a, b) => a + b, 0);
  assert.ok(total(hapticPattern('critical')) > total(hapticPattern('high')));
  assert.ok(total(hapticPattern('high')) > total(hapticPattern('normal')));
  // One flash = on + off; WCAG 2.3.1 general threshold is 3 flashes per second.
  assert.ok(1000 / (2 * FLASH_INTERVAL_MS) <= 3);
});

test('profile parsing keeps only valid "about me" concepts and a known language', () => {
  assert.deepEqual(parseProfile(JSON.stringify({ lang: 'es', about: ['deaf', 'fire', 'deaf', 7, 'asl'] })), { lang: 'es', about: ['deaf', 'asl'] });
  assert.deepEqual(parseProfile(JSON.stringify({ lang: 'xx', about: 'deaf' })), { lang: 'en', about: [] });
  assert.equal(parseProfile('{not json'), null);
  assert.equal(parseProfile(null), null);
  assert.equal(getConcept('fire')?.group, 'need');
});

test('profile save, load and forget round-trip through storage', () => {
  const m = new Map<string, string>();
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  assert.equal(loadProfile(store), null);
  assert.ok(saveProfile(store, { lang: 'en', about: ['autistic'] }));
  assert.deepEqual(loadProfile(store), { lang: 'en', about: ['autistic'] });
  forgetProfile(store);
  assert.equal(m.has(PROFILE_KEY), false);
  // Storage that throws (private mode, quota) must not break the screen.
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
  assert.equal(loadProfile(broken), null);
  assert.equal(saveProfile(broken, { lang: 'en', about: [] }), false);
  assert.doesNotThrow(() => forgetProfile(broken));
  assert.equal(loadProfile(undefined), null);
});
