/**
 * Text-to-911 message composer for New York City.
 *
 * Follows NYC's published Text-to-911 guidance (see nyc.ts): the reason first, then the full
 * address, cross streets and borough; complete words; no emojis; say if you are Deaf.
 *
 * Messages are packed most-important-first into SMS-sized parts, so that if only the first text
 * arrives, 911 still has what is happening and where. Part size follows SMS encoding: 160
 * characters when the text fits the GSM-7 alphabet, 70 when it needs Unicode. Spanish accents
 * outside GSM-7 (á, í, ó, ú) are written without the accent, as is common in Spanish texting,
 * so a Spanish message keeps 160-character parts.
 *
 * Pure and deterministic: no DOM, no network, no AI. The person always sees and can edit what is
 * sent; this module only drafts it.
 */
import { getConcept, type Lang } from '../../lib/intent';
import { cleanField, formatAddress, hasLocation, inNycBounds, type Place } from './nyc';

export type Encoding = 'gsm7' | 'ucs2';

export type Text911Warning =
  | { code: 'no_reason' }
  | { code: 'no_location' }
  | { code: 'gps_only' }
  | { code: 'no_borough' }
  | { code: 'outside_nyc' }
  | { code: 'unsupported_script' }
  | { code: 'emoji_removed' }
  | { code: 'abbreviations'; tokens: string[] };

export interface Text911Input {
  lang: Lang;
  concepts: string[];
  freeText: string;
  place: Place;
}

export interface Text911Draft {
  lines: string[];
  body: string;
  parts: string[];
  encoding: Encoding;
  limit: number;
  warnings: Text911Warning[];
}

// ---------------------------------------------------------------------------------------------
// SMS alphabet
// ---------------------------------------------------------------------------------------------

/** GSM 03.38 basic table (printable characters plus line feed). */
const GSM_BASIC = new Set(
  '@£$¥èéùìòÇ\nØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà',
);
/** GSM 03.38 extension table: each costs two septets. */
const GSM_EXT = new Set('^{}\\[~]|€');

export const SMS_LIMIT: Record<Encoding, number> = { gsm7: 160, ucs2: 70 };

const TRANSLIT: Record<string, string> = {
  á: 'a', Á: 'A', í: 'i', Í: 'I', ó: 'o', Ó: 'O', ú: 'u', Ú: 'U',
  â: 'a', ê: 'e', î: 'i', ô: 'o', û: 'u', ã: 'a', õ: 'o', ç: 'c', ï: 'i', ë: 'e', ÿ: 'y',
  '“': '"', '”': '"', '„': '"', '‘': "'", '’': "'", '‚': "'", '–': '-', '—': '-', '…': '...',
  '±': '+/-', ' ': ' ', ' ': ' ', ' ': ' ',
};

/** Replaces common characters that would force Unicode SMS with GSM-7 equivalents. */
export function toGsmFriendly(s: string): string {
  let out = '';
  for (const ch of s) out += TRANSLIT[ch] ?? ch;
  return out;
}

export function isGsm7(s: string): boolean {
  for (const ch of s) if (!GSM_BASIC.has(ch) && !GSM_EXT.has(ch)) return false;
  return true;
}

/** Length as the network counts it: septets for GSM-7, UTF-16 code units for Unicode. */
export function smsLength(s: string, enc: Encoding): number {
  if (enc === 'ucs2') return s.length;
  let n = 0;
  for (const ch of s) n += GSM_EXT.has(ch) ? 2 : 1;
  return n;
}

// ---------------------------------------------------------------------------------------------
// Text hygiene (NYC: complete words, no emojis, English or Spanish)
// ---------------------------------------------------------------------------------------------

const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}\u{20E3}]/gu;

export function stripEmoji(s: string): { text: string; removed: boolean } {
  const text = s.replace(EMOJI_RE, ' ').replace(/\s+/g, ' ').trim();
  return { text, removed: text !== s.replace(/\s+/g, ' ').trim() };
}

const ABBREVIATIONS: Record<Lang, ReadonlySet<string>> = {
  en: new Set(['u', 'ur', 'r', 'pls', 'plz', 'thx', 'ty', 'idk', 'bc', 'b/c', 'w/', 'w/o', 'asap', 'rn', 'omw', 'ppl',
    'cuz', 'bf', 'gf', 'k', 'wya', 'lol', 'omg', 'smh', 'tbh', 'nvm', 'b4', '2day', '2nite', 'gr8', 'l8r', 'msg', 'txt', 'hbu', 'yr', 'yrs']),
  es: new Set(['q', 'xq', 'pq', 'porq', 'tb', 'tmb', 'xfa', 'porfa', 'k', 'ntp', 'tqm', 'x', 'xa', 'msj', 'bn', 'dnd', 'nd', 'tmbn']),
};

