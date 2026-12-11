/**
 * Text 911: builds an NYC Text-to-911 message step by step and hands it to the phone's own
 * Messages app. Nothing is sent from here; the person reviews and presses Send themselves.
 */
import React, { useId, useMemo, useState } from 'react';
import { MapPin, Home as HomeIcon, Copy, MessageSquare, Check, RotateCcw, X } from 'lucide-react';
import { getConcept, type Lang } from '../../lib/intent';
import { BOROUGHS, EMERGENCY_NUMBER, type Borough, type Place } from '../lib/nyc';
import { NEAR_KM } from '../lib/geosearch';
import { composeText911, smsLength, type Text911Warning } from '../lib/text911';
import { smsHref, currentDeviceIsApple } from '../lib/sms';
import { STRINGS, fmt, type Strings } from '../lib/i18n';
import type { Home, Prefs } from '../lib/storage';
import { ConceptGrid, ScreenHeading, useAnnounce, useLocate } from './shared';

const NEED_IDS = ['medical', 'cant_breathe', 'unconscious', 'bleeding', 'fire', 'crash', 'unsafe', 'police', 'hurt', 'pain', 'someone_else', 'lost', 'help'];
const BODY_IDS = ['head', 'chest', 'stomach', 'back', 'arm', 'leg'];
const COMM_IDS = ['cant_talk_safely', 'deaf', 'nonspeaking', 'asl', 'interpreter', 'autistic', 'dont_touch'];
const BODY_TRIGGERS = ['medical', 'hurt', 'pain', 'bleeding', 'crash'];

export function warningText(w: Text911Warning, t: Strings): string {
  switch (w.code) {
    case 'abbreviations': return fmt(t.w_abbreviations, { list: w.tokens.join(', ') });
    default: return t[`w_${w.code}`];
  }
}

