import { afterEach, describe, expect, it, vi } from 'vitest';
import { cameraReader, createScanGate, sameBarcode } from './camera';

describe('createScanGate', () => {
  it('counts a tin held in front of the camera once', () => {
    const accept = createScanGate(1000);
    expect(accept(['600'], 0)).toEqual(['600']);
    for (let now = 100; now <= 5000; now += 100) expect(accept(['600'], now)).toEqual([]);
  });

  it('counts it again after it was taken away and brought back', () => {
    const accept = createScanGate(1000);
    accept(['600'], 0);
    expect(accept([], 500)).toEqual([]);
    expect(accept(['600'], 900)).toEqual([]);
    expect(accept(['600'], 2000)).toEqual(['600']);
  });

  it('is not fooled by a frame or two the reader missed', () => {
    const accept = createScanGate(1000);
    accept(['600'], 0);
    accept([], 200);
    accept([], 400);
    expect(accept(['600'], 600)).toEqual([]);
  });

  it('counts two different codes in one frame, and ignores empty ones', () => {
    const accept = createScanGate();
    expect(accept(['600', ' 700 ', ''], 0)).toEqual(['600', '700']);
  });
});

describe('sameBarcode', () => {
  it('knows a UPC-A code with and without its leading zero', () => {
    expect(sameBarcode('012345678905')).toEqual(['012345678905', '0012345678905']);
    expect(sameBarcode('0012345678905')).toEqual(['0012345678905', '012345678905']);
  });

  it('leaves every other code alone', () => {
    expect(sameBarcode('6001234567890')).toEqual(['6001234567890']);
    expect(sameBarcode('ABC-1')).toEqual(['ABC-1']);
  });
});

describe('cameraReader', () => {
  afterEach(() => vi.unstubAllGlobals());

  function browser(formats: string[] | Error, camera = true) {
    vi.stubGlobal('navigator', camera ? { mediaDevices: { getUserMedia: vi.fn() } } : {});
    vi.stubGlobal(
      'BarcodeDetector',
      class {
        constructor(readonly options: { formats: string[] }) {}
        static async getSupportedFormats() {
          if (formats instanceof Error) throw formats;
          return formats;
        }
        detect = async () => [];
      },
    );
  }

  it('is null without the browser reader', async () => {
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
    expect(await cameraReader()).toBeNull();
  });

  it('is null without a camera API (a page not served over https)', async () => {
    browser(['ean_13'], false);
    expect(await cameraReader()).toBeNull();
  });

  it('is null when the class is there but cannot read shop barcodes', async () => {
    browser([]);
    expect(await cameraReader()).toBeNull();
    browser(new Error('service unavailable'));
    expect(await cameraReader()).toBeNull();
  });

  it('asks only for formats this device has', async () => {
    browser(['qr_code', 'ean_13', 'code_128']);
    const reader = (await cameraReader()) as unknown as { options: { formats: string[] } };
    expect(reader.options.formats).toEqual(['ean_13', 'code_128']);
  });
});
