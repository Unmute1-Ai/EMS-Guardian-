/**
 * Client-side file download helpers. The only DOM-touching download edge —
 * everything upstream (serialization, tagging, naming) stays pure.
 */

/** Pure: `prefix-YYYYMMDD-HHMMSS.ext` from a passed date (no clock reads). */
export function buildTimestampedFilename(prefix: string, extension: string, now: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const day = [now.getUTCFullYear(), p(now.getUTCMonth() + 1), p(now.getUTCDate())].join('');
  const time = [p(now.getUTCHours()), p(now.getUTCMinutes()), p(now.getUTCSeconds())].join('');
  return `${prefix}-${day}-${time}.${extension}`;
}

/**
 * DOM edge: save a blob to the user's downloads via a synthetic anchor.
 * The object URL is revoked on a delay — revoking synchronously can abort
 * the download before it starts in some browsers.
 */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
