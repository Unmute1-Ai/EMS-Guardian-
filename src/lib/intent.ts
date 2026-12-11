/**
 * Communication intent: the shared, modality-independent record behind Emergency Communication (SOS).
 *
 * Every input (tapped symbol, typed text, and later speech or sign) becomes the same Intent.
 * Every output (on-screen card, spoken summary, SMS body, vibration) is rendered from it.
 * Pure and deterministic: no network, no AI, no DOM, so it works offline and is unit-tested.
 */

export type Lang = 'en' | 'es';
export type Urgency = 'critical' | 'high' | 'normal';
export type Modality = 'symbol' | 'text' | 'speech' | 'sign';
export type ConceptGroup = 'need' | 'body' | 'about' | 'answer';

export interface Concept {
  id: string;
  group: ConceptGroup;
  urgency: Urgency;
  /** Symbol shown on the button; decorative, hidden from screen readers. */
  symbol: string;
  label: Record<Lang, string>;
  /** Full sentence used in the summary, speech and SMS. */
  phrase: Record<Lang, string>;
  /**
   * True for "about me" items that describe this moment, not the person (e.g. "I can't talk safely").
   * They are never saved to the on-device profile.
   */
  situational?: boolean;
}

const c = (
  id: string, group: ConceptGroup, urgency: Urgency, symbol: string,
  en: [string, string], es: [string, string], situational?: boolean,
): Concept => ({
  id, group, urgency, symbol, label: { en: en[0], es: es[0] }, phrase: { en: en[1], es: es[1] },
  ...(situational ? { situational: true } : {}),
});

