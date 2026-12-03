/**
 * WebRTC transport for the offline channel (OD-5 spec D5, D6).
 *
 * No signaling server exists: SDP offers/answers travel out-of-band (QR,
 * copy-paste, or relayed over already-open data channels — see
 * OfflineSession's link negotiation). Every descriptor is a validated,
 * versioned SdpBlob; ICE uses host candidates only (no STUN/TURN — there is
 * no internet on the hotspot).
 *
 * This module is the only place that touches RTCPeerConnection. It is
 * exercised in the sandbox only through type-checking and happy-path
 * construction; real connectivity is verified by the device test protocol
 * in the PR description.
 */

import { z } from 'zod';
import { MESH_SCHEMA_VERSION } from './meshSchema';

export const DATA_CHANNEL_LABEL = 'od5-data';

/** 10 s — the spec's handshake timeout. Any handshake step that exceeds it
 *  tears the session down (spec §5). */
export const HANDSHAKE_TIMEOUT_MS = 10_000;

/** SDP descriptors that may leave the app (QR / paste / relay frames). */
export interface SdpBlob {
  k: 'od5-sdp';
  v: number;
  inviteId: string;
  role: 'offer' | 'answer';
  /** Sender's peer id (the joiner's id only becomes known to the host via
   *  its answer blob). */
  peerId: string;
  sessionId: string;
  sdp: string;
}

export type SdpParseResult =
  | { ok: true; blob: SdpBlob }
  | { ok: false; reason: 'malformed' | 'version-mismatch' };

const sdpBlobSchema = z.object({
  k: z.literal('od5-sdp'),
  v: z.number(),
  inviteId: z.string().min(4).max(64),
  role: z.enum(['offer', 'answer']),
  peerId: z.string().min(4).max(64),
  sessionId: z.string().min(4).max(64),
  sdp: z.string().min(20).max(20_000),
});

export function createSdpBlob(fields: Omit<SdpBlob, 'k' | 'v'>): string {
  return JSON.stringify({ k: 'od5-sdp', v: MESH_SCHEMA_VERSION, ...fields });
}

/** Fail-closed parse of an untrusted descriptor string. */
export function parseSdpBlob(text: string): SdpParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  const parsed = sdpBlobSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: 'malformed' };
  if (parsed.data.v !== MESH_SCHEMA_VERSION) return { ok: false, reason: 'version-mismatch' };
  return { ok: true, blob: parsed.data };
}

/** A bidirectional encrypted-frame pipe to one peer. The session seals/opens
 *  frames; the link only moves opaque strings. */
export interface PeerLink {
  readonly peerId: string;
  open: boolean;
  send(frame: string): void;
  close(): void;
  onFrame: ((frame: string) => void) | null;
  onClose: (() => void) | null;
}

/** Wrap an open RTCDataChannel as a PeerLink. */
export function linkFromChannel(peerId: string, channel: RTCDataChannel): PeerLink {
  const link: PeerLink = {
    peerId,
    open: false,
    send(frame: string) {
      if (!link.open) return;
      channel.send(frame);
    },
    close() {
      try {
        channel.close();
      } catch {
        // Already closed — closing twice is harmless.
      }
    },
    onFrame: null,
    onClose: null,
  };
  channel.onopen = () => {
    link.open = true;
  };
  channel.onmessage = (event) => {
    if (typeof event.data === 'string') link.onFrame?.(event.data);
  };
  channel.onclose = () => {
    link.open = false;
    link.onClose?.();
  };
  channel.onerror = () => {
    link.open = false;
    link.onClose?.();
  };
  return link;
}

/** Resolve when ICE gathering finishes (bounded — offline gathers host
 *  candidates almost immediately; the bound just prevents a hang). */
function gatherIce(pc: RTCPeerConnection): Promise<void> {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') {
      resolve();
      return;
    }
    const timer = setTimeout(done, 3000);
    function check() {
      if (pc.iceGatheringState === 'complete') done();
    }
    function done() {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    }
    pc.addEventListener('icegatheringstatechange', check);
  });
}

/** Offline peers: host candidates only. No STUN/TURN — the hotspot has no
 *  internet, and adding reflexive relays would contradict the topology. */
function peerConnectionConfig(): RTCConfiguration {
  return { iceServers: [] };
}

