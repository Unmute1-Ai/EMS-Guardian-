/**
 * Session cryptography for the offline channel (OD-5 spec D6).
 *
 * Keys are DERIVED at pairing from the shared pairing secret — never
 * configured, never read from the environment (the bundled-key pattern in
 * `src/lib/security.ts` is explicitly not repeated here). Each session
 * derives a distinct encryption key and MAC key from (sessionId, pairingCode)
 * via PBKDF2; frames are AES-encrypted and HMAC-verified. Both devices only
 * ever hold the pairing secret, so offline security rests on that secret
 * being exchanged out-of-band (QR scan or typed code on the hotspot).
 *
 * Pure functions; no env vars, no storage.
 */

import CryptoJS from 'crypto-js';

const PBKDF2_ITERATIONS = 4096;
const KEY_SIZE_WORDS = 256 / 32;

/** Wire frame: AES-CBC ciphertext with per-frame IV and HMAC-SHA256 over
 *  iv||ciphertext. HMAC precedes decryption so tampered frames never reach
 *  the parser. */
export interface WireFrame {
  iv: string;
  data: string;
  mac: string;
}

/** Derive the two symmetric keys for a session. Salt binds the keys to this
 *  session id, so two sessions sharing a code still use different keys. */
function deriveKeys(sessionId: string, pairingCode: string): { encKey: CryptoJS.lib.WordArray; macKey: CryptoJS.lib.WordArray } {
  const encKey = CryptoJS.PBKDF2(pairingCode, `${sessionId}:enc`, {
    keySize: KEY_SIZE_WORDS,
    iterations: PBKDF2_ITERATIONS,
    hasher: CryptoJS.algo.SHA256,
  });
  const macKey = CryptoJS.PBKDF2(pairingCode, `${sessionId}:mac`, {
    keySize: KEY_SIZE_WORDS,
    iterations: PBKDF2_ITERATIONS,
    hasher: CryptoJS.algo.SHA256,
  });
  return { encKey, macKey };
}

export interface SessionKeys {
  encKey: CryptoJS.lib.WordArray;
  macKey: CryptoJS.lib.WordArray;
}

/** Called once at pairing, on both sides, from the identical ticket. */
export function deriveSessionKeys(sessionId: string, pairingCode: string): SessionKeys {
  return deriveKeys(sessionId, pairingCode);
}

function computeMac(macKey: CryptoJS.lib.WordArray, iv: string, data: string): string {
  return CryptoJS.HmacSHA256(`${iv}|${data}`, macKey).toString(CryptoJS.enc.Base64);
}

/** Encrypt a UTF-8 plaintext (typically JSON of a validated envelope) into a
 *  MAC'd wire frame. Every frame gets a fresh random IV. */
export function sealFrame(keys: SessionKeys, plaintext: string): WireFrame {
  const iv = CryptoJS.lib.WordArray.random(128 / 8);
  const data = CryptoJS.AES.encrypt(plaintext, keys.encKey, { iv }).toString();
  return {
    iv: iv.toString(CryptoJS.enc.Base64),
    data,
    mac: computeMac(keys.macKey, iv.toString(CryptoJS.enc.Base64), data),
  };
}

/** Verify + decrypt a wire frame. Returns null on ANY failure — tampered or
 *  unreadable frames are dropped, never surfaced as plaintext (fail-closed). */
export function openFrame(keys: SessionKeys, frame: unknown): string | null {
  if (!isWireFrame(frame)) return null;
  const { iv, data, mac } = frame;
  const expected = computeMac(keys.macKey, iv, data);
  // Constant-time-ish comparison: HMAC over both values, compare digests.
  const a = CryptoJS.HmacSHA256(expected, keys.macKey).toString();
  const b = CryptoJS.HmacSHA256(mac, keys.macKey).toString();
  if (a !== b) return null;
  try {
    const plain = CryptoJS.AES.decrypt(data, keys.encKey, {
      iv: CryptoJS.enc.Base64.parse(iv),
    });
    const text = plain.toString(CryptoJS.enc.Utf8);
    return text.length > 0 ? text : null;
  } catch {
    return null;
  }
}

export function isWireFrame(value: unknown): value is WireFrame {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.iv === 'string' && v.iv.length > 0 &&
    typeof v.data === 'string' && v.data.length > 0 &&
    typeof v.mac === 'string' && v.mac.length > 0
  );
}