/** Text-message shorthand NYC asks texters to avoid. Returns the tokens found, lower-case, once each. */
export function findAbbreviations(s: string, lang: Lang): string[] {
  const found: string[] = [];
  for (const raw of s.split(/\s+/)) {
    const tok = raw.toLowerCase().replace(/^[^\p{L}\p{N}/]+|[^\p{L}\p{N}/]+$/gu, '');
    if (tok && (ABBREVIATIONS[lang].has(tok) || ABBREVIATIONS.en.has(tok)) && !found.includes(tok)) found.push(tok);
  }
  return found;
}

/** True when the text contains letters outside the Latin script (NYC Text-to-911 is English and Spanish). */
export function hasNonLatinLetters(s: string): boolean {
  return /(?=\p{L})\P{Script=Latin}/u.test(s);
}

// ---------------------------------------------------------------------------------------------
// Phrasing
// ---------------------------------------------------------------------------------------------

type L = Record<Lang, string>;

/** When the person is texting for someone else, first-person needs are rephrased. */
const OTHER_PERSON: Record<string, L> = {
  help: { en: 'Someone needs help.', es: 'Una persona necesita ayuda.' },
  medical: { en: 'Someone needs medical help.', es: 'Una persona necesita ayuda médica.' },
  cant_breathe: { en: "Someone can't breathe.", es: 'Una persona no puede respirar.' },
  unsafe: { en: 'Someone is in danger.', es: 'Una persona está en peligro.' },
  police: { en: 'We need the police.', es: 'Necesitamos a la policía.' },
  hurt: { en: 'Someone is hurt.', es: 'Una persona está herida.' },
  pain: { en: 'Someone is in pain.', es: 'Una persona tiene dolor.' },
  lost: { en: 'Someone is lost.', es: 'Una persona está perdida.' },
};

/** Phrasing for the operator, where the in-person board phrasing ("Please write or sign") does not fit a text. */
const FOR_OPERATOR: Record<string, L> = {
  deaf: { en: 'I am Deaf or hard of hearing. Please text me.', es: 'Tengo sordera o dificultad auditiva. Por favor, comuníquese por texto.' },
  nonspeaking: { en: 'I cannot speak. Please text me.', es: 'No puedo hablar. Por favor, comuníquese por texto.' },
  asl: { en: 'I use ASL (American Sign Language).', es: 'Uso ASL (lengua de señas americana).' },
  autistic: { en: 'I am autistic. Responders: please speak slowly and use simple words.', es: 'Soy autista. Socorristas: por favor, hablen despacio y usen palabras sencillas.' },
  dont_touch: { en: 'Responders: please ask before touching me.', es: 'Socorristas: por favor, pidan permiso antes de tocarme.' },
};

/**
 * Step 3 asks how 911 should talk with the person texting. When that person is reporting for
 * someone else, say so in each line, so the operator does not think the patient has the need.
 */
const TEXTER_WHEN_OTHER: Record<string, L> = {
  deaf: { en: 'I (the person texting) am Deaf or hard of hearing. Please text me.', es: 'Yo (quien escribe) tengo sordera o dificultad auditiva. Por favor, comuníquese por texto.' },
  nonspeaking: { en: 'I (the person texting) cannot speak. Please text me.', es: 'Yo (quien escribe) no puedo hablar. Por favor, comuníquese por texto.' },
  asl: { en: 'I (the person texting) use ASL (American Sign Language).', es: 'Yo (quien escribe) uso ASL (lengua de señas americana).' },
  interpreter: { en: 'I (the person texting) need an interpreter.', es: 'Yo (quien escribe) necesito un intérprete.' },
  autistic: { en: 'I (the person texting) am autistic. Responders: please speak slowly and use simple words.', es: 'Yo (quien escribe) soy autista. Socorristas: por favor, hablen despacio y usen palabras sencillas.' },
  dont_touch: { en: 'Responders: please ask before touching me (the person texting).', es: 'Socorristas: por favor, pidan permiso antes de tocarme (a quien escribe).' },
};

/** A communication need of the person texting, made explicit when they text for someone else. */
function commPhrase(id: string, lang: Lang, forOther: boolean): string {
  if (forOther && TEXTER_WHEN_OTHER[id]) return TEXTER_WHEN_OTHER[id][lang];
  return phraseFor(id, lang, false);
}

