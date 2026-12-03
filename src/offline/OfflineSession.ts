/**
 * Offline session orchestrator (OD-5): owns pairing state, the relay, and
 * every PeerLink. Framework-agnostic — `OfflineComms.tsx` subscribes and
 * renders; all logic lives here so it is testable without React.
 *
 * Fail-closed invariants (spec §5): pairing failure leaves the session
 * inert; a 10 s handshake timeout tears the attempt down; a duplicate peer
 * id is refused; a schema-version mismatch refuses the join; when the host
 * leaves, the session ends and joined peers return to the pairing screen.
 *
 * PHI stance (spec D7): messages live only in the in-memory ring buffers
 * here; audit entries record connection events, never message content; the
 * module performs no persistence and reads no environment variables.
 */

import {
  buildMeshEnvelope,
  validateMeshEnvelope,
  type MeshEnvelope,
  type MeshPayload,
} from './meshSchema';
import {
  createPairingQrPayload,
  generateId,
  generatePairingCode,
  parsePairingInput,
  parseTypedPairing,
  type PairingTicket,
} from './pairing';
import { MeshRelay, isAckFrame } from './relay';
import { deriveSessionKeys, openFrame, sealFrame, type SessionKeys } from './sessionCrypto';
import { ADVISORY_LABEL } from '../lib/advisoryLabel';
import {
  createHostInvite,
  joinWithOffer,
  parseSdpBlob,
  type HostInvite,
  type PeerLink,
} from './webrtcTransport';

/** Shape of a handoff payload minus its advisory label. */
type HandoffShape = Extract<MeshPayload, { advisoryLabel: string }>;

export type OfflinePhase = 'IDLE' | 'HOSTING' | 'PAIRING' | 'CONNECTING' | 'CONNECTED' | 'REFUSED';

export interface AuditEntry {
  ts: number;
  event: string;
}

export interface OfflineMessage {
  envelope: MeshEnvelope;
  outbound: boolean;
}

/** Control frames ride the same encrypted channel as messages. `link`
 *  frames carry joiner↔joiner SDP so the full peer graph can form without
 *  any signaling server (spec D5). */
type ChannelMessage =
  | { kind: 'msg'; envelope: MeshEnvelope }
  | { kind: 'ack'; ack: string }
  | { kind: 'link'; linkId: string; target: string; role: 'offer' | 'answer'; blob: string };

const REBROADCAST_INTERVAL_MS = 2000;
const MESSAGE_RING_CAPACITY = 200;
const AUDIT_RING_CAPACITY = 100;

export class OfflineSession {
  private phase: OfflinePhase = 'IDLE';
  private readonly peerId = generateId();
  private ticket: PairingTicket | null = null;
  private keys: SessionKeys | null = null;

  private readonly linksByPeer = new Map<string, PeerLink[]>();
  private readonly pendingInvites = new Map<string, HostInvite>(); // inviteId
  private relay: MeshRelay | null = null;
  private rebroadcastTimer: ReturnType<typeof setInterval> | null = null;

  private readonly messages: OfflineMessage[] = [];
  private readonly audit: AuditEntry[] = [];
  private readonly listeners = new Set<() => void>();

  /** Joiner-side state for the current pairing attempt. */
  private joinerHandshake: JoinerHandshakeLike | null = null;
  private joinerAnswerText: string | null = null;
  private hostPeerId: string | null = null;

  // ---- read model for the UI -------------------------------------------

  getPhase(): OfflinePhase {
    return this.phase;
  }

  getPeerId(): string {
    return this.peerId;
  }

  /** Host only: the pairing code + session id to display/encode in the QR. */
  getTicket(): PairingTicket | null {
    return this.ticket;
  }

  getPairingQrPayload(): string | null {
    return this.ticket ? createPairingQrPayload(this.ticket) : null;
  }

  getMessages(): readonly OfflineMessage[] {
    return this.messages;
  }

  getAudit(): readonly AuditEntry[] {
    return this.audit;
  }

  getPeerIds(): string[] {
    return this.relay ? this.relay.peerIds : [];
  }

  /** Host: the current open invite's offer text (QR + copyable). */
  getInviteOfferTexts(): string[] {
    return [...this.pendingInvites.values()].map((invite) => invite.offerText);
  }

