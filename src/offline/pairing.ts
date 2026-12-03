/**
 * Pairing for the offline channel (OD-5 spec D2, D6, §5).
 *
 * A session is identified by a sessionId and a 6-character pairing code. The
 * QR payload and the typed code are two transports for the SAME ticket —
 * either input produces the identical handshake (spec D2). Every failure is
 * a discriminated refusal: pairing failure leaves the mode inert (spec §5),
 * so `parsePairingInput` never throws and never returns a partial ticket.
 *
 * Pure functions; no env vars, no storage.
 */

import { z } from 'zod';
import { MESH_SCHEMA_VERSION } from './meshSchema';

export const PAIRING_CODE_LENGTH = 6;

/** Unambiguous alphabet: no 0/O, 1/I/L — readable on small screens and in
 *  poor light. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export interface PairingTicket {
  sessionId: string;
  pairingCode: string;
}

export type PairingResult =
  | { ok: true; ticket: PairingTicket }
  | { ok: false; reason: 'malformed' | 'version-mismatch' | 'bad-code' };

/** Random pairing code from crypto randomness; throws only if the platform
 *  has no secure random source (then the mode is unusable and must stay
 *  inert — callers catch and fail closed). */
export function generatePairingCode(): string {
  const buf = new Uint8Array(PAIRING_CODE_LENGTH);
  crypto.getRandomValues(buf);
  let out = '';
  for (const b of buf) out += CODE_ALPHABET[b % CODE_ALPHABET.length];
  return out;
}

/** Random ids with dashes stripped so they pass the envelope length checks. */
export function generateId(): string {
  return crypto.randomUUID().replace(/-/g, '');
}

const PAIRING_QR_TAG = 'od5';

const pairingQrSchema = z.object({
  k: z.literal(PAIRING_QR_TAG),
  v: z.number(),
  sessionId: z.string().min(4).max(64),
  code: z.string().min(PAIRING_CODE_LENGTH).max(PAIRING_CODE_LENGTH),
});

/** QR payload string the host displays for pairing (the QR encodes this
 *  JSON). Wire key is `code`; the ticket field is `pairingCode`. */
export function createPairingQrPayload(ticket: PairingTicket): string {
  return JSON.stringify({ k: PAIRING_QR_TAG, v: MESH_SCHEMA_VERSION, sessionId: ticket.sessionId, code: ticket.pairingCode });
}

/**
 * The one handshake entry point for BOTH transports: a scanned QR decodes to
 * this JSON, a typed code becomes `{code}` with the session id entered
 * alongside — both land here and produce the identical ticket.
 *
 * Fail-closed: any malformed input, wrong tag, or version mismatch returns a
 * refusal reason and no ticket. Never throws on untrusted input.
 */
export function parsePairingInput(input: string): PairingResult {
  let raw: unknown;
  try {
    raw = JSON.parse(input);
  } catch {
    return { ok: false, reason: 'malformed' };
  }
  const parsed = pairingQrSchema.safeParse(raw);
  if (!parsed.success) {
    // Structured but wrong shape (e.g. a foreign app's QR): malformed.
    return { ok: false, reason: 'malformed' };
  }
  if (parsed.data.v !== MESH_SCHEMA_VERSION) {
    return { ok: false, reason: 'version-mismatch' };
  }
  if (!validCodeShape(parsed.data.code)) {
    return { ok: false, reason: 'bad-code' };
  }
  return { ok: true, ticket: { sessionId: parsed.data.sessionId, pairingCode: parsed.data.code } };
}

/** Typed fallback: a bare 6-character code. The session id rides with it in
 *  the UI (the host displays both); typing the code alone is refused rather
 *  than guessed at. */
export function parseTypedPairing(sessionId: string, code: string): PairingResult {
  const trimmedSession = sessionId.trim();
  const trimmedCode = code.trim().toUpperCase();
  if (!validIdShape(trimmedSession) || !validCodeShape(trimmedCode)) {
    return { ok: false, reason: 'malformed' };
  }
  return parsePairingInput(createPairingQrPayload({ sessionId: trimmedSession, pairingCode: trimmedCode }));
}

function validCodeShape(code: string): boolean {
  if (code.length !== PAIRING_CODE_LENGTH) return false;
  return [...code].every((c) => CODE_ALPHABET.includes(c));
}

function validIdShape(id: string): boolean {
  return id.length >= 4 && id.length <= 64 && /^[A-Za-z0-9-]+$/.test(id);
}