const LABEL = {
  address: { en: 'Address', es: 'Dirección' },
  cross: { en: 'Cross streets', es: 'Calles cercanas' },
  near: { en: 'Near', es: 'Cerca de' },
  pain: { en: 'Pain or injury', es: 'Dolor o lesión' },
} satisfies Record<string, L>;

/** Communication needs the operator must know first (NYC: "Let the operator know if you are Deaf"). */
const FIRST_COMM = ['cant_talk_safely', 'deaf', 'nonspeaking'];
const LATER_COMM = ['asl', 'interpreter', 'autistic', 'dont_touch'];

const RANK = { critical: 0, high: 1, normal: 2 } as const;

function phraseFor(id: string, lang: Lang, forOther: boolean): string {
  if (forOther && OTHER_PERSON[id]) return OTHER_PERSON[id][lang];
  return FOR_OPERATOR[id]?.[lang] ?? getConcept(id)!.phrase[lang];
}

export function formatGps(p: Place): string {
  if (!p.gps) return '';
  const acc = p.gps.accuracy != null ? ` (+/- ${Math.round(p.gps.accuracy)} m)` : '';
  return `GPS: ${p.gps.lat.toFixed(5)}, ${p.gps.lng.toFixed(5)}${acc}`;
}

// ---------------------------------------------------------------------------------------------
// Composer
// ---------------------------------------------------------------------------------------------

export function composeText911({ lang, concepts, freeText, place }: Text911Input): Text911Draft {
  const known = [...new Set(concepts)].filter((id) => getConcept(id));
  const has = (id: string) => known.includes(id);
  const forOther = has('someone_else');
  const warnings: Text911Warning[] = [];

  // Person-entered text: strip emojis (NYC asks for none) and collapse whitespace.
  let emojiRemoved = false;
  const clean = (s: string, max?: number) => {
    const r = stripEmoji(cleanField(s, max));
    emojiRemoved ||= r.removed;
    return r.text;
  };
  const words = clean(freeText, 280);
  const pl: Place = {
    ...place,
    address: clean(place.address), apt: clean(place.apt, 20), crossStreets: clean(place.crossStreets), landmark: clean(place.landmark),
  };

  // 1. What is happening: most urgent first, keeping the person's order within a level.
  let needs = known
    .map((id, i) => ({ k: getConcept(id)!, i }))
    .filter(({ k }) => k.group === 'need')
    .sort((a, b) => RANK[a.k.urgency] - RANK[b.k.urgency] || a.i - b.i)
    .map(({ k }) => k.id);
  const specific = needs.filter((id) => id !== 'help' && id !== 'someone_else');
  if (specific.length) needs = specific;
  else if (forOther) needs = ['someone_else'];
  let reason = needs.map((id) => (id === 'someone_else' ? getConcept(id)!.phrase[lang] : phraseFor(id, lang, forOther))).join(' ');
  let wordsUsed = false;
  if (!reason && words) { reason = words; wordsUsed = true; }

  const lines: string[] = [];
  const push = (s: string) => { if (s) lines.push(s); };

  push(reason);
  // 2. Where: full address and borough. The first location line is kept in text 1 (see below).
  let locationAt = -1;
  const pushPlace = (s: string) => { if (s && locationAt < 0) locationAt = lines.length; push(s); };
  const addr = formatAddress(pl, lang);
  if (pl.address) pushPlace(`${LABEL.address[lang]}: ${addr}.`);
  else if (addr) pushPlace(`${addr}.`); // apt and/or borough only
  // 3. How to communicate, before anything else is asked.
  for (const id of FIRST_COMM) if (has(id)) push(commPhrase(id, lang, forOther));
  // 4-6. Cross streets, landmark, GPS.
  if (pl.crossStreets) pushPlace(`${LABEL.cross[lang]}: ${pl.crossStreets}.`);
  if (pl.landmark) pushPlace(`${LABEL.near[lang]}: ${pl.landmark}.`);
  pushPlace(formatGps(pl));
  // 7. Where it hurts (perspective-neutral, so it works for "someone else").
  const body = known.filter((id) => getConcept(id)!.group === 'body').map((id) => getConcept(id)!.label[lang].toLowerCase());
  if (body.length) push(`${LABEL.pain[lang]}: ${body.join(', ')}.`);
  // 8. The person's own words.
  if (words && !wordsUsed) push(words);
  // 9. Other needs for responders.
  for (const id of LATER_COMM) if (has(id)) push(commPhrase(id, lang, forOther));

  // Warnings, most important first.
  if (!reason) warnings.push({ code: 'no_reason' });
  const located = hasLocation(pl);
  if (!located) warnings.push({ code: 'no_location' });
  else if (!pl.address && !pl.crossStreets && !pl.landmark) warnings.push({ code: 'gps_only' });
  if (located && !pl.borough && (pl.address || pl.crossStreets)) warnings.push({ code: 'no_borough' });
  if (pl.gps && !inNycBounds(pl.gps)) warnings.push({ code: 'outside_nyc' });
  if ([words, pl.address, pl.crossStreets, pl.landmark].some(hasNonLatinLetters)) warnings.push({ code: 'unsupported_script' });
  if (emojiRemoved) warnings.push({ code: 'emoji_removed' });
  const abbr = findAbbreviations(words, lang);
  if (abbr.length) warnings.push({ code: 'abbreviations', tokens: abbr });

  const friendly = lines.map(toGsmFriendly);
  const encoding: Encoding = friendly.every(isGsm7) ? 'gsm7' : 'ucs2';
  let outLines = encoding === 'gsm7' ? friendly : lines;
  const limit = SMS_LIMIT[encoding];
  let parts = packParts(outLines, encoding);
  // Text 1 must say what and where, even when a long reason would push the location into text 2
  // (people are told to send text 1 first, and later texts may be delayed or never sent).
  if (locationAt === 1 && parts.length > 1 && !parts[0].includes(outLines[1])) {
    outLines = keepLocationInFirstText(outLines, encoding);
    parts = packParts(outLines, encoding);
  }
  return { lines: outLines, body: outLines.join('\n'), parts, encoding, limit, warnings };
}

