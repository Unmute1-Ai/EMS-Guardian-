/**
 * Small building blocks shared by every 911 Access screen: choice buttons, the screen heading
 * that receives focus, the polite announcer, device speech and vibration, and the location hook.
 */
import React, { createContext, forwardRef, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { getConcept, type GeoFix, type Lang } from '../../lib/intent';
import { validFix } from '../lib/nyc';
import { reverseGeocode, type AddressMatch } from '../lib/geosearch';

// ---------------------------------------------------------------------------------------------
// Announcer: one polite live region for status messages ("Location found", "Message copied").
// ---------------------------------------------------------------------------------------------

const AnnounceCtx = createContext<(msg: string) => void>(() => {});
export const useAnnounce = () => useContext(AnnounceCtx);

export function AnnouncerProvider({ children }: { children: React.ReactNode }) {
  const [msg, setMsg] = useState('');
  const announce = useCallback((m: string) => {
    // Clear first so the same message is announced again when repeated.
    setMsg('');
    window.setTimeout(() => setMsg(m), 60);
  }, []);
  return (
    <AnnounceCtx.Provider value={announce}>
      {children}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">{msg}</div>
    </AnnounceCtx.Provider>
  );
}

// ---------------------------------------------------------------------------------------------
// Headings and choice buttons
// ---------------------------------------------------------------------------------------------

/** Screen title. Focused when the screen opens so screen-reader users hear where they are. */
export const ScreenHeading = forwardRef<HTMLHeadingElement, { children: React.ReactNode; id?: string }>(
  function ScreenHeading({ children, id }, ref) {
    return <h1 ref={ref} id={id} tabIndex={-1} className="text-3xl font-black">{children}</h1>;
  },
);

export function Toggle({ pressed, onClick, symbol, children, describedBy }: {
  pressed: boolean; onClick: () => void; symbol?: string; children: React.ReactNode; describedBy?: string;
}) {
  return (
    <button type="button" aria-pressed={pressed} aria-describedby={describedBy} onClick={onClick} className="a911-btn a911-toggle">
      {symbol && <span aria-hidden="true" className="a911-symbol">{symbol}</span>}
      <span>{children}</span>
      <Check aria-hidden="true" className="a911-check" />
    </button>
  );
}

/** Grid of concept choice buttons (symbol + words). */
export function ConceptGrid({ ids, selected, onToggle, lang }: {
  ids: string[]; selected: string[]; onToggle: (id: string) => void; lang: Lang;
}) {
  return (
    <ul role="list" className="grid grid-cols-1 sm:grid-cols-2 gap-2 list-none p-0 m-0">
      {ids.map((id) => {
        const k = getConcept(id);
        if (!k) return null;
        return (
          <li key={id}>
            <Toggle pressed={selected.includes(id)} onClick={() => onToggle(id)} symbol={k.symbol}>{k.label[lang]}</Toggle>
          </li>
        );
      })}
    </ul>
  );
}

// ---------------------------------------------------------------------------------------------
// Device speech and vibration (on-device, offline; nothing is sent anywhere)
// ---------------------------------------------------------------------------------------------

export function speak(text: string, langTag: string): boolean {
  const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
  if (!synth || typeof SpeechSynthesisUtterance === 'undefined') return false;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = langTag;
  u.rate = 0.9;
  synth.speak(u);
  return true;
}

export const speechTag = (lang: Lang) => (lang === 'es' ? 'es-US' : 'en-US');

export function stopSpeaking() {
  try { window.speechSynthesis?.cancel(); } catch { /* unsupported */ }
}

export function vibrate(pattern: number[]) {
  try { navigator.vibrate?.(pattern); } catch { /* unsupported */ }
}

// ---------------------------------------------------------------------------------------------
// Environment hooks
// ---------------------------------------------------------------------------------------------

export function useOnline() {
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  useEffect(() => {
    const up = () => setOnline(true), down = () => setOnline(false);
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, []);
  return online;
}

export function useReducedMotion() {
  const query = '(prefers-reduced-motion: reduce)';
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const m = window.matchMedia?.(query);
    if (!m) return;
    const on = () => setReduced(m.matches);
    m.addEventListener?.('change', on);
    return () => m.removeEventListener?.('change', on);
  }, []);
  return reduced;
}

// ---------------------------------------------------------------------------------------------
// Location: GPS on the device, then (optionally) the nearest address from NYC GeoSearch.
// ---------------------------------------------------------------------------------------------

export type LocateStatus = 'idle' | 'locating' | 'found' | 'denied' | 'error';
export interface LocateResult { fix: GeoFix; match: AddressMatch | null }

function currentPosition(): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, reject, { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
  });
}

export function useLocate(onlineLookup: boolean) {
  const [status, setStatus] = useState<LocateStatus>('idle');
  const [result, setResult] = useState<LocateResult | null>(null);
  const busy = useRef(false);

  /** Resolves to the fix (and nearest address when allowed), or to why it failed. Never throws. */
  const locate = useCallback(async (): Promise<LocateResult | 'denied' | 'error' | 'busy'> => {
    if (busy.current) return 'busy';
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) { setStatus('error'); return 'error'; }
    busy.current = true;
    setStatus('locating');
    try {
      const pos = await currentPosition();
      const fix = validFix({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy });
      if (!fix) { setStatus('error'); return 'error'; }
      const match = onlineLookup && navigator.onLine ? await reverseGeocode(fix) : null;
      const r = { fix, match };
      setResult(r);
      setStatus('found');
      return r;
    } catch (e) {
      const why = (e as GeolocationPositionError)?.code === 1 ? 'denied' : 'error';
      setStatus(why);
      return why;
    } finally {
      busy.current = false;
    }
  }, [onlineLookup]);

  return { status, result, locate };
}