export const CONCEPTS: readonly Concept[] = [
  // What is happening
  c('help', 'need', 'critical', '🆘', ['I need help', 'I need help.'], ['Necesito ayuda', 'Necesito ayuda.']),
  c('medical', 'need', 'critical', '🚑', ['Medical', 'I need medical help.'], ['Médico', 'Necesito ayuda médica.']),
  c('cant_breathe', 'need', 'critical', '🫁', ["Can't breathe", "I can't breathe."], ['No puedo respirar', 'No puedo respirar.']),
  c('fire', 'need', 'critical', '🔥', ['Fire', 'There is a fire.'], ['Incendio', 'Hay un incendio.']),
  c('unsafe', 'need', 'critical', '⚠️', ['In danger', 'I am in danger.'], ['En peligro', 'Estoy en peligro.']),
  c('police', 'need', 'critical', '🚓', ['Police', 'I need the police.'], ['Policía', 'Necesito a la policía.']),
  c('hurt', 'need', 'high', '🩹', ['Hurt', 'I am hurt.'], ['Lesión', 'Tengo una lesión.']),
  c('pain', 'need', 'high', '😣', ['Pain', 'I am in pain.'], ['Dolor', 'Tengo dolor.']),
  c('someone_else', 'need', 'high', '🧍', ['Someone else', 'Someone else needs help.'], ['Otra persona', 'Otra persona necesita ayuda.']),
  c('lost', 'need', 'high', '🧭', ['Lost', "I am lost. I don't know where I am."], ['Perdido', 'No sé dónde estoy.']),
  // Added for NYC 911 Access: the most common reasons to reach 911 that the Argus board lacked.
  c('unconscious', 'need', 'critical', '😶', ['Not responding', 'Someone is unconscious or not responding.'],
    ['No responde', 'Una persona está inconsciente o no responde.']),
  c('bleeding', 'need', 'critical', '🩸', ['Bleeding', 'There is heavy bleeding.'], ['Sangrado', 'Hay sangrado fuerte.']),
  c('crash', 'need', 'critical', '🚗', ['Car crash', 'There was a car crash.'], ['Accidente de auto', 'Hubo un accidente de auto.']),
  // Where it hurts
  c('head', 'body', 'high', '🙂', ['Head', 'My head hurts.'], ['Cabeza', 'Me duele la cabeza.']),
  c('chest', 'body', 'critical', '🫀', ['Chest', 'My chest hurts.'], ['Pecho', 'Me duele el pecho.']),
  c('stomach', 'body', 'high', '🤢', ['Stomach', 'My stomach hurts.'], ['Estómago', 'Me duele el estómago.']),
  c('back', 'body', 'high', '🧍', ['Back', 'My back hurts.'], ['Espalda', 'Me duele la espalda.']),
  c('arm', 'body', 'high', '💪', ['Arm', 'My arm hurts.'], ['Brazo', 'Me duele el brazo.']),
  c('leg', 'body', 'high', '🦵', ['Leg', 'My leg hurts.'], ['Pierna', 'Me duele la pierna.']),
  // About me (can be remembered on this device)
  c('deaf', 'about', 'normal', '🧏', ['Deaf / hard of hearing', 'I am Deaf or hard of hearing. Please write or sign.'],
    ['Sordera', 'Tengo sordera o dificultad auditiva. Por favor, escriba o use señas.']),
  c('nonspeaking', 'about', 'normal', '🤐', ["Can't speak", 'I cannot speak. I use this app to communicate.'],
    ['No puedo hablar', 'No puedo hablar. Uso esta aplicación para comunicarme.']),
  c('asl', 'about', 'normal', '🤟', ['I use ASL', 'I use American Sign Language (ASL).'],
    ['Uso ASL', 'Uso la lengua de señas americana (ASL).']),
  c('interpreter', 'about', 'normal', '🗣️', ['Need interpreter', 'I need an interpreter.'], ['Intérprete', 'Necesito un intérprete.']),
  c('autistic', 'about', 'normal', '🧩', ['Autistic', 'I am autistic. Please speak slowly and use simple words. Loud noise and touch may overwhelm me.'],
    ['Autista', 'Soy autista. Por favor, hable despacio y use palabras sencillas. El ruido fuerte y el contacto físico pueden abrumarme.']),
  c('dont_touch', 'about', 'normal', '✋', ["Don't touch me", "Please don't touch me without asking."],
    ['No me toque', 'Por favor, no me toque sin preguntar.']),
  c('cant_talk_safely', 'about', 'high', '🤫', ["Can't talk safely", 'I cannot talk safely. Please keep texting me.'],
    ['Hablar no es seguro', 'No puedo hablar sin peligro. Por favor, sigan comunicándose por texto.'], true),
  // Quick answers
  c('yes', 'answer', 'normal', '✅', ['Yes', 'Yes.'], ['Sí', 'Sí.']),
  c('no', 'answer', 'normal', '❌', ['No', 'No.'], ['No', 'No.']),
  c('wait', 'answer', 'normal', '⏸️', ['Wait', 'Please wait.'], ['Espere', 'Espere, por favor.']),
  c('stop', 'answer', 'normal', '🛑', ['Stop', 'Stop.'], ['Pare', 'Pare.']),
];

/** Short replies a responder taps so the person can read them (and feel them as vibration). */
export const RESPONDER_REPLIES: readonly { id: string; text: Record<Lang, string> }[] = [
  { id: 'coming', text: { en: 'Help is coming.', es: 'La ayuda está en camino.' } },
  { id: 'stay', text: { en: 'Stay where you are.', es: 'Quédese donde está.' } },
  { id: 'understand', text: { en: 'I understand.', es: 'Entiendo.' } },
  { id: 'show_pain', text: { en: 'Show me where it hurts.', es: 'Muéstreme dónde le duele.' } },
  { id: 'safe_now', text: { en: 'Are you safe now?', es: '¿Está a salvo ahora?' } },
  { id: 'others', text: { en: 'Is anyone else hurt?', es: '¿Hay otra persona herida?' } },
];

const BY_ID = new Map(CONCEPTS.map((k) => [k.id, k]));
export const getConcept = (id: string): Concept | undefined => BY_ID.get(id);

export interface GeoFix { lat: number; lng: number; accuracy: number | null }

export interface Intent {
  concepts: string[];
  freeText: string;
  location: GeoFix | null;
  modality: Modality;
  createdAt: number;
}

export const MAX_FREE_TEXT = 280;

