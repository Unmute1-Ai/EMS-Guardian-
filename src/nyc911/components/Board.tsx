/**
 * "Show my message": the Argus SOS communication board, rebuilt for 911 Access.
 * The person taps what is true; the phone shows it full screen, reads it aloud, and lets a
 * responder tap short replies back. Runs fully on the device: no network, no AI.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Eye, Volume2, X, Trash2 } from 'lucide-react';
import {
  CONCEPTS, RESPONDER_REPLIES, createIntent, summarize, toSpeech, hapticPattern, isEmpty, FLASH_INTERVAL_MS,
  type Lang, type Urgency,
} from '../../lib/intent';
import { formatAddress, type Place } from '../lib/nyc';
import { STRINGS } from '../lib/i18n';
import type { Contrast } from '../lib/storage';
import { ConceptGrid, ScreenHeading, speak, speechTag, stopSpeaking, useReducedMotion, vibrate } from './shared';

export interface BoardMessage { urgency: Urgency; headline: string; lines: string[] }

/** In-person message: what is happening, body, answers, how to talk with me, own words, then where. */
export function boardMessage(lang: Lang, concepts: string[], freeText: string, place: Place): BoardMessage {
  const s = summarize(createIntent({ concepts, freeText, modality: freeText ? 'text' : 'symbol' }), lang);
  const t = STRINGS[lang];
  const lines = [...s.lines];
  const addr = formatAddress(place, lang);
  if (addr) lines.push(`${t.location}: ${addr}`);
  if (place.crossStreets) lines.push(`${t.cross}: ${place.crossStreets}`);
  return { urgency: s.urgency, headline: s.headline, lines };
}

const ids = (group: string) => CONCEPTS.filter((k) => k.group === group && k.id !== 'help' && !k.situational).map((k) => k.id);