  /** Joiner: the answer blob to hand back to the host. */
  getJoinerAnswerText(): string | null {
    return this.joinerAnswerText;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  // ---- host lifecycle ---------------------------------------------------

  /** Become a session host. Inert until a joiner completes pairing. */
  startHost(): void {
    this.teardown('host restart');
    this.ticket = { sessionId: generateId(), pairingCode: generatePairingCode() };
    this.keys = deriveSessionKeys(this.ticket.sessionId, this.ticket.pairingCode);
    this.relay = this.makeRelay();
    this.phase = 'HOSTING';
    this.note('host session created');
    this.notify();
  }

  /** Host: mint one join offer (QR + copyable text) for one joiner. */
  async createJoinInvite(): Promise<void> {
    if (this.phase !== 'HOSTING' || this.ticket === null) return;
    const invite = await createHostInvite(this.ticket.sessionId, this.peerId);
    this.pendingInvites.set(invite.inviteId, invite);
    this.note(`invite ${short(invite.inviteId)} created`);
    invite
      .whenLinked()
      .then((link) => {
        this.pendingInvites.delete(invite.inviteId);
        this.registerPeer(link);
      })
      .catch((err: unknown) => {
        this.pendingInvites.delete(invite.inviteId);
        this.note(`invite ${short(invite.inviteId)} failed: ${describe(err)}`);
        invite.abort();
      })
      .finally(() => this.notify());
  }

  /** Host: feed a joiner's answer (scanned QR text or pasted blob). */
  async acceptJoinAnswer(answerText: string): Promise<void> {
    if (this.phase !== 'HOSTING') return;
    const parsed = parseSdpBlob(answerText.trim());
    if (!parsed.ok) {
      this.note(`answer refused: ${parsed.reason}`);
      this.phase = 'REFUSED';
      this.notify();
      return;
    }
    const invite = this.pendingInvites.get(parsed.blob.inviteId);
    if (!invite) {
      this.note('answer refused: no matching invite (may have timed out)');
      this.phase = 'REFUSED';
      this.notify();
      return;
    }
    // Duplicate pairing: an already-joined peer id is refused (spec §5).
    if (this.linksByPeer.has(parsed.blob.peerId)) {
      this.note('answer refused: peer already joined');
      this.phase = 'REFUSED';
      this.notify();
      return;
    }
    try {
      await invite.acceptAnswer(parsed.blob);
      this.note(`answer accepted from peer ${short(parsed.blob.peerId)}`);
    } catch (err: unknown) {
      this.pendingInvites.delete(invite.inviteId);
      invite.abort();
      this.note(`answer refused: ${describe(err)}`);
      this.phase = 'REFUSED';
    }
    this.notify();
  }

  // ---- joiner lifecycle -------------------------------------------------

  /** Joiner: show the pairing form. Nothing is connected yet — the mode is
   *  inert until a ticket is presented and accepted. */
  startJoin(): void {
    this.teardown('join restart');
    this.phase = 'PAIRING';
    this.notify();
  }

  /** Leave/end the session deliberately: everything closes and in-memory
   *  content is dropped (spec D7). */
  leave(): void {
    this.teardown('session left');
    this.notify();
  }

  /** Joiner: pair from a scanned QR payload OR a typed code — both land in
   *  the identical handshake (spec D2). Failure keeps the mode inert. */
  pair(input: { qrPayload?: string; typed?: { sessionId: string; code: string } }): void {
    this.teardown('pairing restart');
    const result = input.qrPayload !== undefined
      ? parsePairingInput(input.qrPayload)
      : parseTypedPairing(input.typed?.sessionId ?? '', input.typed?.code ?? '');
    if (!result.ok) {
      this.phase = 'REFUSED';
      this.note(`pairing refused: ${result.reason}`);
      this.notify();
      return;
    }
    this.ticket = result.ticket;
    this.keys = deriveSessionKeys(result.ticket.sessionId, result.ticket.pairingCode);
    this.phase = 'PAIRING';
    this.note('pairing accepted — waiting for host offer');
    this.notify();
  }

  /** Joiner: consume the host's offer blob (scanned QR or pasted text) and
   *  produce the answer blob the host needs. */
  async acceptHostOffer(offerText: string): Promise<void> {
    if (this.phase !== 'PAIRING' || this.ticket === null) return;
    const parsed = parseSdpBlob(offerText.trim());
    if (!parsed.ok) {
      this.note(`offer refused: ${parsed.reason}`);
      this.phase = 'REFUSED';
      this.notify();
      return;
    }
    if (parsed.blob.sessionId !== this.ticket.sessionId) {
      this.note('offer refused: session-mismatch');
      this.phase = 'REFUSED';
      this.notify();
      return;
    }
    this.phase = 'CONNECTING';
    this.hostPeerId = parsed.blob.peerId;
    this.note('offer accepted — answering');
    this.notify();
    try {
      const handshake = await joinWithOffer(parsed.blob, this.peerId);
      this.joinerHandshake = handshake;
      this.joinerAnswerText = handshake.answerText;
      this.note('answer ready — give it to the host');
      handshake
        .whenLinked()
        .then((link) => {
          this.joinerHandshake = null;
          this.registerPeer(link);
          this.phase = 'CONNECTED';
        })
        .catch((err: unknown) => {
          this.note(`connection failed: ${describe(err)}`);
          this.teardownToPairingScreen();
        });
    } catch (err: unknown) {
      this.note(`connection failed: ${describe(err)}`);
      this.teardownToPairingScreen();
    }
    this.notify();
  }

  // ---- sending ----------------------------------------------------------

  sendChat(text: string): void {
    this.submit('chat', { text });
  }

  sendQuick(code: string, note?: string): void {
    this.submit('quick', note ? { code, note } : { code });
  }

  /** The advisory label is applied here, not by callers, so a handoff can
   *  never leave this module unlabeled (spec D7). */
  sendHandoff(fields: Omit<HandoffShape, 'advisoryLabel'>): void {
    this.submit('handoff', { ...fields, advisoryLabel: ADVISORY_LABEL });
  }

  private submit(type: MeshEnvelope['type'], payload: MeshPayload): void {
    if (this.phase !== 'CONNECTED' || this.relay === null) return;
    try {
      const envelope = buildMeshEnvelope(this.peerId, type, payload);
      this.messages.push({ envelope, outbound: true });
      if (this.messages.length > MESSAGE_RING_CAPACITY) this.messages.shift();
      this.relay.submitLocally(envelope);
      this.notify();
    } catch (err) {
      // Validation failure on our own payload is a programming error; the
      // message is dropped rather than sent malformed.
      this.note(`outbound message dropped: ${describe(err)}`);
    }
  }

  // ---- wiring -----------------------------------------------------------

  private makeRelay(): MeshRelay {
    const relay = new MeshRelay(
      {
        sendTo: (peerId, content) => this.sendWire(peerId, content),
      },
      {
        onMessage: (envelope) => {
          this.messages.push({ envelope, outbound: false });
          if (this.messages.length > MESSAGE_RING_CAPACITY) this.messages.shift();
        },
        onAudit: (event) => this.note(event),
      },
    );
    return relay;
  }

  /** Register a freshly opened link, announce presence, and start the
   *  rebroadcast loop. Shared by host-join and peer-link paths. */
  private registerPeer(link: PeerLink): void {
    if (this.relay === null || this.keys === null) {
      link.close();
      return;
    }
    const existing = this.linksByPeer.get(link.peerId) ?? [];
    if (existing.length === 0) this.relay.addPeer(link.peerId);
    existing.push(link);
    this.linksByPeer.set(link.peerId, existing);

    link.onFrame = (raw) => this.onWireFrame(link.peerId, raw);
    link.onClose = () => this.onLinkClosed(link);

    this.note(`peer ${short(link.peerId)} linked`);
    if (this.phase !== 'CONNECTED') this.phase = 'CONNECTED';
    // Announce ourselves so every peer can build the full graph (spec D5).
    this.submitPresence('joined');
    this.startRebroadcastLoop();
    this.notify();
  }

  private onLinkClosed(link: PeerLink): void {
    const existing = this.linksByPeer.get(link.peerId);
    if (!existing) return;
    const rest = existing.filter((l) => l !== link);
    if (rest.length > 0) {
      this.linksByPeer.set(link.peerId, rest);
      return;
    }
    this.linksByPeer.delete(link.peerId);
    this.relay?.removePeer(link.peerId);
    this.note(`peer ${short(link.peerId)} left`);
    const wasHost = this.hostPeerId === link.peerId;
    if (this.getPeerIds().length === 0 || wasHost) {
      // Host leaves → session ends; joined peers return to the pairing
      // screen (spec §5).
      this.teardownToPairingScreen();
    }
    this.notify();
  }

  private onWireFrame(fromPeerId: string, raw: string): void {
    if (this.keys === null) return;
    let frame: unknown;
    try {
      frame = JSON.parse(raw);
    } catch {
      this.note(`dropped unreadable frame from ${short(fromPeerId)}`);
      return;
    }
    const plaintext = openFrame(this.keys, frame);
    if (plaintext === null) {
      this.note(`dropped frame (auth/decrypt failure) from ${short(fromPeerId)}`);
      return;
    }
    let msg: ChannelMessage;
    try {
      msg = JSON.parse(plaintext) as ChannelMessage;
    } catch {
      this.note(`dropped malformed plaintext from ${short(fromPeerId)}`);
      return;
    }
    switch (msg.kind) {
      case 'ack':
        this.relay?.onAck(fromPeerId, msg.ack);
        break;
      case 'msg': {
        const checked = validateMeshEnvelope(msg.envelope);
        if (!checked.ok) {
          // Unknown types and malformed payloads are dropped with an audit
          // note, never thrown (spec D4).
          this.note(`dropped message: ${checked.reason}`);
          return;
        }
        if (checked.envelope.type === 'presence') {
          this.learnPeer(checked.envelope.payload.peerId, fromPeerId);
        }
        this.relay?.onEnvelope(fromPeerId, checked.envelope);
        this.notify();
        break;
      }
      case 'link':
        this.onLinkFrame(fromPeerId, msg);
        break;
      default: {
        // Exhaustiveness guard: an unknown control kind is a drop, not a crash.
        this.note('dropped unknown control frame');
      }
    }
  }

  /** Joiner↔joiner link negotiation: forward frames addressed elsewhere,
   *  answer offers addressed to us, complete answers we initiated. */
  private async onLinkFrame(fromPeerId: string, frame: Extract<ChannelMessage, { kind: 'link' }>): Promise<void> {
    if (frame.target !== this.peerId) {
      this.sendWire(frame.target, frame); // relay through (typically via host)
      return;
    }
    if (frame.role === 'offer') {
      const parsed = parseSdpBlob(frame.blob);
      if (!parsed.ok || parsed.blob.role !== 'offer') {
        this.note(`link offer refused: ${parsed.ok ? 'wrong role' : parsed.reason}`);
        return;
      }
      try {
        const handshake = await joinWithOffer(parsed.blob, this.peerId);
        const answerBlob = withAnswerPeer(handshake.answerText, this.peerId);
        this.sendWire(fromPeerId, { kind: 'link', linkId: frame.linkId, target: parsed.blob.peerId, role: 'answer', blob: answerBlob });
        handshake
          .whenLinked()
          .then((link) => {
            // linkFromChannel already labeled the link with the offer
            // sender's peer id.
            this.registerPeer(link);
          })
          .catch(() => handshake.abort());
      } catch (err: unknown) {
        this.note(`link negotiation failed: ${describe(err)}`);
      }
      return;
    }
    // role === 'answer': complete a link we initiated.
    const initiator = [...this.pendingInvites.values()].find((invite) => invite.inviteId === frame.linkId);
    if (!initiator) {
      this.note('link answer refused: no matching invite');
      return;
    }
    const parsed = parseSdpBlob(frame.blob);
    if (!parsed.ok) {
      this.note(`link answer refused: ${parsed.reason}`);
      this.pendingInvites.delete(frame.linkId);
      initiator.abort();
      return;
    }
    try {
      await initiator.acceptAnswer(parsed.blob);
      this.pendingInvites.delete(frame.linkId);
    } catch (err: unknown) {
      this.pendingInvites.delete(frame.linkId);
      initiator.abort();
      this.note(`link answer refused: ${describe(err)}`);
    }
  }

  /** Presence told us about a peer we have no direct link to: open one,
   *  routing the negotiation through the peer we learned it from. */
  private learnPeer(newPeerId: string, viaPeerId: string): void {
    if (
      this.relay === null ||
      this.ticket === null ||
      newPeerId === this.peerId ||
      this.linksByPeer.has(newPeerId) ||
      this.linksByPeer.has(viaPeerId) === false
    ) {
      return;
    }
    this.initiatePeerLink(newPeerId);
  }

  private async initiatePeerLink(targetPeerId: string): Promise<void> {
    if (this.ticket === null) return;
    try {
      const invite = await createHostInvite(this.ticket.sessionId, this.peerId);
      this.pendingInvites.set(invite.inviteId, invite);
      // Route the offer through any open link (the host forwards).
      const route = this.firstOpenLink();
      if (route === null) {
        this.pendingInvites.delete(invite.inviteId);
        return;
      }
      this.sendWire(targetPeerId, {
        kind: 'link',
        linkId: invite.inviteId,
        target: targetPeerId,
        role: 'offer',
        blob: invite.offerText,
      });
      invite
        .whenLinked()
        .then((link) => {
          this.pendingInvites.delete(invite.inviteId);
          // The channel was opened by the answerer, whose answer blob
          // carried its own id, so the link is labeled with the target.
          this.registerPeer(link);
        })
        .catch((err: unknown) => {
          this.pendingInvites.delete(invite.inviteId);
          invite.abort();
          this.note(`peer link to ${short(targetPeerId)} failed: ${describe(err)}`);
        });
    } catch (err: unknown) {
      this.note(`peer link to ${short(targetPeerId)} failed: ${describe(err)}`);
    }
  }

  private firstOpenLink(): PeerLink | null {
    for (const links of this.linksByPeer.values()) {
      const open = links.find((l) => l.open);
      if (open) return open;
    }
    return null;
  }

  private submitPresence(status: 'joined' | 'left'): void {
    this.submit('presence', { peerId: this.peerId, status });
  }

  // ---- wire plumbing ----------------------------------------------------

  private sendWire(peerId: string, content: MeshEnvelope | { ack: string } | ChannelMessage): void {
    if (this.keys === null) return;
    const link = this.firstOpenLinkTo(peerId);
    if (link === null) {
      this.note(`no open link to ${short(peerId)} — frame dropped`);
      return;
    }
    const payload: ChannelMessage = isAckFrame(content)
      ? { kind: 'ack', ack: content.ack }
      : isChannelMessage(content)
        ? content
        : { kind: 'msg', envelope: content };
    const sealed = sealFrame(this.keys, JSON.stringify(payload));
    link.send(JSON.stringify(sealed));
  }

  private firstOpenLinkTo(peerId: string): PeerLink | null {
    return this.linksByPeer.get(peerId)?.find((l) => l.open) ?? null;
  }

  private startRebroadcastLoop(): void {
    if (this.rebroadcastTimer !== null) return;
    const timer = setInterval(() => {
      this.relay?.rebroadcastUnacked();
    }, REBROADCAST_INTERVAL_MS);
    // A browser interval has no unref; in Node (tests) unref so a live
    // session never keeps the process alive on its own.
    if (typeof (timer as { unref?: unknown }).unref === 'function') {
      (timer as { unref: () => void }).unref();
    }
    this.rebroadcastTimer = timer;
  }

  private teardownToPairingScreen(): void {
    // A joiner keeps its ticket and keys: the host left, so joined peers
    // return to the pairing screen (spec §5) rather than the landing.
    const keepTicket = this.ticket;
    const keepKeys = this.keys;
    const wasJoiner = this.hostPeerId !== null;
    this.teardown('session ended');
    if (wasJoiner && keepTicket !== null && keepKeys !== null) {
      this.ticket = keepTicket;
      this.keys = keepKeys;
      this.phase = 'PAIRING';
      this.note('host left — returning to the pairing screen');
    }
  }

  private teardown(reason: string): void {
    this.note(reason);
    for (const links of this.linksByPeer.values()) {
      for (const link of links) link.close();
    }
    this.linksByPeer.clear();
    for (const invite of this.pendingInvites.values()) invite.abort();
    this.pendingInvites.clear();
    this.joinerHandshake?.abort();
    this.joinerHandshake = null;
    this.joinerAnswerText = null;
    this.hostPeerId = null;
    if (this.rebroadcastTimer !== null) {
      clearInterval(this.rebroadcastTimer);
      this.rebroadcastTimer = null;
    }
    // In-memory only (spec D7): message content never survives a teardown.
    this.messages.length = 0;
    // Keep ticket null on full teardown: the UI returns to the landing or
    // pairing screen with no live session state.
    this.ticket = null;
    this.keys = null;
    this.relay = null;
    this.phase = 'IDLE';
  }

  private note(event: string): void {
    this.audit.push({ ts: Date.now(), event });
    if (this.audit.length > AUDIT_RING_CAPACITY) this.audit.shift();
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

// ---- helpers --------------------------------------------------------------

interface JoinerHandshakeLike {
  answerText: string;
  whenLinked(): Promise<PeerLink>;
  abort(): void;
}

function isChannelMessage(value: unknown): value is ChannelMessage {
  return (
    typeof value === 'object' && value !== null && 'kind' in value &&
    ['msg', 'ack', 'link'].includes((value as { kind: unknown }).kind as string)
  );
}

/** The joiner's answer blob text with its own peer id substituted in. */
function withAnswerPeer(answerText: string, peerId: string): string {
  try {
    const blob = JSON.parse(answerText) as Record<string, unknown>;
    blob.peerId = peerId;
    return JSON.stringify(blob);
  } catch {
    return answerText;
  }
}

function short(id: string): string {
  return id.slice(0, 8);
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
