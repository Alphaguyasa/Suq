'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { useT } from '@/lib/i18n';
import { cameraReader, createScanGate } from '@/lib/scan/camera';
import type { BarcodeReader } from '@/lib/scan/camera';

type Failure = 'denied' | 'unavailable';

/** About eight looks a second: quick to the hand, and light on a cheap phone. */
const FRAME_MS = 120;

/**
 * "Scan with the camera", opening in place rather than as a dialog, because the
 * sale screen has none (docs/RULES.md). Renders nothing where the browser has no
 * barcode reader, so it never offers something that cannot work.
 *
 * The camera is released on close, on leaving the page, and when the screen is
 * switched off or the app goes to the background.
 */
export function CameraScan({
  onCode,
  once = false,
}: {
  /** Returns what to tell the cashier: the camera has no beep, and the cart may be off screen. */
  onCode: (code: string) => Promise<string | void> | string | void;
  /** Close after the first code: a product form has one barcode to fill. */
  once?: boolean;
}) {
  const t = useT();
  const [reader, setReader] = useState<BarcodeReader | null>(null);
  const [open, setOpen] = useState(false);
  const [failure, setFailure] = useState<Failure>();
  const [said, setSaid] = useState<string>();
  const videoRef = useRef<HTMLVideoElement>(null);

  // The latest handler without restarting the camera on every render of the page.
  const handler = useRef(onCode);
  useEffect(() => {
    handler.current = onCode;
  }, [onCode]);

  useEffect(() => {
    let mounted = true;
    void cameraReader().then((found) => {
      if (mounted) setReader(found);
    });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!open || !reader) return;

    let stopped = false;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const accept = createScanGate();

    async function look() {
      const video = videoRef.current;
      if (stopped || !video || !reader) return;
      try {
        const seen = await reader.detect(video);
        if (stopped) return;
        for (const code of accept(seen.map((barcode) => barcode.rawValue), Date.now())) {
          navigator.vibrate?.(60);
          const message = await handler.current(code);
          if (stopped) return;
          setSaid(message || undefined);
          if (once) {
            setOpen(false);
            return;
          }
        }
      } catch {
        // A frame that is not ready yet, or one the reader could not take: look again.
      }
      timer = setTimeout(() => void look(), FRAME_MS);
    }

    async function start() {
      try {
        const opened = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 } },
          audio: false,
        });
        // Closed while the permission question was still on screen.
        if (stopped) {
          opened.getTracks().forEach((track) => track.stop());
          return;
        }
        stream = opened;
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = opened;
        await video.play();
        void look();
      } catch (cause) {
        if (stopped) return;
        console.error('[scan] camera not opened', cause);
        const name = cause instanceof Error ? cause.name : '';
        setFailure(name === 'NotAllowedError' ? 'denied' : 'unavailable');
        setOpen(false);
      }
    }

    function onHidden() {
      if (document.visibilityState === 'hidden') setOpen(false);
    }

    void start();
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      document.removeEventListener('visibilitychange', onHidden);
    };
  }, [open, reader, once]);

  if (!reader) return null;

  return (
    <div className="flex flex-col gap-2">
      <Button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setFailure(undefined);
          setSaid(undefined);
          setOpen((current) => !current);
        }}
      >
        <span className="ethiopic">{open ? t.scan.close : t.scan.open}</span>
      </Button>

      {open ? (
        <div className="overflow-hidden rounded-xl border border-rule bg-ink">
          {/* muted + playsInline, or a phone opens its own full-screen player. */}
          <video
            ref={videoRef}
            muted
            playsInline
            aria-label={t.scan.view}
            className="h-48 w-full object-cover"
          />
          <p className="ethiopic px-3 py-2 text-xs text-paper">{t.scan.hint}</p>
        </div>
      ) : null}

      <p role="status" data-testid="scan-status" className="ethiopic text-sm font-medium empty:hidden">
        {said}
      </p>

      {failure ? (
        <p role="alert" className="ethiopic text-sm font-medium text-ochre-ink">
          {failure === 'denied' ? t.scan.denied : t.scan.unavailable}
        </p>
      ) : null}
    </div>
  );
}
