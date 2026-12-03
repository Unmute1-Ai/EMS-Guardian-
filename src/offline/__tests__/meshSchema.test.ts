/**
 * Tests for the versioned mesh envelope schema (OD-5 spec 6.1, D4).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildMeshEnvelope,
  validateMeshEnvelope,
  MESH_SCHEMA_VERSION,
  MESH_TTL_MS,
  type MeshEnvelope,
} from '../meshSchema';
import { ADVISORY_LABEL } from '../../lib/advisoryLabel';
import { STANDARD_10_CODES } from '../../constants/emsData';

const ORIGIN = 'origin1234';

test('buildMeshEnvelope produces a versioned envelope that validates', () => {
  const envelope = buildMeshEnvelope(ORIGIN, 'chat', { text: 'copy that' });
  assert.equal(envelope.v, MESH_SCHEMA_VERSION);
  assert.equal(envelope.originId, ORIGIN);
  assert.equal(envelope.type, 'chat');
  const checked = validateMeshEnvelope(envelope);
  assert.ok(checked.ok, `expected valid, got ${checked.ok ? '' : checked.reason}`);
});

test('schema validates chat, quick, handoff, and presence payloads', () => {
  const chat = buildMeshEnvelope(ORIGIN, 'chat', { text: 'status' });
  const quick = buildMeshEnvelope(ORIGIN, 'quick', { code: STANDARD_10_CODES[0]!.code });
  const handoff = buildMeshEnvelope(ORIGIN, 'handoff', {
    fromUnit: 'M-1',
    toUnit: 'M-2',
    summary: 'transfer of care complete',
    advisoryLabel: ADVISORY_LABEL,
  });
  const presence = buildMeshEnvelope(ORIGIN, 'presence', { peerId: 'peer1234', status: 'joined' });
  for (const envelope of [chat, quick, handoff, presence]) {
    const checked = validateMeshEnvelope(envelope);
    assert.ok(checked.ok, `${envelope.type}: ${checked.ok ? '' : checked.reason}`);
  }
});

test('unknown message types are rejected with a drop reason, never thrown', () => {
  const raw = { v: MESH_SCHEMA_VERSION, msgId: crypto.randomUUID(), originId: ORIGIN, ts: Date.now(), type: 'video', payload: {} };
  const checked = validateMeshEnvelope(raw);
  assert.equal(checked.ok, false);
  assert.ok(!checked.ok && checked.reason.startsWith('unknown-type: video'));
});

test('wrong schema version is rejected (version mismatch refuses, does not mis-parse)', () => {
  const envelope = buildMeshEnvelope(ORIGIN, 'chat', { text: 'hello' });
  const mutated = { ...envelope, v: MESH_SCHEMA_VERSION + 1 };
  const checked = validateMeshEnvelope(mutated);
  assert.equal(checked.ok, false);
});

test('expired envelopes are rejected by TTL', () => {
  const envelope = buildMeshEnvelope(ORIGIN, 'chat', { text: 'stale' });
  const stale = { ...envelope, ts: Date.now() - MESH_TTL_MS - 1 };
  const checked = validateMeshEnvelope(stale);
  assert.equal(checked.ok, false);
  assert.ok(!checked.ok && checked.reason === 'envelope-expired');
});

test('quick payload with an unknown 10-code is rejected', () => {
  const raw = { v: MESH_SCHEMA_VERSION, msgId: crypto.randomUUID(), originId: ORIGIN, ts: Date.now(), type: 'quick', payload: { code: '10-9999' } };
  const checked = validateMeshEnvelope(raw);
  assert.equal(checked.ok, false);
  assert.ok(!checked.ok && checked.reason.startsWith('payload-invalid (quick)'));
});

test('handoff payload without the verbatim advisory label is rejected', () => {
  const raw = { v: MESH_SCHEMA_VERSION, msgId: crypto.randomUUID(), originId: ORIGIN, ts: Date.now(), type: 'handoff', payload: { fromUnit: 'M-1', toUnit: 'M-2', summary: 'x', advisoryLabel: 'SOME OTHER LABEL' } };
  const checked = validateMeshEnvelope(raw);
  assert.equal(checked.ok, false);
});

test('garbage input is rejected without throwing', () => {
  for (const garbage of [null, undefined, 42, 'string', {}, { type: 'chat' }]) {
    const checked = validateMeshEnvelope(garbage);
    assert.equal(checked.ok, false, `expected rejection for ${JSON.stringify(garbage)}`);
  }
});

test('buildMeshEnvelope throws only for locally-built invalid payloads (programmer error)', () => {
  assert.throws(() => buildMeshEnvelope(ORIGIN, 'quick', { code: 'NOPE' }));
});
