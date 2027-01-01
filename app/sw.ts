/// <reference lib="webworker" />
// This file runs in a worker, not the DOM, so it pulls in the WebWorker lib
// for itself rather than widening the whole project's globals.
import { defaultCache, PAGES_CACHE_NAME } from '@serwist/next/worker';
import type { PrecacheEntry, SerwistGlobalConfig } from 'serwist';
import { disableNavigationPreload, ExpirationPlugin, NetworkFirst, NetworkOnly, Serwist } from 'serwist';

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

/*
 * A shop's Wi-Fi often stays connected after its internet is gone. Requests
 * then do not fail, they hang, and everything here that waits for the network
 * needs a limit of its own.
 */

/** How long a tap inside the app may wait for the server before the saved page opens. */
const PATIENCE_MS = 3_000;
/** The same right after the connection has hung, so that not every tap costs PATIENCE_MS. */
const IMPATIENCE_MS = 300;
const HUNG_FOR_MS = 30_000;
/** How long an address that is not saved on the device may take. */
const PAGE_LIMIT_MS = 10_000;

let hungAt = 0;

const after = (ms: number): Promise<'late'> =>
  new Promise((done) => setTimeout(() => done('late'), ms));

const pageData = new NetworkFirst({
  cacheName: PAGES_CACHE_NAME.rsc,
  plugins: [new ExpirationPlugin({ maxEntries: 64, maxAgeSeconds: 24 * 60 * 60 })],
});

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
     * Every page is one precached shell, whatever its query string. The
     * precache only matches its exact URL, so without this a receipt (?id=)
     * opened in airplane mode would miss it and land on /offline. Offline,
     * Next's client router also falls back to a full navigation when its RSC
     * fetch fails, so this one rule covers taps as well as cold launches.
     */
    {
      matcher: ({ request, sameOrigin }) => sameOrigin && request.mode === 'navigate',
      handler: async ({ request, url }): Promise<Response> => {
        const saved = await serwist.matchPrecache(url.pathname);
        if (saved) return saved;
        const live = await Promise.race([fetch(request), after(PAGE_LIMIT_MS)]).catch(
          () => 'late' as const,
        );
        if (live !== 'late') return live;
        return (await serwist.matchPrecache('/offline')) ?? Response.error();
      },
    },
    /*
     * A tap inside the app asks for the next page's data. While that hangs the
     * tap seems to do nothing, so it is given up in time: the copy kept from
     * last time answers, or the error makes Next open the saved page above.
     */
    {
      matcher: ({ request, sameOrigin }) => sameOrigin && request.headers.get('RSC') === '1',
      handler: async ({ request, event }): Promise<Response> => {
        const live = pageData.handle({ request, event });
        const justHung = Date.now() - hungAt < HUNG_FOR_MS;
        const first = await Promise.race([live, after(justHung ? IMPATIENCE_MS : PATIENCE_MS)]);
        if (first !== 'late') {
          hungAt = 0;
          return first;
        }
        hungAt = Date.now();
        const kept = await caches.match(request, { cacheName: pageData.cacheName });
        return kept ?? Response.error();
      },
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

/*
 * Serwist answers from the precache only after the preloaded response has come
 * or failed, so with preload on even the sale screen hung with the connection.
 * The browser remembers the setting, so installed tills have to be told.
 */
disableNavigationPreload();

// What earlier versions kept of the server's answers: sales and the signed-in
// account, readable on the device even after a reset.
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.delete('cross-origin'));
});

serwist.addEventListeners();
