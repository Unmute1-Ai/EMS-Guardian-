/**
 * Tests for the dedup/rebroadcast relay (OD-5 spec 6.1, D5). The relay is
 * transport-agnostic: these tests drive it through a fake sender, so the
 * msgId-dedup and rebroadcast semantics are verified without WebRTC.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MeshRelay, type AckFrame } from '../relay';
import { buildMeshEnvelope, type MeshEnvelope } from '../meshSchema';

const ORIGIN = 'origin1234';

function chat(text: string): MeshEnvelope {
  return buildMeshEnvelope(ORIGIN, 'chat', { text });
}

/** Records everything the relay hands to the transport, keyed by peer. */
class FakeTransport {
  readonly sent: Array<{ to: string; content: MeshEnvelope | AckFrame }> = [];
  sendTo(peerId: string, content: MeshEnvelope | AckFrame): void {
    this.sent.push({ to: peerId, content });
  }
  envelopesTo(peerId: string): MeshEnvelope[] {
    return this.sent
      .filter((s) => s.to === peerId && !('ack' in s.content))
      .map((s) => s.content as MeshEnvelope);
  }
  acksTo(peerId: string): string[] {
    return this.sent.filter((s) => s.to === peerId && 'ack' in s.content).map((s) => (s.content as AckFrame).ack);
  }
}

function makeRelay(peers: string[]) {
  const transport = new FakeTransport();
  const delivered: MeshEnvelope[] = [];
  const audit: string[] = [];
  const relay = new MeshRelay(
    transport,
    {
      onMessage: (envelope) => delivered.push(envelope),
      onAudit: (event) => audit.push(event),
    },
    { maxRebroadcasts: 2 },
  );
  for (const peerId of peers) relay.addPeer(peerId);
  return { relay, transport, delivered, audit };
}

test('a locally originated message fans out to every connected peer', () => {
  const { relay, transport, delivered } = makeRelay(['A', 'B', 'C']);
  const envelope = chat('all units');
  relay.submitLocally(envelope);
  assert.equal(delivered.length, 0, 'own message is not re-delivered locally');
  assert.deepEqual(transport.envelopesTo('A').map((e) => e.msgId), [envelope.msgId]);
  assert.deepEqual(transport.envelopesTo('B').map((e) => e.msgId), [envelope.msgId]);
  assert.deepEqual(transport.envelopesTo('C').map((e) => e.msgId), [envelope.msgId]);
});

test('a received message is delivered once and forwarded to the OTHER peers, not back', () => {
  const { relay, transport, delivered } = makeRelay(['A', 'B', 'C']);
  const envelope = chat('from A');
  relay.onEnvelope('A', envelope);
  assert.equal(delivered.length, 1);
  assert.deepEqual(transport.envelopesTo('B'), [envelope]);
  assert.deepEqual(transport.envelopesTo('C'), [envelope]);
  assert.equal(transport.envelopesTo('A').length, 0, 'never echoed back to the sender');
});

test('duplicate msgId is delivered exactly once per peer and ACKed back', () => {
  const { relay, transport, delivered } = makeRelay(['A', 'B']);
  const envelope = chat('once only');
  assert.equal(relay.onEnvelope('A', envelope), true);
  assert.equal(relay.onEnvelope('A', envelope), false, 'duplicate is not re-delivered');
  assert.equal(relay.onEnvelope('B', envelope), false, 'duplicate via another peer is also deduped');
  assert.equal(delivered.length, 1, 'delivered exactly once');
  assert.deepEqual(transport.acksTo('A'), [envelope.msgId], 'A is ACKed for its duplicate');
  assert.deepEqual(transport.acksTo('B'), [envelope.msgId], 'B is ACKed for its duplicate');
});

test('rebroadcast resends unacknowledged messages to the peers that have not ACKed', () => {
  const { relay, transport } = makeRelay(['A', 'B']);
  const envelope = chat('reliable');
  relay.submitLocally(envelope);
  const firstSends = transport.envelopesTo('A').length;
  assert.equal(firstSends, 1);
  relay.rebroadcastUnacked();
  assert.equal(transport.envelopesTo('A').length, 2, 'resent to un-ACKed A');
  assert.equal(transport.envelopesTo('B').length, 2, 'resent to un-ACKed B');
  relay.onAck('A', envelope.msgId);
  relay.rebroadcastUnacked();
  assert.equal(transport.envelopesTo('A').length, 2, 'ACK retires the message for A');
  assert.equal(transport.envelopesTo('B').length, 3, 'B still gets resends');
});

test('rebroadcast gives up after the retry bound and notes it in the audit', () => {
  const { relay, transport, audit } = makeRelay(['A']);
  const envelope = chat('black hole');
  relay.submitLocally(envelope);
  relay.rebroadcastUnacked(); // 1
  relay.rebroadcastUnacked(); // 2 (max)
  const afterMax = transport.envelopesTo('A').length;
  relay.rebroadcastUnacked(); // over the bound
  assert.equal(transport.envelopesTo('A').length, afterMax, 'no further resends');
  assert.ok(audit.some((event) => event.includes('giving up on msg')), 'audit notes the give-up');
});

test('removing a peer retires its pending ACKs', () => {
  const { relay, transport } = makeRelay(['A', 'B']);
  const envelope = chat('bye A');
  relay.submitLocally(envelope);
  relay.removePeer('A');
  relay.rebroadcastUnacked();
  assert.equal(transport.envelopesTo('A').length, 1, 'nothing sent to the removed peer');
  assert.equal(transport.envelopesTo('B').length, 2);
});
