/**
 * Tests for pairing-derived session crypto (OD-5 spec 6.1, D6).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveSessionKeys, openFrame, sealFrame } from '../sessionCrypto';

const SESSION = 'session-abc-123';
const CODE = 'ABC234'; // from the unambiguous alphabet (no 0/O, 1/I/L)

test('keys derived at pairing round-trip a sealed frame', () => {
  const keys = deriveSessionKeys(SESSION, CODE);
  const plaintext = JSON.stringify({ hello: 'unit 12', n: 42 });
  const frame = sealFrame(keys, plaintext);
  const opened = openFrame(keys, frame);
  assert.equal(opened, plaintext);
});

test('each frame uses a fresh IV (identical plaintexts produce different ciphertext)', () => {
  const keys = deriveSessionKeys(SESSION, CODE);
  const a = sealFrame(keys, 'same');
  const b = sealFrame(keys, 'same');
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.data, b.data);
});

test('keys derived from a different session or code cannot open the frame', () => {
  const keys = deriveSessionKeys(SESSION, CODE);
  const otherKeys = deriveSessionKeys('other-session-456', CODE);
  const frame = sealFrame(keys, 'secret');
  assert.equal(openFrame(otherKeys, frame), null, 'wrong session must not decrypt');
  const keysOtherCode = deriveSessionKeys(SESSION, 'XYZ789');
  assert.equal(openFrame(keysOtherCode, frame), null, 'wrong code must not decrypt');
});

test('tampered ciphertext or MAC fails closed (null, never plaintext)', () => {
  const keys = deriveSessionKeys(SESSION, CODE);
  const frame = sealFrame(keys, 'do not tamper');
  assert.equal(openFrame(keys, { ...frame, data: frame.data.slice(0, -4) + 'AAAA' }), null);
  assert.equal(openFrame(keys, { ...frame, mac: 'AAAA' + frame.mac.slice(4) }), null);
  assert.equal(openFrame(keys, { ...frame, iv: 'AAAA' + frame.iv.slice(4) }), null);
});

test('garbage frames fail closed without throwing', () => {
  const keys = deriveSessionKeys(SESSION, CODE);
  for (const garbage of [null, undefined, 7, 'string', {}, { iv: 'x' }, { iv: 'x', data: 'y', mac: 'z' }]) {
    assert.equal(openFrame(keys, garbage), null);
  }
});