export function Board({ lang, concepts, onToggle, onSetConcepts, freeText, onFreeText, place, alerts, contrast, headingRef }: {
  lang: Lang;
  concepts: string[];
  onToggle: (id: string) => void;
  onSetConcepts: (ids: string[]) => void;
  freeText: string;
  onFreeText: (s: string) => void;
  place: Place;
  /** Vibration and flash allowed (alerts on and silent mode off). */
  alerts: boolean;
  contrast: Contrast;
  headingRef?: React.Ref<HTMLHeadingElement>;
}) {
  const t = STRINGS[lang];
  const [showing, setShowing] = useState(false);
  const [speechMsg, setSpeechMsg] = useState('');
  const msg = useMemo(() => boardMessage(lang, concepts, freeText, place), [lang, concepts, freeText, place]);
  const empty = isEmpty(createIntent({ concepts, freeText }));

  const open = (next?: string[]) => {
    if (next) onSetConcepts(next);
    setShowing(true);
  };
  const doSpeak = () => setSpeechMsg(speak(toSpeech(msg), speechTag(lang)) ? '' : t.noSpeech);

  return (
    <section aria-labelledby="board-title" className="flex flex-col gap-5">
      <ScreenHeading ref={headingRef} id="board-title">{t.boardTitle}</ScreenHeading>
      <p>{t.boardLead}</p>

      <div className="flex flex-col gap-2">
        <button type="button" onClick={() => open([...new Set(['help', ...concepts])])} aria-describedby="board-onetap-hint"
          className="a911-btn a911-btn-danger a911-btn-big a911-btn-center">
          <span aria-hidden="true">🆘</span> {t.oneTap}
        </button>
        <p id="board-onetap-hint" className="a911-hint">{t.oneTapHint}</p>
      </div>

      {(['need', 'body', 'about', 'answer'] as const).map((g) => (
        <fieldset key={g}>
          <legend>{t[g]}</legend>
          <ConceptGrid ids={ids(g)} selected={concepts} onToggle={onToggle} lang={lang} />
        </fieldset>
      ))}

      <div className="a911-field">
        <label htmlFor="board-text">{t.typeMsg}</label>
        <textarea id="board-text" rows={3} maxLength={280} value={freeText} onChange={(e) => onFreeText(e.target.value)}
          className="a911-input" />
      </div>

      <div className="a911-card a911-surface">
        <h2 className="text-xl font-bold mb-2">{t.words}</h2>
        {empty && !msg.lines.length ? <p className="a911-hint">{t.empty}</p> : (
          <>
            <p className={`inline-block px-3 py-1 rounded-lg font-black mb-2 a911-urgency-${msg.urgency}`}>{msg.headline}</p>
            <ul className="flex flex-col gap-1 pl-5 m-0">{msg.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
          </>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <button type="button" className="a911-btn a911-btn-primary a911-btn-center" disabled={empty} onClick={() => open()}>
          <Eye aria-hidden="true" />{t.show}
        </button>
        <button type="button" className="a911-btn a911-btn-center" disabled={empty} onClick={doSpeak} aria-describedby="board-speak-hint">
          <Volume2 aria-hidden="true" />{t.speak}
        </button>
        <button type="button" className="a911-btn a911-btn-center" onClick={() => { onSetConcepts(concepts.filter((id) => CONCEPTS.find((k) => k.id === id)?.group === 'about')); onFreeText(''); }}>
          <Trash2 aria-hidden="true" />{t.clear}
        </button>
      </div>
      <p id="board-speak-hint" className="a911-hint">{t.speakHint}</p>
      {speechMsg && <p role="alert" className="a911-warn">{speechMsg}</p>}

      {showing && (
        <ShowScreen lang={lang} msg={msg} alerts={alerts} contrast={contrast} onClose={() => setShowing(false)} />
      )}
    </section>
  );
}

/** Full-screen message for a responder or bystander. Modal dialog with focus trap and Escape to close. */
export function ShowScreen({ lang, msg, alerts, contrast, onClose }: {
  lang: Lang; msg: BoardMessage; alerts: boolean; contrast: Contrast; onClose: () => void;
}) {
  const t = STRINGS[lang];
  const reducedMotion = useReducedMotion();
  const [flash, setFlash] = useState(false);
  const [reply, setReply] = useState<string | null>(null);
  const [speechMsg, setSpeechMsg] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLElement | null>(typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null);

  const close = useCallback(() => {
    stopSpeaking();
    onClose();
  }, [onClose]);

  // Background is inert while the dialog is open; focus returns to the opener afterwards.
  useEffect(() => {
    const root = document.getElementById('root');
    root?.setAttribute('inert', '');
    headRef.current?.focus();
    const opened = opener.current;
    return () => {
      // Runs after the dialog has left the DOM: un-inert the page, then return focus directly
      // (no requestAnimationFrame, which background tabs pause).
      root?.removeAttribute('inert');
      if (opened && document.contains(opened)) opened.focus();
    };
  }, []);

  useEffect(() => {
    if (alerts) vibrate(hapticPattern(msg.urgency));
    // Run once per opening; later edits do not re-buzz.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Slow visual alert for urgent messages: 1 flash per second for 6 seconds, never with reduced motion.
  useEffect(() => {
    if (!alerts || reducedMotion || msg.urgency === 'normal') return;
    let n = 0;
    const id = window.setInterval(() => {
      n += 1;
      setFlash((f) => !f);
      if (n >= 12) { window.clearInterval(id); setFlash(false); }
    }, FLASH_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [alerts, reducedMotion, msg.urgency]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key !== 'Tab' || !dialogRef.current) return;
    const items = [...dialogRef.current.querySelectorAll<HTMLElement>('button, [href], textarea, input, [tabindex]:not([tabindex="-1"])')]
      .filter((el) => !el.hasAttribute('disabled'));
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === headRef.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  const replyText = reply ? RESPONDER_REPLIES.find((r) => r.id === reply)?.text[lang] : null;
  const doSpeak = () => setSpeechMsg(speak(toSpeech(msg), speechTag(lang)) ? '' : t.noSpeech);

  return createPortal(
    <div className="a911" data-contrast={contrast === 'high' ? 'high' : undefined} lang={lang}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="show-headline" onKeyDown={onKeyDown}
        className="a911-show" data-flash={flash ? 'on' : undefined}
        data-ring={msg.urgency !== 'normal' && (!alerts || reducedMotion) ? 'on' : undefined}>
        <div className="max-w-4xl mx-auto flex flex-col gap-6 p-5 min-h-full">
          <div className="flex justify-end">
            <button type="button" onClick={close} className="a911-btn a911-btn-auto">
              <X aria-hidden="true" />{t.close}
            </button>
          </div>
          <h2 id="show-headline" ref={headRef} tabIndex={-1}
            className={`self-start px-4 py-2 rounded-xl text-4xl sm:text-6xl font-black a911-urgency-${msg.urgency}`}>
            {msg.headline}
          </h2>
          <ul className="flex flex-col gap-3 text-3xl sm:text-4xl font-bold leading-tight list-none p-0 m-0">
            {msg.lines.map((l, i) => <li key={i}>{l}</li>)}
          </ul>

          {replyText && (
            <div role="alert" className="a911-card" style={{ borderWidth: 4, borderColor: 'var(--a-accent)' }}>
              <p className="text-lg font-bold">{t.replyFrom}</p>
              <p className="text-4xl font-black">{replyText}</p>
            </div>
          )}

          <button type="button" onClick={doSpeak} className="a911-btn a911-btn-primary a911-btn-auto self-start text-xl">
            <Volume2 aria-hidden="true" />{t.speak}
          </button>
          {speechMsg && <p role="alert" className="a911-warn">{speechMsg}</p>}

          <fieldset className="mt-auto">
            <legend>{t.replies}</legend>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {RESPONDER_REPLIES.map((r) => (
                <button key={r.id} type="button" aria-pressed={reply === r.id} className="a911-btn a911-toggle text-xl"
                  onClick={() => { setReply(r.id); if (alerts) vibrate(hapticPattern('reply')); }}>
                  {r.text[lang]}
                </button>
              ))}
            </div>
          </fieldset>
        </div>
      </div>
    </div>,
    document.body,
  );
}
