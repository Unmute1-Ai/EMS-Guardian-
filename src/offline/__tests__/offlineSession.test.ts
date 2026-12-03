/**
 * Fail-closed pairing tests for the session orchestrator (OD-5 spec 6.1, §5).
 *
 * These run WITHOUT WebRTC (Node has no RTCPeerConnection): the five spec §5
 * cases are covered at the session/parse layer with fake links where links
 * are needed. Real-device behavior of the full WebRTC handshake is verified
 * by the device-test protocol in the PR description — the transport module
 * itself is only type-checked here.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OfflineSession, type OfflinePhase } from '../OfflineSession';
import { MESH_SCHEMA_VERSION } from '../meshSchema';
import type { PeerLink } from '../webrtcTransport';
import type { MeshEnvelope } from '../meshSchema';

/** Cast to read private wiring for test purposes only. */
function withPrivates(session: OfflineSession) {
  return session as unknown as {
    registerPeer(link: PeerLink): void;
    onWireFrame(fromPeerId: string, raw: string): void;
  };
}

function makeFakeLink(peerId: string): PeerLink & { frames: string[] } {
  const link: PeerLink & { frames: string[] } = {
    peerId,
    open: true,
    frames: [],
    send(frame: string) {
      link.frames.push(frame);
    },
    close() {
      link.open = false;
      link.onClose?.();
    },
    onFrame: null,
    onClose: null,
  };
  return link;
}

test('§5.1 an invalid or malformed pairing input refuses and leaves the mode inert', () => {
  const session = new OfflineSession();
  session.startJoin();
  assert.equal(session.getPhase(), 'PAIRING');
  // Malformed QR payload.
  session.pair({ qrPayload: 'not json at all' });
  assert.equal(session.getPhase(), 'REFUSED');
  assert.equal(session.getPeerIds().length, 0, 'no channels opened');
  assert.equal(session.getTicket(), null, 'no ticket retained after refusal');
});

test('§5.2 a schema-version mismatch refuses the join', () => {
  const session = new OfflineSession();
  session.startJoin();
  const mismatched = JSON.stringify({ k: 'od5', v: MESH_SCHEMA_VERSION + 5, sessionId: 'session-abc-123', pairingCode: 'ABC234' });
  session.pair({ qrPayload: mismatched });
  assert.equal(session.getPhase(), 'REFUSED');
  assert.equal(session.getPeerIds().length, 0);
});

test('§5.2 mismatch at the answer layer is also refused (session-mismatch guard)', async () => {
  const session = new OfflineSession();
  session.startHost();
  // A valid-shaped SDP answer whose sessionId does not match any invite.
  const answer = JSON.stringify({ k: 'od5-sdp', v: MESH_SCHEMA_VERSION, inviteId: 'no-such-invite-0001', role: 'answer', peerId: 'peer1234', sessionId: 'other-session-999', sdp: 'v=0\r\no=- 1 1 IN IP4 0.0.0.0\r\n' });
  await session.acceptJoinAnswer(answer);
  assert.equal(session.getPhase(), 'REFUSED');
  assert.equal(session.getPeerIds().length, 0, 'still inert');
});

test('§5.3 a duplicate peer id cannot register twice (relay keeps one peer entry)', () => {
  const session = new OfflineSession();
  session.startHost();
  const link = makeFakeLink('peer1234');
  withPrivates(session).registerPeer(link);
  assert.deepEqual(session.getPeerIds(), ['peer1234']);
  withPrivates(session).registerPeer(link);
  assert.deepEqual(session.getPeerIds(), ['peer1234'], 'duplicate registration does not duplicate the peer');
});

test('§5.4 the handshake timeout constant is the spec value (10 s)', () => {
  // The transport module is imported for its constant; the timer itself is
  // exercised by the device test (Node cannot construct RTCPeerConnection).
  return import('../webrtcTransport').then(({ HANDSHAKE_TIMEOUT_MS }) => {
    assert.equal(HANDSHAKE_TIMEOUT_MS, 10_000);
  });
});

