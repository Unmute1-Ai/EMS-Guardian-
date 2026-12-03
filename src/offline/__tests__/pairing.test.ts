/**
 * Tests for pairing (OD-5 spec 6.1, D2): the QR payload and the typed code
 * must produce the IDENTICAL ticket, and every bad input fails closed.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createPairingQrPayload,
  generatePairingCode,
  parsePairingInput,
  parseTypedPairing,
  PAIRING_CODE_LENGTH,
  type PairingTicket,
} from '../pairing';

const TICKET: PairingTicket = { sessionId: 'session-abc-123', pairingCode: 'ABC234' };

test('pairing codes are 6 characters from the unambiguous alphabet', () => {
  for (let i = 0; i < 20; i++) {
    const code = generatePairingCode();
    assert.equal(code.length, PAIRING_CODE_LENGTH);
    assert.match(code, /^[A-HJ-KM-NP-Z2-9]+$/);
  }
});

test('a well-formed QR payload parses to its ticket', () => {
  const payload = createPairingQrPayload(TICKET);
  const result = parsePairingInput(payload);
  assert.ok(result.ok);
  assert.ok(result.ok && result.ticket.sessionId === TICKET.sessionId);
  assert.ok(result.ok && result.ticket.pairingCode === TICKET.pairingCode);
});

test('typed input produces the IDENTICAL ticket as the QR payload (same handshake)', () => {
  const qr = parsePairingInput(createPairingQrPayload(TICKET));
  const typed = parseTypedPairing(TICKET.sessionId, TICKET.pairingCode);
  assert.ok(qr.ok && typed.ok);
  assert.ok(qr.ok && typed.ok && typed.ticket.sessionId === qr.ticket.sessionId);
  assert.ok(qr.ok && typed.ok && typed.ticket.pairingCode === qr.ticket.pairingCode);
});

test('malformed input (not JSON, wrong tag, wrong shape) is refused, never thrown', () => {
  for (const bad of ['not json', '', JSON.stringify({ k: 'other-app', v: 1 })]) {
    const result = parsePairingInput(bad);
    assert.ok(!result.ok && result.reason === 'malformed', `expected malformed for ${bad}`);
  }
});

test('schema-version mismatch is refused (peers on different versions cannot pair)', () => {
  const payload = JSON.stringify({ k: 'od5', v: 99, sessionId: TICKET.sessionId, code: TICKET.pairingCode });
  const result = parsePairingInput(payload);
  assert.ok(!result.ok && result.reason === 'version-mismatch');
});

test('a code outside the 6-character alphabet is refused', () => {
  const shortCode = JSON.stringify({ k: 'od5', v: 1, sessionId: TICKET.sessionId, code: 'AB1' });
  assert.ok(!parsePairingInput(shortCode).ok);
  const ambiguous = JSON.stringify({ k: 'od5', v: 1, sessionId: TICKET.sessionId, code: 'ABC10O' });
  const result = parsePairingInput(ambiguous);
  assert.ok(!result.ok);
});

test('typed pairing with a bad session id or short code is refused', () => {
  assert.ok(!parseTypedPairing('ab', TICKET.pairingCode).ok);
  assert.ok(!parseTypedPairing(TICKET.sessionId, 'ABC').ok);
  assert.ok(!parseTypedPairing('', '').ok);
});
