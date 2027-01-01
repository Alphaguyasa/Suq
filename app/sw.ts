/// <reference lib="webworker" />
// This file runs in a worker, not the DOM, so it pulls in the WebWorker lib
// for itself rather than widening the whole project's globals.
import { defaultCache } from '@serwist/next/worker';
import type { PrecacheEntry, SerwistGlobalConfig } from 'serwist';
import { NetworkOnly, Serwist } from 'serwist';
import { DETAIL_SHELLS } from '@/lib/routes';

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

/**
 * The whole point: a cold launch in airplane mode has to reach a working sale
 * screen. The precache manifest covers the app shell and the self-hosted
 * fonts, so nothing on the till's critical path needs the network.
 *
 * Data does not live here — it lives in IndexedDB, and the sync engine moves
 * it. This worker caches the application, not the shop's records.
 */
const serwist: Serwist = new Serwist({
  precacheEntries: self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching: [
    /*
     * Nothing from another origin is ever answered from a cache: here that is
     * the shop's own server. The default rules keep such answers and hand them
     * out again when a request fails or takes ten seconds. A pull would then
     * apply an old page as if it were new and move its watermark past rows this
     * till never saw, and the owner's page would show an hour-old day as now.
     * The app's own files and fonts all come from its own origin.
     */
    { matcher: ({ sameOrigin }) => !sameOrigin, handler: new NetworkOnly() },
    /*
     * Receipts and products are one precached shell each, whatever the ?id=.
     * The precache only matches its exact URL, so without this a receipt
     * opened in airplane mode would miss it and land on /offline. Offline,
     * Next's client router also falls back to a full navigation when its RSC
     * fetch fails, so this one rule covers taps as well as cold launches.
     */
    {
      matcher: ({ request, url, sameOrigin }) =>
        sameOrigin &&
        request.mode === 'navigate' &&
        (DETAIL_SHELLS as readonly string[]).includes(url.pathname),
      handler: async ({ request, url }): Promise<Response> =>
        (await serwist.matchPrecache(url.pathname)) ?? fetch(request),
    },
    ...defaultCache,
  ],
  fallbacks: {
    entries: [
      {
        url: '/offline',
        matcher({ request }) {
          return request.destination === 'document';
        },
      },
    ],
  },
});

// What earlier versions kept of the server's answers: sales and the signed-in
// account, readable on the device even after a reset.
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.delete('cross-origin'));
});

serwist.addEventListeners();