export function TextView({ lang, concepts, onToggle, freeText, onFreeText, place, onPlace, prefs, home, onClear, headingRef }: {
  lang: Lang;
  concepts: string[];
  onToggle: (id: string) => void;
  freeText: string;
  onFreeText: (s: string) => void;
  place: Place;
  onPlace: (p: Place) => void;
  prefs: Prefs;
  home: Home | null;
  onClear: () => void;
  headingRef?: React.Ref<HTMLHeadingElement>;
}) {
  const t = STRINGS[lang];
  const draft = useMemo(() => composeText911({ lang, concepts, freeText, place }), [lang, concepts, freeText, place]);
  const showBody = concepts.some((id) => BODY_TRIGGERS.includes(id)) || concepts.some((id) => getConcept(id)?.group === 'body');
  // Texts already handed to Messages, by content: editing the message makes a text "unsent" again.
  const [opened, setOpened] = useState<string[]>([]);
  const announce = useAnnounce();
  const apple = useMemo(() => currentDeviceIsApple(), []);
  const hasMessage = draft.parts.length > 0;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft.body);
      announce(t.copied);
    } catch {
      announce(t.copyFailed);
    }
  };

  return (
    <section aria-labelledby="text-title" className="flex flex-col gap-6">
      <ScreenHeading ref={headingRef} id="text-title">{t.textTitle}</ScreenHeading>
      <p>{t.textLead}</p>

      <fieldset>
        <legend>{t.step1}</legend>
        <ConceptGrid ids={NEED_IDS} selected={concepts} onToggle={onToggle} lang={lang} />
      </fieldset>

      {showBody && (
        <fieldset>
          <legend>{t.step1b}</legend>
          <ConceptGrid ids={BODY_IDS} selected={concepts} onToggle={onToggle} lang={lang} />
        </fieldset>
      )}

      <PlaceForm lang={lang} place={place} onPlace={onPlace} prefs={prefs} home={home} />

      <fieldset>
        <legend>{t.step3}</legend>
        <ConceptGrid ids={COMM_IDS} selected={concepts} onToggle={onToggle} lang={lang} />
      </fieldset>

      <div className="a911-field">
        <label htmlFor="text-words" className="text-xl">{t.step4}</label>
        <p id="text-words-hint" className="a911-hint">{t.step4Hint}</p>
        <textarea id="text-words" rows={3} maxLength={280} value={freeText} aria-describedby="text-words-hint"
          onChange={(e) => onFreeText(e.target.value)} className="a911-input" />
      </div>

      <section aria-labelledby="preview-title" className="flex flex-col gap-4">
        <h2 id="preview-title" className="text-2xl font-black">{t.preview}</h2>

        {draft.warnings.length > 0 && (
          <div className="a911-warn">
            <h3 className="text-lg font-bold mb-1">{t.warnings}</h3>
            <ul className="pl-5 m-0 flex flex-col gap-1">
              {draft.warnings.map((w) => <li key={w.code}>{warningText(w, t)}</li>)}
            </ul>
          </div>
        )}

        {!hasMessage && <p className="a911-hint">{t.needsNothing}</p>}

        {draft.parts.map((part, i) => {
          const n = draft.parts.length;
          const label = n > 1 ? fmt(t.sendPart, { i: i + 1 }) : t.sendOne;
          const wasOpened = opened.includes(part);
          const next = !wasOpened && draft.parts.findIndex((p) => !opened.includes(p)) === i;
          return (
            <article key={i} aria-labelledby={`part-${i}`} className="a911-card flex flex-col gap-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 id={`part-${i}`} className="text-lg font-bold">{fmt(t.part, { i: i + 1, n })}</h3>
                <span className="a911-hint">{fmt(t.chars, { c: smsLength(part, draft.encoding), max: draft.limit })}</span>
              </div>
              <p className="a911-msg">{part}</p>
              <a href={smsHref(EMERGENCY_NUMBER, part, apple)} aria-describedby="send-help"
                onClick={() => setOpened((o) => (o.includes(part) ? o : [...o, part]))}
                className={`a911-btn a911-btn-center ${next ? 'a911-btn-danger' : 'a911-btn-outline-danger'}`}>
                {wasOpened ? <Check aria-hidden="true" /> : <MessageSquare aria-hidden="true" />}
                {label}
              </a>
            </article>
          );
        })}

        <p id="send-help" className="a911-hint">{t.sendHelp}</p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button type="button" className="a911-btn a911-btn-center" onClick={copy} disabled={!hasMessage}>
            <Copy aria-hidden="true" />{t.copy}
          </button>
          <button type="button" className="a911-btn a911-btn-center" onClick={() => { setOpened([]); onClear(); announce(t.cleared); }}>
            <RotateCcw aria-hidden="true" />{t.clear}
          </button>
        </div>

        <div className="a911-card a911-surface">
          <h3 className="text-lg font-bold mb-1">{t.sentNote}</h3>
          <ul className="pl-5 m-0 flex flex-col gap-1">
            <li>{t.after1}</li>
            <li>{t.after2}</li>
            <li>{t.after3}</li>
          </ul>
        </div>
      </section>
    </section>
  );
}

