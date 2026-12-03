/**
 * Versioned wire schema for offline peer-to-peer messages (OD-5 spec D4).
 *
 * The MeshEnvelope is the ONLY structure that crosses a data channel. Every
 * inbound frame is zod-validated before use; unknown message types are
 * dropped with an audit note, never thrown (fail-closed delivery). The
 * `v` field makes future schema change non-breaking: peers on different
 * versions refuse to join rather than mis-parse.
 *
 * This module is intentionally pure: no env vars, no storage, no network.
 */

import { z } from 'zod';
import { ADVISORY_LABEL } from '../lib/advisoryLabel';
import { STANDARD_10_CODES } from '../constants/emsData';

/** Bump on any breaking payload change; joining peers on a different
 *  version are refused at pairing (spec §5). */
export const MESH_SCHEMA_VERSION = 1;

export const MESH_TTL_MS = 5 * 60 * 1000;

const CHAT_TEXT_MAX = 2000;
const HANDOFF_SUMMARY_MAX = 8000;

export const chatPayloadSchema = z.object({
  text: z.string().min(1).max(CHAT_TEXT_MAX),
});

/** A quick message references one of the standard 10-codes by its code string. */
export const quickPayloadSchema = z.object({
  code: z
    .string()
    .refine(
      (code) => STANDARD_10_CODES.some((entry) => entry.code === code),
      'Unknown 10-code',
    ),
  note: z.string().max(CHAT_TEXT_MAX).optional(),
});

/**
 * Structured handoff fields plus the verbatim advisory label — AI/handoff
 * output riding this channel stays labeled advisory-only (spec D7, mirroring
 * `src/lib/advisoryLabel.ts`).
 */
export const handoffPayloadSchema = z.object({
  fromUnit: z.string().min(1).max(40),
  toUnit: z.string().min(1).max(40),
  summary: z.string().min(1).max(HANDOFF_SUMMARY_MAX),
  advisoryLabel: z.literal(ADVISORY_LABEL),
});

export const presencePayloadSchema = z.object({
  peerId: z.string().min(4).max(64),
  status: z.enum(['joined', 'left']),
});

export const meshEnvelopeDiscriminated = z.discriminatedUnion('type', [
  z.object({ type: z.literal('chat'), payload: chatPayloadSchema }),
  z.object({ type: z.literal('quick'), payload: quickPayloadSchema }),
  z.object({ type: z.literal('handoff'), payload: handoffPayloadSchema }),
  z.object({ type: z.literal('presence'), payload: presencePayloadSchema }),
]);

export const meshEnvelopeBaseSchema = z.object({
  v: z.literal(MESH_SCHEMA_VERSION),
  msgId: z.uuid(),
  originId: z.string().min(4).max(64),
  ts: z.number().int().positive(),
});

/** Free-text message. */
export type ChatPayload = z.infer<typeof chatPayloadSchema>;
/** A STANDARD_10_CODES reference, optionally annotated. */
export type QuickPayload = z.infer<typeof quickPayloadSchema>;
/** Structured handoff, always carrying the advisory label. */
export type HandoffPayload = z.infer<typeof handoffPayloadSchema>;
/** Peer joined/left notification used to build the full peer graph. */
export type PresencePayload = z.infer<typeof presencePayloadSchema>;

export type MeshEnvelope =
  | (z.infer<typeof meshEnvelopeBaseSchema> & { type: 'chat'; payload: ChatPayload })
  | (z.infer<typeof meshEnvelopeBaseSchema> & { type: 'quick'; payload: QuickPayload })
  | (z.infer<typeof meshEnvelopeBaseSchema> & { type: 'handoff'; payload: HandoffPayload })
  | (z.infer<typeof meshEnvelopeBaseSchema> & { type: 'presence'; payload: PresencePayload });

export type MeshEnvelopeType = MeshEnvelope['type'];
/** Every payload variant, for APIs that build envelopes generically. */
export type MeshPayload = ChatPayload | QuickPayload | HandoffPayload | PresencePayload;

export type ValidateResult =
  | { ok: true; envelope: MeshEnvelope }
  | { ok: false; reason: string };

/**
 * Validate an untrusted decoded value as a MeshEnvelope. The envelope shape is
 * checked first, then the type-specific payload. Anything that fails — wrong
 * version, malformed fields, or a message type this build does not know —
 * returns a drop reason instead of throwing (spec D4).
 */
export function validateMeshEnvelope(raw: unknown): ValidateResult {
  const base = meshEnvelopeBaseSchema.safeParse(raw);
  if (!base.success) {
    return { ok: false, reason: `envelope-malformed: ${base.error.issues[0]?.message ?? 'invalid'}` };
  }
  if (Date.now() - base.data.ts > MESH_TTL_MS) {
    return { ok: false, reason: 'envelope-expired' };
  }
  const typed = meshEnvelopeDiscriminated.safeParse(raw);
  if (!typed.success) {
    const knownTypes = ['chat', 'quick', 'handoff', 'presence'];
    const rawType =
      typeof raw === 'object' && raw !== null && 'type' in raw && typeof (raw as { type: unknown }).type === 'string'
        ? (raw as { type: string }).type
        : 'unknown';
    if (!knownTypes.includes(rawType)) {
      return { ok: false, reason: `unknown-type: ${rawType}` };
    }
    return { ok: false, reason: `payload-invalid (${rawType})` };
  }
  // Both parses passed, so the merged object is a valid MeshEnvelope.
  return { ok: true, envelope: { ...base.data, ...typed.data } as MeshEnvelope };
}

/** Build a fresh, valid envelope for local origin. Throws on programmer error
 *  only (payloads we construct ourselves must always validate). */
export function buildMeshEnvelope(
  originId: string,
  type: MeshEnvelopeType,
  payload: MeshPayload,
): MeshEnvelope {
  const envelope = {
    v: MESH_SCHEMA_VERSION,
    msgId: crypto.randomUUID(),
    originId,
    ts: Date.now(),
    type,
    payload,
  } as unknown as MeshEnvelope;
  const checked = validateMeshEnvelope(envelope);
  if (!checked.ok) {
    throw new Error(`offline: locally-built envelope failed validation (${checked.reason})`);
  }
  return checked.envelope;
}