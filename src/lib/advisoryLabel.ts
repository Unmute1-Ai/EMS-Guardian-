/**
 * Advisory labeling for every exported file.
 *
 * The README safety boundary: AI output is advisory and must never be
 * representable as an official emergency directive, medical order, or
 * authenticated dispatch message. Every export therefore opens with
 * ADVISORY_LABEL as its first line (for audio, as an ID3 comment frame —
 * see id3Tag.ts). Kept ASCII-only so it embeds losslessly in ID3 latin-1.
 */

export const ADVISORY_LABEL =
  'ADVISORY ONLY - NOT AN OFFICIAL DIRECTIVE, MEDICAL ORDER, OR DISPATCH MESSAGE.';

export const ADVISORY_CONTEXT =
  'AI-generated field documentation for workflow development. Verify against a qualified clinician and agency protocols before any operational use.';
