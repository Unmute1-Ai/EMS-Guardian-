/**
 * Interpreter request cards. NYC 911 connects interpreters for callers (NYPD Language Access Plan:
 * Language Line and Spanish-speaking call-takers). The card gives the person the one English
 * sentence to say or show. Only each language's own name is written in that language; the
 * request itself is English, which every call-taker reads.
 *
 * The list starts with the ten languages NYC Local Law 30 designates for City services
 * (Chinese split into Mandarin and Cantonese, which need different interpreters), then ASL and
 * Yiddish, both widely used in NYC.
 */

export interface InterpreterLanguage {
  id: string;
  /** English name, as the call-taker needs to hear it. */
  english: string;
  /** The language's own name. */
  native: string;
  /** BCP 47 tag so screen readers pronounce the native name correctly. */
  tag: string;
  rtl?: boolean;
  signed?: boolean;
}

export const INTERPRETER_LANGUAGES: readonly InterpreterLanguage[] = [
  { id: 'spanish', english: 'Spanish', native: 'Español', tag: 'es' },
  { id: 'mandarin', english: 'Mandarin Chinese', native: '普通话', tag: 'zh-Hans' },
  { id: 'cantonese', english: 'Cantonese', native: '廣東話', tag: 'zh-Hant-HK' },
  { id: 'russian', english: 'Russian', native: 'Русский', tag: 'ru' },
  { id: 'bengali', english: 'Bengali', native: 'বাংলা', tag: 'bn' },
  { id: 'haitian_creole', english: 'Haitian Creole', native: 'Kreyòl ayisyen', tag: 'ht' },
  { id: 'korean', english: 'Korean', native: '한국어', tag: 'ko' },
  { id: 'arabic', english: 'Arabic', native: 'العربية', tag: 'ar', rtl: true },
  { id: 'urdu', english: 'Urdu', native: 'اردو', tag: 'ur', rtl: true },
  { id: 'french', english: 'French', native: 'Français', tag: 'fr' },
  { id: 'polish', english: 'Polish', native: 'Polski', tag: 'pl' },
  { id: 'yiddish', english: 'Yiddish', native: 'ייִדיש', tag: 'yi', rtl: true },
  { id: 'asl', english: 'American Sign Language', native: 'ASL', tag: 'en', signed: true },
];

/** The English request to say, show, or have the phone read aloud. */
export function interpreterRequest(l: InterpreterLanguage): string {
  if (l.signed) return 'I am Deaf. I use American Sign Language. I need an ASL interpreter.';
  return `I speak ${l.english}. I need a ${l.english} interpreter.`;
}
