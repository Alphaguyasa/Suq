/** Long enough for a full page of sales over a slow mobile connection. */
export const REQUEST_LIMIT_MS = 60_000;

/**
 * `fetch`, given up after REQUEST_LIMIT_MS, answer body included.
 *
 * Shop Wi-Fi often stays connected after its internet is gone. A request then
 * does not fail, it hangs, and the sync engine runs one round at a time: one
 * hung request kept every later sale on the device and "Sync now" waiting,
 * also after the connection had come back.
 */
export const fetchInTime: typeof fetch = async (input, init) => {
  const limit = new AbortController();
  const caller = init?.signal;
  const passOn = () => limit.abort(caller?.reason);
  if (caller?.aborted) passOn();
  caller?.addEventListener('abort', passOn, { once: true });

  const timer = setTimeout(
    () => limit.abort(new Error('The server did not answer in time')),
    REQUEST_LIMIT_MS,
  );
  const done = () => {
    clearTimeout(timer);
    caller?.removeEventListener('abort', passOn);
  };

  try {
    const answer = await fetch(input, { ...init, signal: limit.signal });
    // Read here, while the limit still counts: a body can hang like a request.
    const body = await answer.arrayBuffer();
    const empty = body.byteLength === 0 || [204, 205, 304].includes(answer.status);
    return new Response(empty ? null : body, {
      status: answer.status,
      statusText: answer.statusText,
      headers: answer.headers,
    });
  } finally {
    done();
  }
};
