/**
 * SOS mode for the U1 Field responder app: the same accessible "Show my message" board as
 * 911 Access, for a responder to hand the device to a patient who signs, cannot speak, or
 * speaks Spanish. The patient taps; the responder answers with the reply buttons on the
 * full-screen view. Fully on-device; nothing is stored or sent.
 */
import React, { useState } from 'react';
import { toggleConcept, type Lang } from '../lib/intent';
import { EMPTY_PLACE } from './lib/nyc';
import { STRINGS } from './lib/i18n';
import { AnnouncerProvider } from './components/shared';
import { Board } from './components/Board';
import './theme.css';

export function SosMode() {
  const [lang, setLang] = useState<Lang>('en');
  const [concepts, setConcepts] = useState<string[]>([]);
  const [freeText, setFreeText] = useState('');
  const t = STRINGS[lang];
  return (
    <AnnouncerProvider>
      <div className="a911 h-full overflow-y-auto rounded-xl" lang={lang}>
        <div className="max-w-3xl mx-auto p-4 flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3 justify-between">
            <a href="/911/" className="font-bold">{t.appName} →</a>
            <div role="group" aria-label="Language / Idioma" className="flex gap-1">
              {(['en', 'es'] as Lang[]).map((l) => (
                <button key={l} type="button" lang={l} aria-pressed={lang === l} onClick={() => setLang(l)}
                  className="a911-btn a911-toggle a911-btn-auto a911-btn-center" style={{ minHeight: '3rem' }}>
                  {l === 'en' ? 'English' : 'Español'}
                </button>
              ))}
            </div>
          </div>
          <Board lang={lang} concepts={concepts} onToggle={(id) => setConcepts((s) => toggleConcept(s, id))} onSetConcepts={setConcepts}
            freeText={freeText} onFreeText={setFreeText} place={EMPTY_PLACE} alerts contrast="system" />
        </div>
      </div>
    </AnnouncerProvider>
  );
}
