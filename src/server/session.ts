// Times in milliseconds. The full, opaque session identifier (including its
// issue time) is looked up before the time suffix may be used for renewal.
const minute = 60000,
  day = 1440 * minute;
export const adminSession = { idle: 30 * minute, limit: 720 * minute };
export const memberSession = { idle: 7 * day, limit: 30 * day };
export function sessionClock(key: string, expiry: number, admin: boolean) {
  const policy = admin ? adminSession : memberSession;
  const issued = Number(/\.(\d{13})$/.exec(key)?.[1]);
  // Existing sessions have a fixed deadline. Never guess their creation time.
  const limit = issued ? issued + policy.limit : expiry;
  return { expiry, limit, idle: policy.idle, now: Date.now() };
}
