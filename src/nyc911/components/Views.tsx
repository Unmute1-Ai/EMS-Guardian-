/**
 * The simpler 911 Access screens: home, where am I, interpreter, other ways to reach 911,
 * my info and settings.
 */
import React, { useEffect, useId, useRef, useState } from 'react';
import {
  Phone, MessageSquare, Eye, MapPin, Languages, Accessibility, Info, Settings as SettingsIcon, Volume2, ExternalLink, Trash2, Save,
} from 'lucide-react';
import { CONCEPTS, type Lang } from '../../lib/intent';
import { isRememberable } from '../../lib/sosProfile';
import {
  CRISIS_NUMBER, EMERGENCY_NUMBER, NON_EMERGENCY_NUMBER, OFFICIAL_LINKS, boroughLabel, cleanField, formatAddress, type Borough, type Place,
} from '../lib/nyc';
import { NEAR_KM } from '../lib/geosearch';
import { INTERPRETER_LANGUAGES, interpreterRequest } from '../lib/interpreters';
import { smsHref, telHref, currentDeviceIsApple } from '../lib/sms';
import { STRINGS, fmt } from '../lib/i18n';
import type { Home, Prefs, TextSize } from '../lib/storage';
import { ConceptGrid, ScreenHeading, Toggle, speak, speechTag, useAnnounce, useLocate, useOnline } from './shared';
import { BoroughPicker } from './TextView';

type HeadingRef = React.Ref<HTMLHeadingElement>;

// ---------------------------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------------------------

function NavCard({ href, icon, title, hint, tone = 'plain' }: {
  href: string; icon: React.ReactNode; title: string; hint: string; tone?: 'plain' | 'danger' | 'primary';
}) {
  const cls = tone === 'danger' ? 'a911-btn-danger a911-btn-big' : tone === 'primary' ? 'a911-btn-primary a911-btn-big' : '';
  return (
    <a href={href} className={`a911-btn ${cls}`}>
      {icon}
      <span className="flex flex-col">
        <span>{title}</span>
        <span className="font-normal text-base" style={{ opacity: 0.95 }}>{hint}</span>
      </span>
    </a>
  );
}

