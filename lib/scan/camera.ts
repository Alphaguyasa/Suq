/**
 * Barcodes from the camera, with the reader built into the browser.
 *
 * `BarcodeDetector` ships in Chrome on Android, which is what the tills run on.
 * It needs no library and no network, so it costs nothing at install and works
 * in airplane mode. Where it is missing there is no camera button at all; the
 * USB scanner and typing work as before.
 */

/** The shop-floor formats: what is printed on goods, plus what label printers make. */
const WANTED = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39'] as const;

export interface BarcodeReader {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}

interface BarcodeDetectorConstructor {
  new (options: { formats: string[] }): BarcodeReader;
  getSupportedFormats(): Promise<string[]>;
}

/** The browser's reader for shop barcodes, or null when this device cannot scan. */
export async function cameraReader(): Promise<BarcodeReader | null> {
  const Detector = (globalThis as { BarcodeDetector?: BarcodeDetectorConstructor }).BarcodeDetector;
  if (!Detector || typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return null;
  try {
    const supported = await Detector.getSupportedFormats();
    const formats = WANTED.filter((format) => supported.includes(format));
    // Some builds have the class but no reader behind it, and list no formats.
    if (!formats.includes('ean_13')) return null;
    return new Detector({ formats });
  } catch {
    return null;
  }
}

/**
 * The other ways the same code may have been saved.
 *
 * UPC-A is EAN-13 with a leading zero. A USB scanner usually types the twelve
 * digits printed on the pack, and the camera may report thirteen, so a product
 * saved with one would not be found with the other.
 */
export function sameBarcode(code: string): string[] {
  if (/^0\d{12}$/.test(code)) return [code, code.slice(1)];
  if (/^\d{12}$/.test(code)) return [code, `0${code}`];
  return [code];
}

/**
 * Decides which sightings count as a scan.
 *
 * The camera sees the same tin ten times a second, and each sighting taken as a
 * scan would sell ten tins. A code counts once, and again only after it has been
 * out of view for `goneMs`. To sell two of the same, move it away and back, as
 * with a scanner that beeps.
 */
export function createScanGate(goneMs = 1200) {
  const lastSeen = new Map<string, number>();

  /** The codes in one frame at time `now`; returns those that are new. */
  return function accept(codes: string[], now: number): string[] {
    for (const [code, seen] of lastSeen) {
      if (now - seen > goneMs) lastSeen.delete(code);
    }
    const fresh: string[] = [];
    for (const raw of codes) {
      const code = raw.trim();
      if (!code) continue;
      if (!lastSeen.has(code)) fresh.push(code);
      lastSeen.set(code, now);
    }
    return fresh;
  };
}
