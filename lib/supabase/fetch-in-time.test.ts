import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { classifyAuthError } from './errors';
import { REQUEST_LIMIT_MS, fetchInTime } from './fetch-in-time';

/** Like the browser's: never answers, and rejects with the reason when given up. */
const hangs = (_input: unknown, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal;
    if (signal?.aborted) reject(signal.reason as Error);
    signal?.addEventListener('abort', () => reject(signal.reason as Error));
  });

describe('fetchInTime', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('gives up a request that hangs, as a connection problem', async () => {
    vi.stubGlobal('fetch', hangs);
    const failed = fetchInTime('https://shop.example/rest').catch((cause: unknown) => cause);
    await vi.advanceTimersByTimeAsync(REQUEST_LIMIT_MS);
    const cause = await failed;
    expect(cause).toBeInstanceOf(Error);
    expect(classifyAuthError(cause as Error)).toBe('network');
  });

  it('gives up an answer whose body never ends', async () => {
    vi.stubGlobal('fetch', async (_input: unknown, init?: RequestInit) => {
      const body = new ReadableStream({
        start(stream) {
          stream.enqueue(new Uint8Array([91]));
          init?.signal?.addEventListener('abort', () => stream.error(init.signal?.reason));
        },
      });
      return new Response(body);
    });
    const failed = fetchInTime('https://shop.example/rest').catch((cause: unknown) => cause);
    await vi.advanceTimersByTimeAsync(REQUEST_LIMIT_MS);
    expect(await failed).toBeInstanceOf(Error);
  });

  it('hands on the answer, its status and its headers, and leaves no timer behind', async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json([{ id: 1 }], { status: 206, headers: { 'content-range': '0-0/5' } }),
    );
    const answer = await fetchInTime('https://shop.example/rest');
    expect(answer.status).toBe(206);
    expect(answer.headers.get('content-range')).toBe('0-0/5');
    expect(await answer.json()).toEqual([{ id: 1 }]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('passes on an answer without a body', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 204 }));
    expect((await fetchInTime('https://shop.example/rest')).status).toBe(204);
  });

  it('still lets the caller stop its own request', async () => {
    vi.stubGlobal('fetch', hangs);
    const caller = new AbortController();
    const failed = fetchInTime('https://shop.example/rest', { signal: caller.signal }).catch(
      (cause: unknown) => cause,
    );
    caller.abort(new Error('stopped'));
    expect(await failed).toMatchObject({ message: 'stopped' });
  });
});