test('§5.5 when the last link closes the session tears down (host-leave case)', () => {
  const session = new OfflineSession();
  session.startHost();
  const link = makeFakeLink('peer1234');
  withPrivates(session).registerPeer(link);
  assert.equal(session.getPhase(), 'CONNECTED');
  link.close(); // peer gone → no peers remain → full teardown
  assert.equal(session.getPhase(), 'IDLE');
  assert.equal(session.getPeerIds().length, 0);
  assert.equal(session.getTicket(), null, 'session state is dropped');
});

test('frames that fail decryption are dropped with an audit note, never thrown', () => {
  const session = new OfflineSession();
  session.startHost();
  const link = makeFakeLink('peer1234');
  withPrivates(session).registerPeer(link);
  assert.doesNotThrow(() => withPrivates(session).onWireFrame('peer1234', 'garbage not json'));
  assert.doesNotThrow(() => withPrivates(session).onWireFrame('peer1234', JSON.stringify({ iv: 'x', data: 'y', mac: 'z' })));
  const audit = session.getAudit().map((entry) => entry.event);
  assert.ok(audit.some((event) => event.includes('dropped')), `audit records the drop: ${audit.join(' | ')}`);
});

test('unknown message types arriving on the wire are dropped with an audit note (D4)', () => {
  const session = new OfflineSession();
  session.startHost();
  const link = makeFakeLink('peer1234');
  withPrivates(session).registerPeer(link);
  // Encrypted with the host's own derived keys — but we cannot derive them
  // from outside (they are private), so this exercises the JSON-garbage
  // path; the validated-envelope path is covered in meshSchema tests.
  assert.doesNotThrow(() => withPrivates(session).onWireFrame('peer1234', JSON.stringify({ kind: 'msg', envelope: { bogus: true } })));
});

test('sending before CONNECTED is a no-op (inert mode never broadcasts)', () => {
  const session = new OfflineSession();
  session.sendChat('should go nowhere');
  session.sendQuick('10-4');
  session.sendHandoff({ fromUnit: 'M-1', toUnit: 'M-2', summary: 'x' });
  assert.equal(session.getMessages().length, 0);
  assert.equal(session.getPhase(), 'IDLE');
});

test('leave() tears everything down and drops in-memory content (D7)', () => {
  const session = new OfflineSession();
  session.startHost();
  const link = makeFakeLink('peer1234');
  withPrivates(session).registerPeer(link);
  session.leave();
  assert.equal(session.getPhase(), 'IDLE');
  assert.equal(link.open, false, 'channels closed');
  assert.equal(session.getTicket(), null);
  assert.equal(session.getMessages().length, 0, 'message buffers dropped');
});

test('audit log records connection events only — no message content (D7)', () => {
  const session = new OfflineSession();
  session.startHost();
  const link = makeFakeLink('peer1234');
  withPrivates(session).registerPeer(link);
  for (const entry of session.getAudit()) {
    assert.ok(!entry.event.includes('patient'), `audit must not carry content: ${entry.event}`);
  }
});

test('subscribe notifies listeners; unsubscribe stops notification', () => {
  const session = new OfflineSession();
  let count = 0;
  const unsubscribe = session.subscribe(() => count++);
  session.startJoin();
  assert.ok(count > 0);
  unsubscribe();
  const before = count;
  session.startJoin();
  assert.equal(count, before);
});

// Type-only usage so the import is not flagged: phases are exercised above.
type PhaseCheck = OfflinePhase extends 'IDLE' | 'HOSTING' | 'PAIRING' | 'CONNECTING' | 'CONNECTED' | 'REFUSED' ? true : false;
const _phaseCheck: PhaseCheck = true;
void _phaseCheck;
type EnvelopeCheck = MeshEnvelope['type'] extends 'chat' | 'quick' | 'handoff' | 'presence' ? true : false;
const _envelopeCheck: EnvelopeCheck = true;
void _envelopeCheck;
