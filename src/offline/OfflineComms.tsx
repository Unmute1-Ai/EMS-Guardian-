/**
 * Offline peer-to-peer comms UI (OD-5 spec D3, D7).
 *
 * The ONLY component in src/offline/ that App.tsx imports. Everything below
 * renders from OfflineSession's read model; no offline logic lives in
 * App.tsx beyond the mode switch, nav item, and render block (spec D3).
 *
 * In-memory only: message and handoff content exists in React state and the
 * session's ring buffers — no browser-storage writes anywhere in
 * this module, and no message content is logged (spec D7).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Radio, QrCode, Users, FileText, Loader2 } from 'lucide-react';
import { OfflineSession } from './OfflineSession';
import type { MeshEnvelope } from './meshSchema';
import { TOPOLOGY_STATEMENT, PHI_WARNING, SESSION_ENDED_NOTICE } from './topology';
import { STANDARD_10_CODES } from '../constants/emsData';
import { ADVISORY_LABEL } from '../lib/advisoryLabel';
import { makeQrDataUrl, isQrScanSupported, startQrScan } from './qr';
import { cn } from '../lib/utils';

export function OfflineComms() {
  const session = useMemo(() => new OfflineSession(), []);
  const [, tick] = useState(0);
  useEffect(
    () => session.subscribe(() => tick((n) => n + 1)),
    [session],
  );
  // Unmount tears the whole session down: channels close, buffers drop.
  useEffect(() => () => session.leave(), [session]);

  const phase = session.getPhase();
  return (
    <div className="flex-1 flex flex-col gap-2 overflow-hidden">
      <div className="bg-cad-surface border border-cad-border p-3 shrink-0">
        <h2 className="text-sm font-bold uppercase tracking-widest">OFFLINE COMMS // DEVICE-TO-DEVICE</h2>
        <p className="text-[10px] text-cad-muted uppercase mt-1">{TOPOLOGY_STATEMENT}</p>
        <p className="text-[10px] text-cad-amber uppercase mt-1">{PHI_WARNING}</p>
      </div>
      {phase === 'IDLE' && <Landing session={session} />}
      {phase === 'HOSTING' && <HostPanel session={session} phase={phase} />}
      {phase === 'PAIRING' && <PairingPanel session={session} />}
      {phase === 'CONNECTING' && <ConnectingPanel session={session} />}
      {(phase === 'CONNECTED' || phase === 'HOSTING') && session.getPeerIds().length > 0 && (
        <ChannelPanel session={session} />
      )}
      {phase === 'REFUSED' && <RefusedPanel session={session} />}
    </div>
  );
}

// ---- landing -------------------------------------------------------------

function Landing({ session }: { session: OfflineSession }) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-4 text-center">
      <Radio className="w-12 h-12 text-cad-green opacity-40" />
      <p className="text-[10px] uppercase tracking-widest text-cad-muted max-w-md">
        No cell service? One phone shares its hotspot, every other phone joins it, and this
        screen exchanges text, 10-codes, and handoff summaries directly between devices.
      </p>
      <div className="flex gap-3">
        <button
          onClick={() => session.startHost()}
          className="px-6 py-3 bg-cad-green text-black font-bold text-[10px] uppercase tracking-widest border border-cad-green hover:bg-white"
        >
          HOST A SESSION
        </button>
        <JoinStarter session={session} />
      </div>
      <p className="text-[9px] uppercase tracking-widest text-cad-muted">{SESSION_ENDED_NOTICE}</p>
    </div>
  );
}

function JoinStarter({ session }: { session: OfflineSession }) {
  // Pairing itself stays inert until a ticket is presented; landing only
  // flips the phase so the join form is visible.
  return (
    <button
      onClick={() => session.startJoin()}
      className="px-6 py-3 bg-black/40 text-cad-muted font-bold text-[10px] uppercase tracking-widest border border-cad-border hover:text-white hover:border-cad-green"
    >
      JOIN A SESSION
    </button>
  );
}

// ---- host ----------------------------------------------------------------

function HostPanel({ session, phase }: { session: OfflineSession; phase: string }) {
  const ticket = session.getTicket();
  const [answerText, setAnswerText] = useState('');
  if (ticket === null) return null;
  const qrPayload = session.getPairingQrPayload();
  return (
    <div className="flex-1 flex flex-col gap-2 overflow-hidden">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2 shrink-0">
        <div className="bg-cad-surface border border-cad-border p-3 flex flex-col items-center gap-2">
          <span className="text-[9px] uppercase tracking-widest text-cad-muted">PAIRING CODE // READ ALOUD OR SCAN</span>
          <span className="text-3xl font-bold tracking-[0.4em] text-cad-green">{ticket.pairingCode}</span>
          {qrPayload !== null && <QrImage text={qrPayload} />}
          <span className="text-[9px] uppercase tracking-widest text-cad-muted">SESSION {ticket.sessionId.slice(0, 8)}</span>
          <InviteList session={session} />
        </div>
        <div className="bg-cad-surface border border-cad-border p-3 flex flex-col gap-2">
          <span className="text-[9px] uppercase tracking-widest text-cad-muted">JOINER ANSWER // PASTE OR SCAN</span>
          <textarea
            value={answerText}
            onChange={(e) => setAnswerText(e.target.value)}
            placeholder="PASTE THE JOINER'S ANSWER TEXT HERE"
            className="h-20 bg-black/60 border border-cad-border p-2 text-[9px] text-white focus:outline-none focus:border-cad-green/50"
          />
          <button
            onClick={() => {
              void session.acceptJoinAnswer(answerText);
              setAnswerText('');
            }}
            disabled={!answerText.trim()}
            className="py-2 bg-cad-green text-black font-bold text-[10px] uppercase tracking-widest border border-cad-green hover:bg-white disabled:opacity-40"
          >
            ACCEPT ANSWER
          </button>
          <AnswerScanner session={session} />
        </div>
      </div>
      {phase === 'CONNECTED' ? (
        <ChannelPanel session={session} />
      ) : (
        <EmptyHint text="WAITING FOR A JOINER — SHARE THE CODE, THEN THE JOIN OFFER." />
      )}
    </div>
  );
}

function InviteList({ session }: { session: OfflineSession }) {
  const offers = session.getInviteOfferTexts();
  const [showOffer, setShowOffer] = useState(false);
  if (offers.length === 0) {
    return (
      <button
        onClick={() => void session.createJoinInvite()}
        className="mt-1 px-3 py-2 bg-black/40 text-cad-cyan text-[10px] font-bold uppercase tracking-widest border border-cad-cyan/50 hover:bg-cad-cyan hover:text-black"
      >
        GENERATE JOIN OFFER
      </button>
    );
  }
  return (
    <div className="flex flex-col items-center gap-2 w-full">
      {offers.map((offer) => (
        <OfferDisplay key={offer.length + offer.slice(-16)} offerText={offer} showOffer={showOffer} setShowOffer={setShowOffer} />
      ))}
    </div>
  );
}

function OfferDisplay({ offerText, showOffer, setShowOffer }: { offerText: string; showOffer: boolean; setShowOffer: (v: boolean) => void }) {
  return (
    <div className="flex flex-col items-center gap-2 w-full">
      <button
        onClick={() => setShowOffer(!showOffer)}
        className="px-3 py-1 text-[9px] uppercase tracking-widest text-cad-muted border border-cad-border hover:text-white"
      >
        {showOffer ? 'HIDE JOIN OFFER' : 'SHOW JOIN OFFER (QR / TEXT)'}
      </button>
      {showOffer && (
        <>
          <QrImage text={offerText} cellSize={2} />
          <CopyBox text={offerText} label="JOIN OFFER TEXT" />
        </>
      )}
    </div>
  );
}

// ---- joiner --------------------------------------------------------------

function PairingPanel({ session }: { session: OfflineSession }) {
  return (
    <div className="flex-1 flex flex-col gap-2 overflow-hidden">
      <TypedPairingForm session={session} />
      <OfferEntry session={session} />
    </div>
  );
}

function ConnectingPanel({ session }: { session: OfflineSession }) {
  const answer = session.getJoinerAnswerText();
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-3">
      <Loader2 className="w-6 h-6 animate-spin text-cad-green" />
      <span className="text-[10px] uppercase tracking-widest text-cad-muted">
        CONNECTING — HAND THE HOST YOUR ANSWER
      </span>
      {answer !== null && <CopyBox text={answer} label="YOUR ANSWER TEXT" />}
      {answer !== null && <QrImage text={answer} cellSize={2} />}
    </div>
  );
}

function TypedPairingForm({ session }: { session: OfflineSession }) {
  const [sessionId, setSessionId] = useState('');
  const [code, setCode] = useState('');
  return (
    <div className="bg-cad-surface border border-cad-border p-3 flex flex-col gap-2 shrink-0">
      <span className="text-[9px] uppercase tracking-widest text-cad-muted">PAIR // TYPE THE HOST'S CODE (OR SCAN BELOW)</span>
      <div className="flex gap-2">
        <input
          value={sessionId}
          onChange={(e) => setSessionId(e.target.value)}
          placeholder="SESSION ID (FROM HOST SCREEN)"
          className="flex-1 bg-black/60 border border-cad-border px-2 py-2 text-[10px] text-white focus:outline-none focus:border-cad-green/50"
        />
        <input
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
          placeholder="ABC123"
          maxLength={6}
          className="w-28 bg-black/60 border border-cad-border px-2 py-2 text-[12px] font-bold tracking-[0.3em] text-cad-green focus:outline-none focus:border-cad-green/50"
        />
        <button
          onClick={() => session.pair({ typed: { sessionId, code } })}
          disabled={sessionId.trim().length < 4 || code.trim().length !== 6}
          className="px-4 bg-cad-green text-black font-bold text-[10px] uppercase tracking-widest border border-cad-green hover:bg-white disabled:opacity-40"
        >
          PAIR
        </button>
      </div>
    </div>
  );
}

function OfferEntry({ session }: { session: OfflineSession }) {
  const [offerText, setOfferText] = useState('');
  const [scanning, setScanning] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const supported = isQrScanSupported();

  useEffect(() => {
    if (!scanning || videoRef.current === null || !supported) return;
    let stop: (() => void) | null = null;
    startQrScan(videoRef.current, (text) => {
      setScanning(false);
      void session.acceptHostOffer(text);
    })
      .then((s) => {
        stop = s;
      })
      .catch(() => setScanning(false));
    return () => stop?.();
  }, [scanning, session, supported]);

  return (
    <div className="bg-cad-surface border border-cad-border p-3 flex flex-col gap-2 shrink-0">
      <span className="text-[9px] uppercase tracking-widest text-cad-muted">HOST OFFER // SCAN THE HOST'S QR OR PASTE THE TEXT</span>
      <textarea
        value={offerText}
        onChange={(e) => setOfferText(e.target.value)}
        placeholder="PASTE THE HOST'S JOIN OFFER TEXT"
        className="h-20 bg-black/60 border border-cad-border p-2 text-[9px] text-white focus:outline-none focus:border-cad-green/50"
      />
      <div className="flex gap-2">
        <button
          onClick={() => void session.acceptHostOffer(offerText)}
          disabled={!offerText.trim()}
          className="flex-1 py-2 bg-cad-green text-black font-bold text-[10px] uppercase tracking-widest border border-cad-green hover:bg-white disabled:opacity-40"
        >
          ACCEPT OFFER
        </button>
        {supported && (
          <button
            onClick={() => setScanning((s) => !s)}
            className={cn(
              'px-4 py-2 font-bold text-[10px] uppercase tracking-widest border flex items-center gap-1',
              scanning ? 'bg-cad-amber text-black border-cad-amber' : 'bg-black/40 text-cad-cyan border-cad-cyan/50 hover:bg-cad-cyan hover:text-black',
            )}
          >
            <QrCode className="w-3 h-3" />
            {scanning ? 'STOP SCAN' : 'SCAN QR'}
          </button>
        )}
      </div>
      {scanning && <video ref={videoRef} className="w-full max-w-xs self-center border border-cad-border" muted playsInline />}
    </div>
  );
}

function AnswerScanner({ session }: { session: OfflineSession }) {
  const [scanning, setScanning] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const supported = isQrScanSupported();
  useEffect(() => {
    if (!scanning || videoRef.current === null || !supported) return;
    let stop: (() => void) | null = null;
    startQrScan(videoRef.current, (text) => {
      setScanning(false);
      void session.acceptJoinAnswer(text);
    })
      .then((s) => {
        stop = s;
      })
      .catch(() => setScanning(false));
    return () => stop?.();
  }, [scanning, session, supported]);
  if (!supported) return null;
  return (
    <div className="flex flex-col gap-2">
      <button
        onClick={() => setScanning((s) => !s)}
        className={cn(
          'py-2 font-bold text-[10px] uppercase tracking-widest border flex items-center justify-center gap-1',
          scanning ? 'bg-cad-amber text-black border-cad-amber' : 'bg-black/40 text-cad-cyan border-cad-cyan/50 hover:bg-cad-cyan hover:text-black',
        )}
      >
        <QrCode className="w-3 h-3" />
        {scanning ? 'STOP SCAN' : 'SCAN ANSWER QR'}
      </button>
      {scanning && <video ref={videoRef} className="w-full border border-cad-border" muted playsInline />}
    </div>
  );
}

// ---- connected channel ---------------------------------------------------

function ChannelPanel({ session }: { session: OfflineSession }) {
  const [chatText, setChatText] = useState('');
  const [quickCode, setQuickCode] = useState(STANDARD_10_CODES[0]?.code ?? '10-4');
  const [handoffFrom, setHandoffFrom] = useState('');
  const [handoffTo, setHandoffTo] = useState('');
  const [handoffSummary, setHandoffSummary] = useState('');
  const [showHandoff, setShowHandoff] = useState(false);

  return (
    <div className="flex-1 flex flex-col gap-2 overflow-hidden min-h-0">
      <PeerBar session={session} />
      <MessageLog session={session} />
      <div className="bg-black/40 border-t border-cad-border p-2 flex flex-col gap-2 shrink-0">
        <div className="flex gap-2">
          <input
            value={chatText}
            onChange={(e) => setChatText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && chatText.trim()) {
                session.sendChat(chatText);
                setChatText('');
              }
            }}
            placeholder="TEXT MESSAGE TO ALL PAIRED DEVICES"
            className="flex-1 bg-black/60 border border-cad-border px-3 py-2 text-[11px] text-white focus:outline-none focus:border-cad-green/50"
          />
          <select
            value={quickCode}
            onChange={(e) => {
              setQuickCode(e.target.value);
              session.sendQuick(e.target.value);
            }}
            className="bg-black/60 border border-cad-border px-2 py-2 text-[10px] text-cad-green focus:outline-none focus:border-cad-green/50"
            title="Send a 10-code to all peers"
          >
            {STANDARD_10_CODES.map((entry) => (
              <option key={entry.code} value={entry.code}>
                {entry.code} — {entry.meaning}
              </option>
            ))}
          </select>
          <button
            onClick={() => setShowHandoff((v) => !v)}
            className={cn(
              'px-3 py-2 font-bold text-[10px] uppercase tracking-widest border flex items-center gap-1',
              showHandoff ? 'bg-cad-amber text-black border-cad-amber' : 'bg-black/40 text-cad-cyan border-cad-cyan/50 hover:bg-cad-cyan hover:text-black',
            )}
          >
            <FileText className="w-3 h-3" />
            HANDOFF
          </button>
        </div>
        {showHandoff && (
          <div className="flex flex-col gap-2 border border-cad-amber/40 bg-cad-amber/5 p-2">
            <span className="text-[9px] uppercase tracking-widest text-cad-amber">{ADVISORY_LABEL}</span>
            <div className="flex gap-2">
              <input
                value={handoffFrom}
                onChange={(e) => setHandoffFrom(e.target.value)}
                placeholder="FROM UNIT"
                className="flex-1 bg-black/60 border border-cad-border px-2 py-2 text-[10px] text-white focus:outline-none focus:border-cad-green/50"
              />
              <input
                value={handoffTo}
                onChange={(e) => setHandoffTo(e.target.value)}
                placeholder="TO UNIT"
                className="flex-1 bg-black/60 border border-cad-border px-2 py-2 text-[10px] text-white focus:outline-none focus:border-cad-green/50"
              />
            </div>
            <textarea
              value={handoffSummary}
              onChange={(e) => setHandoffSummary(e.target.value)}
              placeholder="HANDOFF SUMMARY (ADVISORY ONLY — NO PATIENT IDENTIFIERS)"
              className="h-16 bg-black/60 border border-cad-border p-2 text-[10px] text-white focus:outline-none focus:border-cad-green/50"
            />
            <button
              onClick={() => {
                if (!handoffFrom.trim() || !handoffTo.trim() || !handoffSummary.trim()) return;
                session.sendHandoff({ fromUnit: handoffFrom, toUnit: handoffTo, summary: handoffSummary });
                setHandoffSummary('');
              }}
              disabled={!handoffFrom.trim() || !handoffTo.trim() || !handoffSummary.trim()}
              className="py-2 bg-cad-green text-black font-bold text-[10px] uppercase tracking-widest border border-cad-green hover:bg-white disabled:opacity-40"
            >
              SEND HANDOFF
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function PeerBar({ session }: { session: OfflineSession }) {
  const peers = session.getPeerIds();
  return (
    <div className="bg-cad-surface border border-cad-border px-3 py-1 flex items-center gap-2 shrink-0">
      <Users className="w-3 h-3 text-cad-green" />
      <span className="text-[9px] uppercase tracking-widest text-cad-muted">
        {peers.length + 1} DEVICE{peers.length === 0 ? '' : 'S'} IN SESSION
      </span>
      <span className="flex-1" />
      <button
        onClick={() => session.leave()}
        className="text-[9px] uppercase tracking-widest text-cad-red hover:text-white"
      >
        LEAVE SESSION
      </button>
    </div>
  );
}

function MessageLog({ session }: { session: OfflineSession }) {
  const messages = session.getMessages();
  const bottomRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length]);
  return (
    <div className="flex-1 overflow-y-auto custom-scrollbar bg-black/40 border border-cad-border p-2 flex flex-col gap-2 min-h-0">
      {messages.length === 0 && <EmptyHint text="MESSAGES APPEAR HERE. NOTHING IS STORED AFTER THE SESSION." />}
      {messages.map(({ envelope, outbound }) => (
        <div
          key={envelope.msgId}
          className={cn('p-2 border text-[11px]', outbound ? 'bg-cad-green/5 border-cad-green/30 ml-8' : 'bg-black/40 border-cad-border mr-8')}
        >
          <span className={cn('text-[8px] font-bold uppercase block mb-1 tracking-widest', outbound ? 'text-cad-green' : 'text-cad-muted')}>
            {outbound ? 'YOU' : `UNIT ${envelope.originId.slice(0, 4)}`} · {envelope.type.toUpperCase()}
          </span>
          <MessageBody envelope={envelope} />
        </div>
      ))}
      <div ref={bottomRef} />
    </div>
  );
}

function MessageBody({ envelope }: { envelope: MeshEnvelope }) {
  switch (envelope.type) {
    case 'chat':
      return <p className="text-white">{envelope.payload.text}</p>;
    case 'quick': {
      const meaning = STANDARD_10_CODES.find((entry) => entry.code === envelope.payload.code)?.meaning ?? '';
      return (
        <p className="text-cad-green font-bold uppercase">
          {envelope.payload.code} — {meaning}
          {envelope.payload.note ? <span className="text-white font-normal"> · {envelope.payload.note}</span> : null}
        </p>
      );
    }
    case 'handoff':
      return (
        <div className="flex flex-col gap-1">
          <span className="text-[8px] uppercase tracking-widest text-cad-amber">{envelope.payload.advisoryLabel}</span>
          <p className="text-white uppercase">
            {envelope.payload.fromUnit.toUpperCase()} → {envelope.payload.toUnit.toUpperCase()}
          </p>
          <p className="text-white/90">{envelope.payload.summary}</p>
        </div>
      );
    case 'presence':
      return (
        <p className="text-cad-muted text-[9px] uppercase tracking-widest">
          UNIT {envelope.payload.peerId.slice(0, 4)} {envelope.payload.status === 'joined' ? 'JOINED' : 'LEFT'}
        </p>
      );
    default:
      // Unknown types never reach the log: they are dropped at validation.
      return null;
  }
}

function RefusedPanel({ session }: { session: OfflineSession }) {
  const last = session.getAudit().at(-1);
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-3 text-center">
      <span className="text-[10px] uppercase tracking-widest text-cad-red">
        {last?.event ?? 'PAIRING FAILED — MODE STAYING DISCONNECTED.'}
      </span>
      <p className="text-[9px] uppercase tracking-widest text-cad-muted">{PHI_WARNING}</p>
      <div className="flex gap-2">
        <button
          onClick={() => session.startHost()}
          className="px-4 py-2 bg-cad-green text-black font-bold text-[10px] uppercase tracking-widest border border-cad-green hover:bg-white"
        >
          HOST INSTEAD
        </button>
        <button
          onClick={() => session.startJoin()}
          className="px-4 py-2 bg-black/40 text-cad-muted font-bold text-[10px] uppercase tracking-widest border border-cad-border hover:text-white"
        >
          TRY AGAIN
        </button>
      </div>
    </div>
  );
}

// ---- shared atoms --------------------------------------------------------

function QrImage({ text, cellSize = 4 }: { text: string; cellSize?: number }) {
  let src: string | null = null;
  try {
    src = makeQrDataUrl(text, cellSize);
  } catch {
    src = null;
  }
  if (src === null) {
    return <span className="text-[9px] uppercase tracking-widest text-cad-red">QR TOO LARGE — USE THE TEXT PATH</span>;
  }
  return <img src={src} alt="Session pairing QR code" className="border border-cad-border bg-white p-1" width={160} height={160} />;
}

function CopyBox({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-1 w-full">
      <div className="flex items-center justify-between">
        <span className="text-[8px] uppercase tracking-widest text-cad-muted">{label}</span>
        <button
          onClick={() => {
            void navigator.clipboard?.writeText(text).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
          className="text-[8px] uppercase tracking-widest text-cad-cyan hover:text-white"
        >
          {copied ? 'COPIED' : 'COPY'}
        </button>
      </div>
      <textarea readOnly value={text} onFocus={(e) => e.currentTarget.select()} className="h-16 bg-black/60 border border-cad-border p-2 text-[8px] text-cad-muted custom-scrollbar" />
    </div>
  );
}

function EmptyHint({ text }: { text: string }) {
  return (
    <div className="flex-1 flex items-center justify-center opacity-30">
      <p className="text-[10px] uppercase tracking-widest text-center px-4">{text}</p>
    </div>
  );
}