/**
 * [reason, location, ...rest] where reason + location do not fit in one text: start the reason in
 * text 1, put the location right after it, and continue the reason in text 2 ("..." marks the cut;
 * GSM-7 has no ellipsis character). If no words fit, the location simply goes first.
 */
function keepLocationInFirstText(lines: string[], enc: Encoding): string[] {
  const [reason, location, ...rest] = lines;
  const len = (s: string) => smsLength(s, enc);
  const budget = SMS_LIMIT[enc] - MARKER_RESERVE - len(location) - 1 - len(' ...');
  let head = '';
  for (const word of reason.split(' ')) {
    const next = head ? `${head} ${word}` : word;
    if (len(next) > budget) break;
    head = next;
  }
  if (!head || head === reason) return [location, reason, ...rest];
  return [`${head} ...`, location, `... ${reason.slice(head.length).trim()}`, ...rest];
}

/** Marker appended when a message needs more than one text, e.g. " (1/2)". */
const marker = (i: number, n: number) => ` (${i}/${n})`;
const MARKER_RESERVE = 6; // " (9/9)"

/**
 * Packs lines in order into texts no longer than the SMS limit. A line never moves ahead of an
 * earlier one; a line too long for one text is split between words.
 */
export function packParts(lines: string[], enc: Encoding): string[] {
  const full = SMS_LIMIT[enc];
  const once = pack(lines, enc, full);
  if (once.length <= 1) return once;
  const parts = pack(lines, enc, full - MARKER_RESERVE);
  return parts.map((p, i) => p + marker(i + 1, parts.length));
}

function pack(lines: string[], enc: Encoding, limit: number): string[] {
  const len = (s: string) => smsLength(s, enc);
  const parts: string[] = [];
  let cur = '';
  const flush = () => { if (cur) parts.push(cur); cur = ''; };
  for (const line of lines.flatMap((l) => splitLong(l, enc, limit))) {
    if (!cur) cur = line;
    else if (len(cur) + 1 + len(line) <= limit) cur += '\n' + line;
    else { flush(); cur = line; }
  }
  flush();
  return parts;
}

function splitLong(line: string, enc: Encoding, limit: number): string[] {
  const len = (s: string) => smsLength(s, enc);
  if (len(line) <= limit) return [line];
  const out: string[] = [];
  let cur = '';
  for (const word of line.split(' ')) {
    const pieces: string[] = [];
    let w = word;
    while (len(w) > limit) {
      let cut = limit;
      while (len(w.slice(0, cut)) > limit) cut -= 1;
      // Never cut between the two halves of a surrogate pair.
      if (/[\ud800-\udbff]/.test(w.charAt(cut - 1))) cut -= 1;
      pieces.push(w.slice(0, cut));
      w = w.slice(cut);
    }
    pieces.push(w);
    for (const piece of pieces) {
      if (!cur) cur = piece;
      else if (len(cur) + 1 + len(piece) <= limit) cur += ' ' + piece;
      else { out.push(cur); cur = piece; }
    }
  }
  if (cur) out.push(cur);
  return out;
}