/** Step 2: where the person is. GPS and the saved home address fill editable fields. */
export function PlaceForm({ lang, place, onPlace, prefs, home }: {
  lang: Lang; place: Place; onPlace: (p: Place) => void; prefs: Prefs; home: Home | null;
}) {
  const t = STRINGS[lang];
  const uid = useId();
  const { status, locate } = useLocate(prefs.onlineLookup);
  const [note, setNote] = useState('');
  const announce = useAnnounce();
  const set = (patch: Partial<Place>) => onPlace({ ...place, ...patch });
  const say = (m: string) => { setNote(m); announce(m); };

  const useGps = async () => {
    say(t.locating);
    const r = await locate();
    if (r === 'busy') return;
    if (r === 'denied' || r === 'error') { say(r === 'denied' ? t.gpsDenied : t.gpsError); return; }
    const next: Place = { ...place, gps: r.fix };
    if (r.match) {
      // A different address means the old apartment and cross streets belong to another place.
      if (r.match.address !== place.address) { next.apt = ''; next.crossStreets = ''; }
      next.address = r.match.address;
      if (r.match.borough) next.borough = r.match.borough;
      onPlace(next);
      say(r.match.distanceKm != null && r.match.distanceKm > NEAR_KM
        ? fmt(t.gpsFar, { m: Math.round(r.match.distanceKm * 1000) })
        : t.gpsNearest);
    } else {
      onPlace(next);
      say(t.gpsNoAddress);
    }
  };

  const useHome = () => {
    if (!home) return;
    // The saved home replaces the location: drop any GPS fix so the text cannot carry two different places.
    onPlace({ ...place, address: home.address, apt: home.apt, crossStreets: home.crossStreets, borough: home.borough, gps: null });
    say(t.gpsFound);
  };

  return (
    <fieldset>
      <legend>{t.step2}</legend>
      <div className="flex flex-col gap-4">
        <p className="a911-hint">{t.step2Hint}</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button type="button" className="a911-btn a911-btn-primary" onClick={useGps} disabled={status === 'locating'} aria-describedby={`${uid}-gpsnote`}>
            <MapPin aria-hidden="true" />{status === 'locating' ? t.locating : t.useGps}
          </button>
          {home && (
            <button type="button" className="a911-btn" onClick={useHome}>
              <HomeIcon aria-hidden="true" />{t.useHome}
            </button>
          )}
        </div>
        <p id={`${uid}-gpsnote`} className="a911-hint">{prefs.onlineLookup ? t.lookupNote : t.lookupOffNote}</p>
        {note && <p className="font-bold">{note}</p>}

        <div className="a911-field">
          <label htmlFor={`${uid}-addr`}>{t.address}</label>
          <input id={`${uid}-addr`} className="a911-input" autoComplete="street-address" value={place.address} maxLength={120}
            onChange={(e) => set({ address: e.target.value })} />
        </div>
        <div className="a911-field">
          <label htmlFor={`${uid}-apt`}>{t.apt}</label>
          <input id={`${uid}-apt`} className="a911-input" autoComplete="address-line2" value={place.apt} maxLength={20}
            onChange={(e) => set({ apt: e.target.value })} />
        </div>

        <BoroughPicker lang={lang} value={place.borough} onChange={(borough) => set({ borough })} name={`${uid}-boro`} />

        <div className="a911-field">
          <label htmlFor={`${uid}-cross`}>{t.cross}</label>
          <input id={`${uid}-cross`} className="a911-input" value={place.crossStreets} maxLength={120} placeholder={t.crossPh}
            onChange={(e) => set({ crossStreets: e.target.value })} />
        </div>
        <div className="a911-field">
          <label htmlFor={`${uid}-near`}>{t.landmark}</label>
          <input id={`${uid}-near`} className="a911-input" value={place.landmark} maxLength={120} placeholder={t.landmarkPh}
            onChange={(e) => set({ landmark: e.target.value })} />
        </div>

        {place.gps && (
          <div className="flex flex-wrap items-center gap-3">
            <p>{t.gpsAttached} <span className="font-mono">{place.gps.lat.toFixed(5)}, {place.gps.lng.toFixed(5)}</span></p>
            <button type="button" className="a911-btn a911-btn-auto" onClick={() => set({ gps: null })}>
              <X aria-hidden="true" />{t.removeGps}
            </button>
          </div>
        )}
      </div>
    </fieldset>
  );
}

/** Five boroughs as large native radio buttons (arrow keys move between them). */
export function BoroughPicker({ lang, value, onChange, name }: {
  lang: Lang; value: Borough | null; onChange: (b: Borough) => void; name: string;
}) {
  const t = STRINGS[lang];
  return (
    <fieldset>
      <legend style={{ fontSize: '1.125rem' }}>{t.borough}</legend>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {BOROUGHS.map((b) => (
          <label key={b.id} className="a911-btn a911-toggle"
            style={value === b.id ? { background: 'var(--a-pressed-bg)', color: 'var(--a-pressed-ink)', borderColor: 'var(--a-pressed-bg)' } : undefined}>
            <input type="radio" name={name} value={b.id} checked={value === b.id} onChange={() => onChange(b.id)}
              className="w-6 h-6 flex-none" style={{ accentColor: 'var(--a-accent)' }} />
            <span>{b.label[lang]}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