/** Host side of one join: an offer to display, and the answer sink. */
export interface HostInvite {
  inviteId: string;
  joinerPeerId: string | null;
  offerText: string;
  /** Feed the joiner's answer blob (parsed by the caller). Rejects on
   *  duplicate pairing or version/session mismatch. */
  acceptAnswer(answer: SdpBlob): Promise<void>;
  /** Resolves once the joiner's data channel is open; the PeerLink is then
   *  available as `link`. */
  whenLinked(): Promise<PeerLink>;
  abort(): void;
}

export async function createHostInvite(sessionId: string, hostPeerId: string): Promise<HostInvite> {
  const inviteId = crypto.randomUUID().replace(/-/g, '');
  const pc = new RTCPeerConnection(peerConnectionConfig());
  const channel = pc.createDataChannel(DATA_CHANNEL_LABEL, { ordered: true });
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await gatherIce(pc);
  const offerText = createSdpBlob({
    inviteId,
    role: 'offer',
    peerId: hostPeerId,
    sessionId,
    sdp: pc.localDescription?.sdp ?? offer.sdp ?? '',
  });

  let link: PeerLink | null = null;
  const linkReady = new Promise<PeerLink>((resolve, reject) => {
    channel.onopen = () => resolve(linkFromChannel(joinerId(), channel));
    pc.addEventListener('iceconnectionstatechange', () => {
      if (pc.iceConnectionState === 'failed') reject(new Error('ice-failed'));
    });
    setTimeout(() => reject(new Error('handshake-timeout')), HANDSHAKE_TIMEOUT_MS);
  });
  let joinerIdValue: string | null = null;
  function joinerId(): string {
    if (joinerIdValue === null) throw new Error('offline: joiner id not yet known');
    return joinerIdValue;
  }

  return {
    inviteId,
    get joinerPeerId() {
      return joinerIdValue;
    },
    offerText,
    async acceptAnswer(answer: SdpBlob): Promise<void> {
      if (answer.inviteId !== inviteId) throw new Error('invite-mismatch');
      if (answer.sessionId !== sessionId) throw new Error('session-mismatch');
      if (answer.role !== 'answer') throw new Error('malformed');
      // Duplicate pairing: this joiner is already connected (spec §5).
      if (joinerIdValue !== null) throw new Error('duplicate-peer');
      joinerIdValue = answer.peerId;
      await pc.setRemoteDescription({ type: 'answer', sdp: answer.sdp });
    },
    whenLinked(): Promise<PeerLink> {
      return linkReady;
    },
    abort(): void {
      try {
        pc.close();
      } catch {
        // Closing twice is harmless.
      }
    },
  };
}

/** Joiner side: consume the host's offer, produce the answer blob. */
export interface JoinerHandshake {
  answerText: string;
  whenLinked(): Promise<PeerLink>;
  abort(): void;
}

export async function joinWithOffer(offer: SdpBlob, ownPeerId: string): Promise<JoinerHandshake> {
  if (offer.role !== 'offer') throw new Error('malformed');
  const pc = new RTCPeerConnection(peerConnectionConfig());
  let link: PeerLink | null = null;
  const linkReady = new Promise<PeerLink>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('handshake-timeout'));
    }, HANDSHAKE_TIMEOUT_MS);
    const cleanup = () => clearTimeout(timer);
    pc.ondatachannel = (event) => {
      const channel = event.channel;
      channel.onopen = () => {
        cleanup();
        link = linkFromChannel(offer.peerId, channel);
        resolve(link);
      };
    };
    pc.addEventListener('iceconnectionstatechange', () => {
      if (pc.iceConnectionState === 'failed') {
        cleanup();
        reject(new Error('ice-failed'));
      }
    });
  });

  await pc.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  await gatherIce(pc);
  const answerText = createSdpBlob({
    inviteId: offer.inviteId,
    role: 'answer',
    peerId: ownPeerId,
    sessionId: offer.sessionId,
    sdp: pc.localDescription?.sdp ?? answer.sdp ?? '',
  });

  return {
    answerText,
    whenLinked: () => linkReady,
    abort: () => {
      try {
        pc.close();
      } catch {
        // Closing twice is harmless.
      }
    },
  };
}
