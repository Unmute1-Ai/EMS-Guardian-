/**
 * Argus 911 Access (NYC): the public, accessible companion for reaching 911 in New York City.
 *
 * Screens are addressed by URL hash (#text, #board, ...) so the phone's Back gesture works and
 * each screen can be bookmarked. On every screen change, focus moves to the screen title and the
 * document title updates, so screen-reader users always know where they are.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Phone, Wifi, WifiOff, VolumeX } from 'lucide-react';
import { toggleConcept, type Lang } from '../lib/intent';
import { forgetProfile, isRememberable, loadProfile, saveProfile } from '../lib/sosProfile';
import { EMERGENCY_NUMBER, EMPTY_PLACE, type Place } from './lib/nyc';
import { STRINGS } from './lib/i18n';
import { telHref } from './lib/sms';
import {
  PREFS_KEY, browserStore, forgetHome, loadHome, loadPrefs, saveHome, savePrefs, type Home, type Prefs,
} from './lib/storage';
import { AnnouncerProvider, useAnnounce, useOnline } from './components/shared';
import { Board } from './components/Board';
import { TextView } from './components/TextView';
import { HomeView, InterpreterView, MyInfoView, SettingsView, WaysView, WhereView } from './components/Views';

const VIEWS = ['home', 'text', 'board', 'where', 'interpreter', 'ways', 'info', 'settings'] as const;
type View = (typeof VIEWS)[number];

const viewFromHash = (h: string): View => {
  const v = h.replace(/^#/, '');
  return (VIEWS as readonly string[]).includes(v) ? (v as View) : 'home';
};

const TITLE_KEY: Record<View, 'homeTitle' | 'textTitle' | 'boardTitle' | 'whereTitle' | 'interpTitle' | 'waysTitle' | 'infoTitle' | 'settingsTitle'> = {
  home: 'homeTitle', text: 'textTitle', board: 'boardTitle', where: 'whereTitle', interpreter: 'interpTitle', ways: 'waysTitle', info: 'infoTitle', settings: 'settingsTitle',
};

function initialLang(saved: Lang | undefined): Lang {
  if (saved) return saved;
  return typeof navigator !== 'undefined' && /^es\b/i.test(navigator.language) ? 'es' : 'en';
}

export default function App911() {
  return (
    <AnnouncerProvider>
      <Shell />
    </AnnouncerProvider>
  );
}

function Shell() {
  const store = useMemo(() => browserStore(), []);
  const saved = useMemo(() => loadProfile(store), [store]);
  const [lang, setLang] = useState<Lang>(() => initialLang(saved?.lang));
  const [prefs, setPrefs] = useState<Prefs>(() => loadPrefs(store));
  const [remember, setRemember] = useState(!!saved);
  const [home, setHome] = useState<Home | null>(() => loadHome(store));
  const [concepts, setConcepts] = useState<string[]>(saved?.about ?? []);
  const [freeText, setFreeText] = useState('');
  const [place, setPlace] = useState<Place>(EMPTY_PLACE);
  const [sessionSilent, setSessionSilent] = useState(false);
  const [view, setView] = useState<View>(() => viewFromHash(typeof location !== 'undefined' ? location.hash : ''));
  const headingRef = useRef<HTMLHeadingElement>(null);
  const firstRender = useRef(true);
  const online = useOnline();
  const announce = useAnnounce();
  const t = STRINGS[lang];
  const silent = prefs.silent || sessionSilent;

  // Hash routing; focus the new screen's title (not on first load, where the browser keeps focus at the top).
  useEffect(() => {
    const on = () => setView(viewFromHash(location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  useEffect(() => {
    document.title = `${t[TITLE_KEY[view]]} · ${t.appName}`;
  }, [view, t]);
  // Only a screen change moves focus; switching language leaves focus on the language button.
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    window.scrollTo(0, 0);
    headingRef.current?.focus();
  }, [view]);

  useEffect(() => { document.documentElement.lang = lang; }, [lang]);
  useEffect(() => {
    document.documentElement.dataset.a911Size = prefs.textSize;
    savePrefs(store, prefs);
  }, [prefs, store]);

  // Only lasting "about me" needs are remembered, and only when the person turns it on.
  const aboutNeeds = useMemo(() => concepts.filter(isRememberable), [concepts]);
  useEffect(() => {
    if (remember) saveProfile(store, { lang, about: aboutNeeds });
  }, [remember, lang, aboutNeeds, store]);

  // Choosing "Can't talk safely" switches on silent mode for this visit: no vibration, no flashing.
  const toggle = useCallback((id: string) => {
    const turningOnUnsafe = id === 'cant_talk_safely' && !concepts.includes(id);
    setConcepts((s) => toggleConcept(s, id));
    if (turningOnUnsafe) {
      setSessionSilent(true);
      announce(STRINGS[lang].silentOn);
    }
  }, [announce, concepts, lang]);

  const onPrefs = (p: Prefs) => {
    if (!p.silent) setSessionSilent(false);
    setPrefs(p);
  };

  const clearMessage = () => {
    setConcepts((s) => s.filter(isRememberable));
    setFreeText('');
    setPlace(EMPTY_PLACE);
  };

  const forgetAll = () => {
    forgetProfile(store);
    forgetHome(store);
    try { store?.removeItem(PREFS_KEY); } catch { /* storage unavailable */ }
    setRemember(false);
    setHome(null);
    // Also drop the remembered needs already loaded into the current message.
    setConcepts((s) => s.filter((id) => !isRememberable(id)));
  };

  const common = { lang, headingRef };
  let screen: React.ReactNode;
  switch (view) {
    case 'text':
      screen = <TextView {...common} concepts={concepts} onToggle={toggle} freeText={freeText} onFreeText={setFreeText}
        place={place} onPlace={setPlace} prefs={prefs} home={home} onClear={clearMessage} />;
      break;
    case 'board':
      screen = <Board {...common} concepts={concepts} onToggle={toggle} onSetConcepts={setConcepts} freeText={freeText} onFreeText={setFreeText}
        place={place} alerts={prefs.alerts && !silent} contrast={prefs.contrast} />;
      break;
    case 'where':
      screen = <WhereView {...common} prefs={prefs} onUse={(patch) => setPlace((p) => ({ ...p, ...patch }))} />;
      break;
    case 'interpreter': screen = <InterpreterView {...common} />; break;
    case 'ways': screen = <WaysView {...common} />; break;
    case 'info':
      screen = <MyInfoView {...common} concepts={concepts} onToggle={toggle} remember={remember}
        onRemember={(on) => { setRemember(on); if (!on) forgetProfile(store); }}
        home={home} onSaveHome={(h) => { setHome(h); if (h) saveHome(store, h); else forgetHome(store); }} onForgetAll={forgetAll} />;
      break;
    case 'settings': screen = <SettingsView {...common} prefs={prefs} onPrefs={onPrefs} />; break;
    default: screen = <HomeView {...common} />;
  }

  return (
    <div className="a911 min-h-screen flex flex-col" data-contrast={prefs.contrast === 'high' ? 'high' : undefined}>
      <header className="border-b-2" style={{ borderColor: 'var(--a-line)' }}>
        <div className="max-w-3xl mx-auto px-4 py-3 flex flex-wrap items-center gap-3">
          <a href="#" className="font-black text-xl no-underline mr-auto" style={{ color: 'var(--a-ink)' }}>
            {t.appName} <span className="font-semibold a911-hint">· {t.appTag}</span>
          </a>
          <a href={telHref(EMERGENCY_NUMBER)} className="a911-btn a911-btn-danger a911-btn-auto" style={{ minHeight: '3rem' }}>
            <Phone aria-hidden="true" />{t.call911}
          </a>
          <div role="group" aria-label={`${t.langGroup} / ${lang === 'en' ? 'Idioma' : 'Language'}`} className="flex gap-1">
            {(['en', 'es'] as Lang[]).map((l) => (
              <button key={l} type="button" lang={l} aria-pressed={lang === l} onClick={() => setLang(l)}
                className="a911-btn a911-toggle a911-btn-auto a911-btn-center" style={{ minHeight: '3rem' }}>
                {l === 'en' ? 'English' : 'Español'}
              </button>
            ))}
          </div>
        </div>
      </header>

      <main id="main" className="flex-1 w-full max-w-3xl mx-auto px-4 py-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          {view !== 'home' && (
            <a href="#" className="a911-btn a911-btn-auto"><ArrowLeft aria-hidden="true" />{t.back}</a>
          )}
          <p className="flex items-center gap-2 a911-hint" aria-live="polite">
            {online ? <Wifi aria-hidden="true" className="w-5 h-5" /> : <WifiOff aria-hidden="true" className="w-5 h-5" />}
            {online ? t.online : t.offline}
          </p>
          {silent && (view === 'text' || view === 'board') && (
            <p className="flex items-center gap-2 font-bold"><VolumeX aria-hidden="true" className="w-5 h-5" />{t.silentOn}</p>
          )}
        </div>
        {screen}
      </main>

      <footer className="border-t-2 mt-6" style={{ borderColor: 'var(--a-line)' }}>
        <div className="max-w-3xl mx-auto px-4 py-5 flex flex-col gap-3">
          <p className="a911-hint">{t.independent}</p>
          <p className="flex flex-wrap gap-x-4 gap-y-2">
            <a href="#info">{t.myInfo}</a>
            <a href="#settings">{t.settings}</a>
            <a href="/argus/">Argus Responder</a>
          </p>
        </div>
      </footer>
    </div>
  );
}
