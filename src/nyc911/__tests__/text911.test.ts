/**
 * NYC Text-to-911 composer. Run: npm test (node:test via tsx; no DOM, network or AI).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  composeText911, packParts, smsLength, isGsm7, toGsmFriendly, stripEmoji, findAbbreviations,
  hasNonLatinLetters, SMS_LIMIT, type Text911Input,
} from '../lib/text911';
import { EMPTY_PLACE, type Place } from '../lib/nyc';

const place = (p: Partial<Place> = {}): Place => ({ ...EMPTY_PLACE, ...p });
const input = (p: Partial<Text911Input> = {}): Text911Input => ({ lang: 'en', concepts: [], freeText: '', place: place(), ...p });
const codes = (d: ReturnType<typeof composeText911>) => d.warnings.map((w) => w.code);

test('reason first, then address with borough, then how to communicate (NYC order)', () => {
  const d = composeText911(input({
    concepts: ['deaf', 'chest', 'medical'],
    place: place({ address: '120 Broadway', apt: '4B', borough: 'manhattan', crossStreets: 'Pine St and Cedar St' }),
  }));
  assert.deepEqual(d.lines, [
    'I need medical help.',
    'Address: 120 Broadway, Apt 4B, Manhattan.',
    'I am Deaf or hard of hearing. Please text me.',
    'Cross streets: Pine St and Cedar St.',
    'Pain or injury: chest.',
  ]);
  assert.deepEqual(d.warnings, []);
  assert.equal(d.encoding, 'gsm7');
});

test('the first text always carries what is happening and where', () => {
  const d = composeText911(input({
    concepts: ['cant_breathe', 'nonspeaking', 'autistic', 'dont_touch', 'asl'],
    freeText: 'My asthma inhaler is empty and the door is locked from inside, use the super to open it',
    place: place({ address: '1540 Broadway', borough: 'manhattan', crossStreets: 'W 46th St and W 45th St', landmark: 'Next to the theater', gps: { lat: 40.758067, lng: -73.984814, accuracy: 12 } }),
  }));
  assert.ok(d.parts.length > 1);
  assert.match(d.parts[0], /^I can't breathe\.\nAddress: 1540 Broadway, Manhattan\./);
  assert.match(d.parts[0], /\(1\/\d\)$/);
  for (const p of d.parts) assert.ok(smsLength(p, d.encoding) <= SMS_LIMIT[d.encoding], `too long: ${p}`);
  // Nothing is lost or reordered across parts.
  const rejoined = d.parts.map((p) => p.replace(/ \(\d\/\d\)$/, '')).join('\n');
  assert.equal(rejoined, d.body);
});

test('a single short message has no part marker', () => {
  const d = composeText911(input({ concepts: ['fire'], place: place({ address: '1 Main St', borough: 'brooklyn' }) }));
  assert.deepEqual(d.parts, ['There is a fire.\nAddress: 1 Main St, Brooklyn.']);
});

test('texting for someone else rephrases first-person needs', () => {
  const d = composeText911(input({ concepts: ['someone_else', 'cant_breathe', 'leg'], place: place({ address: '9 Bay St', borough: 'staten_island' }) }));
  assert.equal(d.lines[0], "Someone can't breathe.");
  assert.ok(d.lines.includes('Pain or injury: leg.'));
  assert.equal(composeText911(input({ concepts: ['someone_else'] })).lines[0], 'Someone else needs help.');
  assert.equal(composeText911(input({ concepts: ['help', 'fire'] })).lines[0], 'There is a fire.');
});

test('a long reason never pushes the location out of the first text', () => {
  const long = 'My father fell down the basement stairs and hit his head and now he is confused and will not wake up properly and is breathing very strangely please hurry';
  const d = composeText911(input({ freeText: long, place: place({ address: '350 Jay St', apt: '12', borough: 'brooklyn' }) }));
  assert.ok(d.parts.length > 1);
  // Text 1: the start of what is happening, then the address; text 2 carries on the reason.
  assert.match(d.parts[0], /^My father fell down .+ \.\.\.\nAddress: 350 Jay St, Apt 12, Brooklyn\. \(1\/2\)$/);
  assert.match(d.parts[1], /^\.\.\. .+please hurry \(2\/2\)$/);
  for (const p of d.parts) assert.ok(smsLength(p, d.encoding) <= SMS_LIMIT[d.encoding], `too long: ${p}`);
  assert.equal(d.encoding, 'gsm7');
  // Nothing is lost: the words still read in order, and the parts rejoin to the body.
  assert.equal(d.parts.map((p) => p.replace(/ \(\d\/\d\)$/, '')).join('\n'), d.body);
  assert.equal(d.lines[0].replace(/ \.\.\.$/, '') + ' ' + d.lines[2].replace(/^\.\.\. /, ''), long);
  // GPS-only location is protected the same way.
  const g = composeText911(input({ freeText: long, place: place({ gps: { lat: 40.6924, lng: -73.9874, accuracy: 9 } }) }));
  assert.match(g.parts[0], /\nGPS: 40\.69240, -73\.98740/);
  // A short reason keeps the NYC order: reason, then address.
  assert.match(composeText911(input({ concepts: ['fire'], place: place({ address: '1 Main St', borough: 'brooklyn' }) })).parts[0], /^There is a fire\./);
});

test('when texting for someone else, communication needs say they are the texter\'s', () => {
  const d = composeText911(input({ concepts: ['someone_else', 'cant_breathe', 'deaf', 'dont_touch'], place: place({ address: '9 Bay St', borough: 'staten_island' }) }));
  assert.ok(d.lines.includes('I (the person texting) am Deaf or hard of hearing. Please text me.'));
  assert.ok(d.lines.includes('Responders: please ask before touching me (the person texting).'));
  const es = composeText911(input({ lang: 'es', concepts: ['someone_else', 'medical', 'nonspeaking'] }));
  assert.ok(es.lines.some((l) => l.startsWith('Yo (quien escribe) no puedo hablar.')));
  // Texting for yourself keeps the plain first person.
  assert.ok(composeText911(input({ concepts: ['medical', 'deaf'] })).lines.includes('I am Deaf or hard of hearing. Please text me.'));
});

test('most urgent need comes first regardless of tap order', () => {
  const d = composeText911(input({ concepts: ['pain', 'bleeding'] }));
  assert.equal(d.lines[0], 'There is heavy bleeding. I am in pain.');
});

test("can't talk safely goes before other communication needs", () => {
  const d = composeText911(input({ concepts: ['unsafe', 'deaf', 'cant_talk_safely'], place: place({ address: '5 Elm Ave', borough: 'queens' }) }));
  assert.deepEqual(d.lines.slice(0, 4), [
    'I am in danger.',
    'Address: 5 Elm Ave, Queens.',
    'I cannot talk safely. Please keep texting me.',
    'I am Deaf or hard of hearing. Please text me.',
  ]);
});

test('own words become the reason when no symbol is chosen', () => {
  const d = composeText911(input({ freeText: 'my dad fell and will not wake up', place: place({ address: '2 Grand Concourse', borough: 'bronx' }) }));
  assert.equal(d.lines[0], 'my dad fell and will not wake up');
  assert.equal(d.lines.filter((l) => l.includes('my dad')).length, 1);
});

test('Spanish draft drops non-GSM accents so parts stay 160 characters', () => {
  const d = composeText911(input({ lang: 'es', concepts: ['medical', 'deaf'], place: place({ address: '45 Main St', borough: 'bronx' }) }));
  assert.equal(d.encoding, 'gsm7');
  assert.equal(d.lines[0], 'Necesito ayuda médica.'); // é is GSM-7 and stays
  assert.equal(d.lines[1], 'Direccion: 45 Main St, El Bronx.');
  assert.equal(d.lines[2], 'Tengo sordera o dificultad auditiva. Por favor, comuniquese por texto.');
});

test('warnings follow NYC guidance', () => {
  assert.deepEqual(codes(composeText911(input())), ['no_reason', 'no_location']);
  assert.deepEqual(codes(composeText911(input({ concepts: ['fire'], place: place({ gps: { lat: 40.7, lng: -73.9, accuracy: 30 } }) }))), ['gps_only']);
  assert.deepEqual(codes(composeText911(input({ concepts: ['fire'], place: place({ address: '1 Main St' }) }))), ['no_borough']);
  assert.deepEqual(codes(composeText911(input({ concepts: ['fire'], place: place({ address: '1 Main St', borough: 'queens', gps: { lat: 42.65, lng: -73.75, accuracy: 10 } }) }))), ['outside_nyc']);
  const d = composeText911(input({ concepts: ['fire'], freeText: 'pls hurry 🔥🔥 u r close', place: place({ address: '1 Main St', borough: 'queens' }) }));
  assert.deepEqual(codes(d), ['emoji_removed', 'abbreviations']);
  assert.deepEqual(d.warnings.find((w) => w.code === 'abbreviations'), { code: 'abbreviations', tokens: ['pls', 'u', 'r'] });
  assert.ok(!d.body.includes('🔥'));
  assert.deepEqual(codes(composeText911(input({ concepts: ['fire'], freeText: '着火了', place: place({ address: '1 Main St', borough: 'queens' }) }))), ['unsupported_script']);
});

test('non-Latin text switches to Unicode parts of 70', () => {
  const d = composeText911(input({ concepts: ['fire'], freeText: 'Пожар на кухне, третий этаж, дверь открыта, пожалуйста быстрее', place: place({ address: '1 Brighton Beach Ave', borough: 'brooklyn' }) }));
  assert.equal(d.encoding, 'ucs2');
  assert.equal(d.limit, 70);
  for (const p of d.parts) assert.ok(p.length <= 70);
});

test('SMS alphabet helpers', () => {
  assert.ok(isGsm7('Calle 116, El Bronx. ¿Dónde?') === false); // ó is not GSM-7
  assert.ok(isGsm7(toGsmFriendly('Calle 116, El Bronx. ¿Dónde?')));
  assert.equal(toGsmFriendly('“quote” – ±5 m'), '"quote" - +/-5 m');
  assert.equal(smsLength('a{b}', 'gsm7'), 6); // braces are extension characters
  assert.equal(smsLength('a{b}', 'ucs2'), 4);
});

test('long words and lines are split without losing text', () => {
  const long = 'x'.repeat(400);
  const parts = packParts([long], 'gsm7');
  assert.ok(parts.every((p) => smsLength(p, 'gsm7') <= 160));
  assert.equal(parts.map((p) => p.replace(/ \(\d\/\d\)$/, '')).join(''), long);
});

test('emoji, abbreviation and script detection', () => {
  assert.deepEqual(stripEmoji('help 🚑 now'), { text: 'help now', removed: true });
  assert.deepEqual(stripEmoji('help now'), { text: 'help now', removed: false });
  assert.deepEqual(findAbbreviations('Please come, b/c he fell. Thx!', 'en'), ['b/c', 'thx']);
  assert.deepEqual(findAbbreviations('ayuda xfa q se cayó', 'es'), ['xfa', 'q']);
  assert.deepEqual(findAbbreviations('Room 4, Building B', 'en'), []);
  assert.ok(hasNonLatinLetters('Привет'));
  assert.ok(!hasNonLatinLetters('Niño, café, 3rd Ave.'));
});