export function HomeView({ lang, headingRef }: { lang: Lang; headingRef?: HeadingRef }) {
  const t = STRINGS[lang];
  const apple = currentDeviceIsApple();
  return (
    <section aria-labelledby="home-title" className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <ScreenHeading ref={headingRef} id="home-title">{t.homeTitle}</ScreenHeading>
        <p className="text-xl font-semibold">{t.homeLead}</p>
      </div>
      <nav aria-label={t.homeTitle} className="flex flex-col gap-3">
        <NavCard href={telHref(EMERGENCY_NUMBER)} tone="danger" icon={<Phone aria-hidden="true" />} title={t.call911} hint={t.call911Hint} />
        <NavCard href="#text" tone="primary" icon={<MessageSquare aria-hidden="true" />} title={t.text911} hint={t.text911Hint} />
        <NavCard href="#board" icon={<Eye aria-hidden="true" />} title={t.board} hint={t.boardHint} />
        <NavCard href="#where" icon={<MapPin aria-hidden="true" />} title={t.where} hint={t.whereHint} />
        <NavCard href="#interpreter" icon={<Languages aria-hidden="true" />} title={t.interpreter} hint={t.interpreterHint} />
        <NavCard href="#ways" icon={<Accessibility aria-hidden="true" />} title={t.ways} hint={t.waysHint} />
      </nav>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="a911-card flex flex-col gap-2">
          <h2 className="text-lg font-bold">{t.notEmergency}</h2>
          <a href={telHref(NON_EMERGENCY_NUMBER)} className="a911-btn a911-btn-center"><Phone aria-hidden="true" />{t.call311}</a>
        </div>
        <div className="a911-card flex flex-col gap-2">
          <h2 className="text-lg font-bold">{t.crisis}</h2>
          <a href={telHref(CRISIS_NUMBER)} className="a911-btn a911-btn-center"><Phone aria-hidden="true" />{t.call988}</a>
          <a href={smsHref(CRISIS_NUMBER, '', apple)} className="a911-btn a911-btn-center"><MessageSquare aria-hidden="true" />{t.text988}</a>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <a href="#info" className="a911-btn a911-btn-center"><Info aria-hidden="true" />{t.myInfo}</a>
        <a href="#settings" className="a911-btn a911-btn-center"><SettingsIcon aria-hidden="true" />{t.settings}</a>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Where am I?
// ---------------------------------------------------------------------------------------------

export function WhereView({ lang, prefs, onUse, headingRef }: {
  lang: Lang; prefs: Prefs; onUse: (patch: Partial<Place>) => void; headingRef?: HeadingRef;
}) {
  const t = STRINGS[lang];
  const online = useOnline();
  const announce = useAnnounce();
  const { status, result, locate } = useLocate(prefs.onlineLookup);
  const [error, setError] = useState('');

  const find = async () => {
    setError('');
    announce(t.locating);
    const r = await locate();
    if (r === 'busy') return;
    if (r === 'denied' || r === 'error') { const m = r === 'denied' ? t.gpsDenied : t.gpsError; setError(m); announce(m); return; }
    announce(r.match ? `${t.youAreNear} ${r.match.address}${r.match.borough ? ', ' + boroughLabel(r.match.borough, lang) : ''}` : t.gpsFound);
  };

  const spoken = () => {
    if (!result) return '';
    const { fix, match } = result;
    if (match) return `${t.youAreNear} ${match.address}${match.borough ? ', ' + boroughLabel(match.borough, lang) : ''}.`;
    return `${t.coords}: ${fix.lat.toFixed(5)}, ${fix.lng.toFixed(5)}.`;
  };

  return (
    <section aria-labelledby="where-title" className="flex flex-col gap-5">
      <ScreenHeading ref={headingRef} id="where-title">{t.whereTitle}</ScreenHeading>
      <p>{t.whereLead}</p>
      <button type="button" className="a911-btn a911-btn-primary a911-btn-big" onClick={find} disabled={status === 'locating'} aria-describedby="where-note">
        <MapPin aria-hidden="true" />{status === 'locating' ? t.locating : t.findMe}
      </button>
      <p id="where-note" className="a911-hint">{prefs.onlineLookup ? t.lookupNote : t.lookupOffNote}</p>
      {!online && <p className="a911-warn">{t.whereOffline}</p>}
      {error && <p className="a911-warn">{error}</p>}

      {result && (
        <div className="a911-card flex flex-col gap-3">
          {result.match && (
            <>
              <h2 className="text-lg font-bold">{t.youAreNear}</h2>
              <p className="text-3xl font-black">
                {result.match.address}{result.match.borough ? `, ${boroughLabel(result.match.borough, lang)}` : ''}
                {result.match.postalcode ? ` ${result.match.postalcode}` : ''}
              </p>
              {result.match.distanceKm != null && result.match.distanceKm > NEAR_KM && (
                <p className="a911-warn">{fmt(t.gpsFar, { m: Math.round(result.match.distanceKm * 1000) })}</p>
              )}
            </>
          )}
          <h2 className="text-lg font-bold">{t.coords}</h2>
          <p className="text-xl font-mono">{result.fix.lat.toFixed(5)}, {result.fix.lng.toFixed(5)}</p>
          {result.fix.accuracy != null && <p className="a911-hint">{fmt(t.accuracy, { m: Math.round(result.fix.accuracy) })}</p>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button type="button" className="a911-btn a911-btn-center" onClick={() => speak(spoken(), speechTag(lang)) || announce(t.noSpeech)}>
              <Volume2 aria-hidden="true" />{t.readAloud}
            </button>
            <button type="button" className="a911-btn a911-btn-center" onClick={() => {
              onUse({ gps: result.fix, ...(result.match ? { address: result.match.address } : {}), ...(result.match?.borough ? { borough: result.match.borough } : {}) });
              window.location.hash = '#text';
            }}>
              <MessageSquare aria-hidden="true" />{t.useInText}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Interpreter
// ---------------------------------------------------------------------------------------------

export function InterpreterView({ lang, headingRef }: { lang: Lang; headingRef?: HeadingRef }) {
  const t = STRINGS[lang];
  const [picked, setPicked] = useState<string | null>(null);
  const cardHead = useRef<HTMLHeadingElement>(null);
  const announce = useAnnounce();
  const sel = INTERPRETER_LANGUAGES.find((l) => l.id === picked) ?? null;

  const pick = (id: string) => setPicked(id);
  // Move focus to the request card so screen-reader users hear the sentence to say.
  useEffect(() => { if (picked) cardHead.current?.focus(); }, [picked]);

  return (
    <section aria-labelledby="interp-title" className="flex flex-col gap-5">
      <ScreenHeading ref={headingRef} id="interp-title">{t.interpTitle}</ScreenHeading>
      <p>{t.interpLead}</p>

      {sel && (
        <div className="a911-card flex flex-col gap-3" style={{ borderWidth: 4, borderColor: 'var(--a-accent)' }}>
          <h2 ref={cardHead} tabIndex={-1} className="text-lg font-bold">{t.interpSay}</h2>
          <p lang="en" className="text-3xl font-black">{interpreterRequest(sel)}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button type="button" className="a911-btn a911-btn-center" onClick={() => speak(interpreterRequest(sel), 'en-US') || announce(t.noSpeech)}>
              <Volume2 aria-hidden="true" />{t.interpPlay}
            </button>
            <a href={telHref(EMERGENCY_NUMBER)} className="a911-btn a911-btn-danger a911-btn-center"><Phone aria-hidden="true" />{t.interpCall}</a>
          </div>
          {sel.signed && (
            <p>{t.interpAsl} <a href="#text">{t.text911}</a> · <a href="#ways">{t.waysVrs}</a></p>
          )}
        </div>
      )}

      <ul role="list" className="grid grid-cols-1 sm:grid-cols-2 gap-2 list-none p-0 m-0">
        {INTERPRETER_LANGUAGES.map((l) => (
          <li key={l.id}>
            <Toggle pressed={picked === l.id} onClick={() => pick(l.id)}>
              <span className="flex flex-col">
                <span lang={l.tag} dir={l.rtl ? 'rtl' : undefined} className="text-xl">{l.native}</span>
                <span lang="en" className="font-normal">{l.english}</span>
              </span>
            </Toggle>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Other ways to reach 911
// ---------------------------------------------------------------------------------------------

export function WaysView({ lang, headingRef }: { lang: Lang; headingRef?: HeadingRef }) {
  const t = STRINGS[lang];
  const items: { title: string; body: string; href?: string; action?: React.ReactNode }[] = [
    { title: t.waysCall, body: t.waysCallBody, action: <a href={telHref(EMERGENCY_NUMBER)} className="a911-btn a911-btn-danger a911-btn-center"><Phone aria-hidden="true" />{t.call911}</a> },
    { title: t.waysText, body: t.waysTextBody, href: OFFICIAL_LINKS.text911, action: <a href="#text" className="a911-btn a911-btn-primary a911-btn-center"><MessageSquare aria-hidden="true" />{t.text911}</a> },
    { title: t.waysVrs, body: t.waysVrsBody },
    { title: t.waysTty, body: t.waysTtyBody },
    { title: t.waysLink, body: t.waysLinkBody, href: OFFICIAL_LINKS.mopdEmergency },
    { title: t.waysAlerts, body: t.waysAlertsBody, href: OFFICIAL_LINKS.notifyNyc },
  ];
  return (
    <section aria-labelledby="ways-title" className="flex flex-col gap-5">
      <ScreenHeading ref={headingRef} id="ways-title">{t.waysTitle}</ScreenHeading>
      <ul role="list" className="flex flex-col gap-3 list-none p-0 m-0">
        {items.map((it) => (
          <li key={it.title} className="a911-card flex flex-col gap-2">
            <h2 className="text-xl font-bold">{it.title}</h2>
            <p>{it.body}</p>
            {it.action}
            {it.href && (
              <a href={it.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold">
                {t.official}: {it.title}<ExternalLink aria-hidden="true" className="w-4 h-4" />
                <span className="sr-only">({lang === 'es' ? 'abre en una pestaña nueva' : 'opens in a new tab'})</span>
              </a>
            )}
          </li>
        ))}
      </ul>
      <p className="a911-hint">{t.sources}</p>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// My info (on this device only, opt-in)
// ---------------------------------------------------------------------------------------------

const ABOUT_IDS = CONCEPTS.filter((k) => isRememberable(k.id)).map((k) => k.id);

export function MyInfoView({ lang, concepts, onToggle, remember, onRemember, home, onSaveHome, onForgetAll, headingRef }: {
  lang: Lang;
  concepts: string[];
  onToggle: (id: string) => void;
  remember: boolean;
  onRemember: (on: boolean) => void;
  home: Home | null;
  onSaveHome: (h: Home | null) => void;
  onForgetAll: () => void;
  headingRef?: HeadingRef;
}) {
  const t = STRINGS[lang];
  const uid = useId();
  const announce = useAnnounce();
  const [draft, setDraft] = useState<Home>(home ?? { address: '', apt: '', crossStreets: '', borough: null });
  const [msg, setMsg] = useState('');
  const say = (m: string) => { setMsg(m); announce(m); };

  const save = () => {
    const h: Home = { address: cleanField(draft.address), apt: cleanField(draft.apt, 20), crossStreets: cleanField(draft.crossStreets), borough: draft.borough };
    if (!h.address && !h.crossStreets) { say(t.noHome); return; }
    onSaveHome(h);
    say(t.homeSaved);
  };

  return (
    <section aria-labelledby="info-title" className="flex flex-col gap-5">
      <ScreenHeading ref={headingRef} id="info-title">{t.infoTitle}</ScreenHeading>
      <p>{t.infoLead}</p>

      <fieldset>
        <legend>{t.about}</legend>
        <div className="flex flex-col gap-3">
          <ConceptGrid ids={ABOUT_IDS} selected={concepts} onToggle={onToggle} lang={lang} />
          <label className="a911-switch">
            <input type="checkbox" checked={remember} onChange={(e) => onRemember(e.target.checked)} aria-describedby={`${uid}-rem`} />
            <span><span className="font-bold">{t.rememberNeeds}</span><span id={`${uid}-rem`} className="block a911-hint">{t.rememberNeedsHint}</span></span>
          </label>
        </div>
      </fieldset>

      <fieldset>
        <legend>{t.saveHome}</legend>
        <div className="flex flex-col gap-3">
          <p className="a911-hint">{t.saveHomeHint}</p>
          {home && <p className="font-bold">{formatAddress({ ...home, landmark: '', gps: null }, lang)}</p>}
          <div className="a911-field">
            <label htmlFor={`${uid}-a`}>{t.address}</label>
            <input id={`${uid}-a`} className="a911-input" autoComplete="street-address" maxLength={120} value={draft.address} onChange={(e) => setDraft({ ...draft, address: e.target.value })} />
          </div>
          <div className="a911-field">
            <label htmlFor={`${uid}-p`}>{t.apt}</label>
            <input id={`${uid}-p`} className="a911-input" autoComplete="address-line2" maxLength={20} value={draft.apt} onChange={(e) => setDraft({ ...draft, apt: e.target.value })} />
          </div>
          <BoroughPicker lang={lang} name={`${uid}-b`} value={draft.borough} onChange={(b: Borough) => setDraft({ ...draft, borough: b })} />
          <div className="a911-field">
            <label htmlFor={`${uid}-c`}>{t.cross}</label>
            <input id={`${uid}-c`} className="a911-input" maxLength={120} placeholder={t.crossPh} value={draft.crossStreets} onChange={(e) => setDraft({ ...draft, crossStreets: e.target.value })} />
          </div>
          <button type="button" className="a911-btn a911-btn-primary a911-btn-center" onClick={save}><Save aria-hidden="true" />{t.saveHome}</button>
        </div>
      </fieldset>

      {msg && <p className="font-bold">{msg}</p>}

      <button type="button" className="a911-btn a911-btn-center" onClick={() => {
        onForgetAll();
        setDraft({ address: '', apt: '', crossStreets: '', borough: null });
        say(t.forgotten);
      }}>
        <Trash2 aria-hidden="true" />{t.forgetAll}
      </button>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------

export function SettingsView({ lang, prefs, onPrefs, headingRef }: {
  lang: Lang; prefs: Prefs; onPrefs: (p: Prefs) => void; headingRef?: HeadingRef;
}) {
  const t = STRINGS[lang];
  const uid = useId();
  const sizes: TextSize[] = ['standard', 'large', 'xlarge'];
  const sw = (key: 'alerts' | 'silent' | 'onlineLookup', label: string, hint: string) => (
    <label className="a911-switch">
      <input type="checkbox" checked={prefs[key]} onChange={(e) => onPrefs({ ...prefs, [key]: e.target.checked })} aria-describedby={`${uid}-${key}`} />
      <span><span className="font-bold">{label}</span><span id={`${uid}-${key}`} className="block a911-hint">{hint}</span></span>
    </label>
  );
  return (
    <section aria-labelledby="settings-title" className="flex flex-col gap-5">
      <ScreenHeading ref={headingRef} id="settings-title">{t.settingsTitle}</ScreenHeading>

      <fieldset>
        <legend>{t.textSize}</legend>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {sizes.map((s) => (
            <label key={s} className="a911-btn" style={prefs.textSize === s ? { background: 'var(--a-pressed-bg)', color: 'var(--a-pressed-ink)', borderColor: 'var(--a-pressed-bg)' } : undefined}>
              <input type="radio" name={`${uid}-size`} value={s} checked={prefs.textSize === s} onChange={() => onPrefs({ ...prefs, textSize: s })} className="w-6 h-6 flex-none" />
              <span>{t[`size_${s}`]}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="a911-card flex flex-col gap-4">
        <label className="a911-switch">
          <input type="checkbox" checked={prefs.contrast === 'high'} onChange={(e) => onPrefs({ ...prefs, contrast: e.target.checked ? 'high' : 'system' })} aria-describedby={`${uid}-hc`} />
          <span><span className="font-bold">{t.contrast}</span><span id={`${uid}-hc`} className="block a911-hint">{t.contrastHint}</span></span>
        </label>
        {sw('silent', t.silent, t.silentHint)}
        {sw('alerts', t.alerts, t.alertsHint)}
        {sw('onlineLookup', t.lookup, t.lookupHint)}
      </div>
    </section>
  );
}
