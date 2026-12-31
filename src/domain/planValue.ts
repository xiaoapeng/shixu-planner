// Persisted objects may return in schema order. Array indices (including
// each day of a development or repair profile) are part of the value.
export function samePlanValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++)
      if (!samePlanValue(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const keys = Object.keys(a).filter((k) => Reflect.get(a, k) !== undefined);
  return (
    keys.length ===
      Object.keys(b).filter((k) => Reflect.get(b, k) !== undefined).length &&
    keys.every(
      (k) =>
        Object.hasOwn(b, k) &&
        samePlanValue(Reflect.get(a, k), Reflect.get(b, k)),
    )
  );
}
