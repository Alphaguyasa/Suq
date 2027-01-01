/**
 * Every id is generated here, on the client, at creation time. We never wait
 * for a server to assign identity — that alone would break offline writes,
 * and it is what makes a retried push idempotent (BUILD_GUIDE 4.1).
 */
export function newId(): string {
  return crypto.randomUUID();
}

/** ISO timestamp for created_at / updated_at. */
export function nowIso(): string {
  return new Date().toISOString();
}

/**
 * updated_at for an edit of a row last changed at `previous`: now, or just
 * after `previous` if this till's clock is behind it. The higher updated_at
 * wins on every other till, so an edit stamped earlier than the row it
 * replaces would be ignored there, and the old price kept.
 */
export function nowAfter(previous: string | undefined): string {
  const last = previous === undefined ? NaN : Date.parse(previous);
  return last >= Date.now() ? new Date(last + 1).toISOString() : nowIso();
}
