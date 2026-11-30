// Unit tests for the advisory ID3v2.3 tag prepended to exported TTS audio.
// Run with `npm test` (tsx + node's built-in test runner).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAdvisoryId3Tag, withAdvisoryId3Tag } from '../id3Tag';
import { ADVISORY_LABEL } from '../advisoryLabel';

function decodeSynchsafe(b: Uint8Array, offset: number): number {
  return (b[offset] << 21) | (b[offset + 1] << 14) | (b[offset + 2] << 7) | b[offset + 3];
}

test('buildAdvisoryId3Tag starts with ID3v2.3 magic bytes', () => {
  const tag = buildAdvisoryId3Tag();
  assert.equal(String.fromCharCode(...tag.slice(0, 3)), 'ID3');
  assert.equal(tag[3], 0x03); // major version 2.3
  assert.equal(tag[4], 0x00);
});

test('buildAdvisoryId3Tag carries the advisory label in a COMM frame', () => {
  const tag = buildAdvisoryId3Tag();
  const text = String.fromCharCode(...tag.slice(10));
  assert.ok(text.startsWith('COMM'), 'first frame must be COMM');
  assert.ok(text.includes(ADVISORY_LABEL), 'advisory label must appear in file content');
});

test('buildAdvisoryId3Tag size field matches the tag length', () => {
  const tag = buildAdvisoryId3Tag();
  const declared = decodeSynchsafe(tag, 6);
  assert.equal(declared + 10, tag.length, 'synchsafe size excludes the 10-byte header');
});

test('withAdvisoryId3Tag prepends the tag and preserves the audio bytes', async () => {
  const mp3 = new Uint8Array([0xff, 0xfb, 0x90, 0x00, 0x11, 0x22, 0x33]);
  const tagged = await withAdvisoryId3Tag(new Blob([mp3], { type: 'audio/mpeg' }));
  const bytes = new Uint8Array(await tagged.arrayBuffer());
  const tag = buildAdvisoryId3Tag();

  assert.equal(bytes.length, tag.length + mp3.length);
  assert.equal(String.fromCharCode(...bytes.slice(0, 3)), 'ID3');
  assert.deepEqual([...bytes.slice(tag.length)], [...mp3], 'audio frames must be untouched');
  assert.equal(tagged.type, 'audio/mpeg');
});

test('withAdvisoryId3Tag defaults the mime type for untyped blobs', async () => {
  const tagged = await withAdvisoryId3Tag(new Blob([new Uint8Array([0x00])]));
  assert.equal(tagged.type, 'audio/mpeg');
});

test('withAdvisoryId3Tag leaves a structurally decodable MPEG frame after the tag', async () => {
  // Minimal but valid MPEG-1 Layer III frame header: sync 0xFFE, layer bits 01,
  // 128 kbps @ 44.1 kHz, no padding — the shape real MP3 frames start with.
  const frameHeader = new Uint8Array([0xff, 0xfb, 0x90, 0x00, ...new Array(40).fill(0)]);
  const tagged = await withAdvisoryId3Tag(new Blob([frameHeader], { type: 'audio/mpeg' }));
  const bytes = new Uint8Array(await tagged.arrayBuffer());

  const start = buildAdvisoryId3Tag().length;
  // MPEG frame sync: 11 set bits.
  assert.equal(bytes[start], 0xff, 'first byte after the tag must start the frame sync');
  assert.equal(bytes[start + 1] & 0xe0, 0xe0, 'sync bits must be contiguous across the byte boundary');
  // Version bits (2 bits at mask 0x18) == MPEG1 (11), layer bits (0x06) == III (01).
  assert.equal(bytes[start + 1] & 0x18, 0x18, 'must remain MPEG-1');
  assert.equal(bytes[start + 1] & 0x06, 0x02, 'must remain Layer III');
  // Bitrate index 1001 (128k) and samplerate 00 (44.1 kHz) are valid combos.
  assert.equal(bytes[start + 2] >> 4, 0x9, 'bitrate index must survive untouched');
  assert.equal(bytes[start + 2] & 0x0c, 0x00, 'samplerate index must survive untouched');
  assert.equal(bytes[start + 3] & 0xc0, 0x00, 'channel mode must survive untouched');
});
