/**
 * Relay for the offline channel (OD-5 spec D5).
 *
 * Transport-agnostic: peers are addressed by id and messages move through an
 * injected sender interface, so the dedup/rebroadcast logic is unit-testable
 * without WebRTC. The WebRTC adapter (webrtcTransport.ts) and the fake peers
 * in tests both implement the same `MeshTransport` surface.
 *
 * Semantics (spec D5, full peer graph with dedup rebroadcast):
 * - A locally originated message is sent to every connected peer.
 * - A message received from a peer is delivered locally once (dedup by
 *   msgId), then forwarded to every OTHER connected peer — so a message
 *   still reaches peers behind a dropped direct link via a third peer.
 * - Each unacknowledged send is rebroadcast on a bounded retry loop
 *   (`rebroadcastUnacked`), and an ACK retires the message for that peer.
 */

import type { MeshEnvelope } from './meshSchema';

/** One connected peer's send path. Implementations serialize/encrypt at this
 *  boundary; the relay only sees envelopes. */
export interface MeshTransport {
  sendTo(peerId: string, envelope: MeshEnvelope | AckFrame): void;
}

export interface AckFrame {
  ack: string; // msgId being acknowledged
}

export function isAckFrame(value: unknown): value is AckFrame {
  return (
    typeof value === 'object' && value !== null &&
    typeof (value as AckFrame).ack === 'string' && !('kind' in (value as object))
  );
}

export interface RelayCallbacks {
  /** Called exactly once per msgId, for locally originated and remotely
   *  received messages alike. */
  onMessage(envelope: MeshEnvelope): void;
  /** Connection-event audit notes (no message content — spec D7). */
  onAudit(event: string): void;
}

export interface RelayOptions {
  /** Bounds the resend loop; a peer that never ACKs keeps the message
   *  queued until this count is exhausted. */
  maxRebroadcasts?: number;
  /** Bounds the seen-set so a long session cannot grow without limit. */
  seenCapacity?: number;
}

const DEFAULT_MAX_REBROADCASTS = 5;
const DEFAULT_SEEN_CAPACITY = 500;

export class MeshRelay {
  private readonly peers = new Set<string>();
  private readonly seen = new Map<string, MeshEnvelope>(); // msgId → envelope
  /** msgId → peer ids that have not ACKed it. */
  private readonly unacked = new Map<string, Set<string>>();
  /** msgId → rebroadcast count. */
  private readonly rebroadcasts = new Map<string, number>();
  private readonly maxRebroadcasts: number;
  private readonly seenCapacity: number;

  constructor(
    private readonly transport: MeshTransport,
    private readonly callbacks: RelayCallbacks,
    options: RelayOptions = {},
  ) {
    this.maxRebroadcasts = options.maxRebroadcasts ?? DEFAULT_MAX_REBROADCASTS;
    this.seenCapacity = options.seenCapacity ?? DEFAULT_SEEN_CAPACITY;
  }

  get peerIds(): string[] {
    return [...this.peers];
  }

  get pendingCount(): number {
    return this.unacked.size;
  }

  addPeer(peerId: string): void {
    this.peers.add(peerId);
  }

  removePeer(peerId: string): void {
    this.peers.delete(peerId);
    for (const [msgId, waiting] of this.unacked) {
      waiting.delete(peerId);
      if (waiting.size === 0) this.unacked.delete(msgId);
    }
  }

  /** A locally originated, already-validated envelope. */
  submitLocally(envelope: MeshEnvelope): void {
    if (this.seen.has(envelope.msgId)) return;
    this.remember(envelope);
    this.fanOut(envelope, null);
  }

  /** A validated envelope arriving from a connected peer. Returns true when
   *  it was new (delivered + forwarded); false for duplicates. */
  onEnvelope(fromPeerId: string, envelope: MeshEnvelope): boolean {
    if (this.seen.has(envelope.msgId)) {
      // Duplicate: acknowledge so the sender stops rebroadcasting to us.
      this.transport.sendTo(fromPeerId, { ack: envelope.msgId });
      return false;
    }
    this.remember(envelope);
    this.callbacks.onMessage(envelope);
    this.fanOut(envelope, fromPeerId);
    return true;
  }

  /** Peer acknowledged a message we sent. */
  onAck(peerId: string, msgId: string): void {
    const waiting = this.unacked.get(msgId);
    if (!waiting) return;
    waiting.delete(peerId);
    if (waiting.size === 0) this.unacked.delete(msgId);
  }

  /** Resend every unacknowledged message to the peers that have not ACKed
   *  it, up to the retry bound. Driven by a timer in the session layer. */
  rebroadcastUnacked(): void {
    for (const [msgId, waiting] of this.unacked) {
      const envelope = this.seen.get(msgId);
      if (!envelope) {
        this.unacked.delete(msgId);
        continue;
      }
      const count = (this.rebroadcasts.get(msgId) ?? 0) + 1;
      if (count > this.maxRebroadcasts) {
        this.unacked.delete(msgId);
        this.rebroadcasts.delete(msgId);
        this.callbacks.onAudit(`relay: giving up on msg ${msgId.slice(0, 8)} after ${this.maxRebroadcasts} rebroadcasts`);
        continue;
      }
      this.rebroadcasts.set(msgId, count);
      for (const peerId of waiting) this.transport.sendTo(peerId, envelope);
    }
  }

  private fanOut(envelope: MeshEnvelope, exceptPeerId: string | null): void {
    const targets = [...this.peers].filter((id) => id !== exceptPeerId);
    if (targets.length === 0) {
      this.unacked.delete(envelope.msgId);
      return;
    }
    this.unacked.set(envelope.msgId, new Set(targets));
    this.rebroadcasts.set(envelope.msgId, 0);
    for (const peerId of targets) this.transport.sendTo(peerId, envelope);
  }

  private remember(envelope: MeshEnvelope): void {
    // FIFO eviction past capacity: old message ids stop deduplicating, which
    // is safe — worst case a peer re-delivers a very old message once.
    if (this.seen.size >= this.seenCapacity) {
      const oldest = this.seen.keys().next().value;
      if (oldest !== undefined) {
        this.seen.delete(oldest);
        this.unacked.delete(oldest);
        this.rebroadcasts.delete(oldest);
      }
    }
    this.seen.set(envelope.msgId, envelope);
  }
}
