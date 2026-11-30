/**
 * Minimal ID3v2.3 tagging for exported TTS audio.
 *
 * The README safety boundary applies to audio exports too, but a text header
 * would corrupt MP3 playback. Instead the advisory label rides inside a
 * standard ID3v2.3 COMM (comment) frame prepended to the file — every player
 * skips the tag, so the audio stays playable while the advisory statement
 * remains in the file content.
 */

import { ADVISORY_LABEL } from './advisoryLabel';

/** ID3v2 sizes and frame sizes use synchsafe integers (7 bits per byte). */
function synchsafeBytes(size: number): number[] {
  return [(size >> 21) & 0x7f, (size >> 14) & 0x7f, (size >> 7) & 0x7f, size & 0x7f];
}

function uint32Bytes(size: number): number[] {
  return [(size >> 24) & 0xff, (size >> 16) & 0xff, (size >> 8) & 0xff, size & 0xff];
}

function asciiBytes(text: string): number[] {
  return [...text].map((ch) => ch.charCodeAt(0));
}

/** Pure: an ID3v2.3 tag whose single COMM frame holds the advisory label. */
export function buildAdvisoryId3Tag(): Uint8Array {
  // COMM data: encoding byte (0 = latin-1) + language 'eng' + description
  // terminator + comment text + text terminator.
  const commentData = [0x00, 0x65, 0x6e, 0x67, 0x00, ...asciiBytes(ADVISORY_LABEL), 0x00];
  const frame = [
    0x43, 0x4f, 0x4d, 0x4d, // 'COMM'
    ...uint32Bytes(commentData.length),
    0x00, 0x00, // frame flags
    ...commentData,
  ];
  const header = [0x49, 0x44, 0x33, 0x03, 0x00, 0x00, ...synchsafeBytes(frame.length)];
  return new Uint8Array([...header, ...frame]);
}

/** Pure: mp3 bytes with the advisory ID3 tag prepended — still a valid MP3. */
export async function withAdvisoryId3Tag(audio: Blob): Promise<Blob> {
  const audioBytes = new Uint8Array(await audio.arrayBuffer());
  const tag = buildAdvisoryId3Tag();
  const tagged = new Uint8Array(tag.length + audioBytes.length);
  tagged.set(tag, 0);
  tagged.set(audioBytes, tag.length);
  return new Blob([tagged], { type: audio.type || 'audio/mpeg' });
}