export function cleanText(s: string): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, MAX_FREE_TEXT);
}

export function createIntent(p: Partial<Intent> = {}): Intent {
  const concepts = [...new Set((p.concepts ?? []).filter((id) => BY_ID.has(id)))];
  const loc = p.location;
  const location = loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lng)
    && Math.abs(loc.lat) <= 90 && Math.abs(loc.lng) <= 180 ? loc : null;
  return {
    concepts,
    freeText: cleanText(p.freeText ?? ''),
    location,
    modality: p.modality ?? 'symbol',
    createdAt: p.createdAt ?? Date.now(),
  };
}

/** Toggle a concept on or off, keeping the selection order. */
export function toggleConcept(selected: string[], id: string): string[] {
  if (!BY_ID.has(id)) return selected;
  return selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
}

const RANK: Record<Urgency, number> = { critical: 0, high: 1, normal: 2 };
const GROUP_ORDER: Record<ConceptGroup, number> = { need: 0, body: 1, answer: 2, about: 3 };

export function urgencyOf(intent: Intent): Urgency {
  let best: Urgency = 'normal';
  for (const id of intent.concepts) {
    const u = BY_ID.get(id)!.urgency;
    if (RANK[u] < RANK[best]) best = u;
  }
  return best;
}

export const isEmpty = (i: Intent) => i.concepts.length === 0 && !i.freeText && !i.location;

const HEADLINE: Record<Urgency, Record<Lang, string>> = {
  critical: { en: 'EMERGENCY', es: 'EMERGENCIA' },
  high: { en: 'I NEED HELP', es: 'NECESITO AYUDA' },
  normal: { en: 'PLEASE READ', es: 'POR FAVOR, LEA' },
};

export interface Summary { urgency: Urgency; headline: string; lines: string[] }

export function formatLocation(loc: GeoFix, lang: Lang): string {
  const coords = `${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`;
  const acc = loc.accuracy != null ? ` (±${Math.round(loc.accuracy)} m)` : '';
  return lang === 'es' ? `Mi ubicación: ${coords}${acc}` : `My location: ${coords}${acc}`;
}

/**
 * Concise emergency summary: what is happening first (most urgent first), then where it hurts,
 * then quick answers, then how to communicate with me, then my own words, then location.
 */
export function summarize(intent: Intent, lang: Lang): Summary {
  const urgency = urgencyOf(intent);
  const ordered = intent.concepts
    .map((id, i) => ({ k: BY_ID.get(id)!, i }))
    .sort((a, b) => GROUP_ORDER[a.k.group] - GROUP_ORDER[b.k.group] || RANK[a.k.urgency] - RANK[b.k.urgency] || a.i - b.i)
    .map(({ k }) => k);
  // "I need help" adds nothing once a specific need is chosen.
  const specific = ordered.some((k) => k.group === 'need' && k.id !== 'help');
  const lines = ordered.filter((k) => !(k.id === 'help' && specific)).map((k) => k.phrase[lang]);
  if (intent.freeText) lines.push(`“${intent.freeText}”`);
  if (intent.location) lines.push(formatLocation(intent.location, lang));
  return { urgency, headline: HEADLINE[urgency][lang], lines };
}

export const toSpeech = (s: Summary): string =>
  [s.headline.charAt(0) + s.headline.slice(1).toLowerCase() + '.', ...s.lines].join(' ').replace(/[“”]/g, '');

/** Plain-text body for a text message (e.g. Text-to-911 where available). */
export const toSms = (s: Summary): string => [s.headline, ...s.lines].join('\n');

/** navigator.vibrate patterns (ms on/off). Longer and more pulses for higher urgency. */
export function hapticPattern(u: Urgency | 'reply'): number[] {
  switch (u) {
    case 'critical': return [500, 200, 500, 200, 500];
    case 'high': return [300, 150, 300];
    case 'reply': return [120, 80, 120];
    default: return [150];
  }
}

/** Flash cycle for the visual alert, held at or below 2 flashes/second (WCAG 2.3.1 allows up to 3). */
export const FLASH_INTERVAL_MS = 500;
