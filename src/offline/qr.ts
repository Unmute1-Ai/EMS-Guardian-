/**
 * QR display + camera scan for offline pairing (OD-5 spec D2).
 *
 * Display: session data is rendered as a `data:` URL (CSP img-src already
 * allows `data:`), so no third-party image service is ever contacted.
 * Scanning: the BarcodeDetector API where the browser provides it
 * (Chrome/Android; iOS Safari does not implement it — the typed pairing
 * code and copy-paste paths are the designed fallback there, see D2).
 *
 * No env vars, no storage.
 */

import qrcode from 'qrcode-generator';

/** Render text as a QR code data URL. Throws when the payload exceeds QR
 *  capacity — callers keep pairing payloads small by design. */
export function makeQrDataUrl(text: string, cellSize = 4, margin = 2): string {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createDataURL(cellSize, margin);
}

// ---- BarcodeDetector: minimal local typing (not in lib.dom yet) ----------

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<Array<{ rawValue?: string }>>;
}

type BarcodeDetectorCtor = new (options?: { formats?: string[] }) => BarcodeDetectorLike;

interface BarcodeWindow {
  BarcodeDetector?: BarcodeDetectorCtor;
}

/** True when this browser can scan QR codes in-page. */
export function isQrScanSupported(): boolean {
  return typeof window !== 'undefined' && (window as unknown as BarcodeWindow).BarcodeDetector !== undefined;
}

/**
 * Scan a camera feed for a QR code. Requires a live video element that the
 * caller renders. Returns a stop function that releases the camera.
 * Rejects immediately when the platform has no BarcodeDetector or the
 * camera is unavailable — never falls back to anything insecure.
 */
export async function startQrScan(
  video: HTMLVideoElement,
  onResult: (text: string) => void,
): Promise<() => void> {
  const ctor = (window as unknown as BarcodeWindow).BarcodeDetector;
  if (!ctor) throw new Error('qr-scan-unsupported');
  const detector = new ctor({ formats: ['qr_code'] });
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: 'environment' },
  });
  video.srcObject = stream;
  await video.play().catch(() => undefined);

  let stopped = false;
  const tick = async () => {
    if (stopped) return;
    if (video.readyState >= 2) {
      try {
        const codes = await detector.detect(video);
        const hit = codes.find((c) => typeof c.rawValue === 'string' && c.rawValue.length > 0);
        if (hit?.rawValue !== undefined) {
          const value = hit.rawValue;
          stop();
          onResult(value);
          return;
        }
      } catch {
        // A failed frame read is not fatal — keep scanning.
      }
    }
    requestAnimationFrame(() => void tick());
  };
  void tick();

  const stop = () => {
    if (stopped) return;
    stopped = true;
    for (const track of stream.getTracks()) track.stop();
  };
  return stop;
}
