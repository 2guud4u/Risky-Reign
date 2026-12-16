/**
 * Structural sharing for a freshly parsed snapshot: every subtree of `next`
 * that deep-equals the one at the same path in `prev` is replaced by the
 * `prev` reference, and `prev` itself is returned when nothing changed. So
 * memos and effects keyed on an unchanged part (the board, a player) hold
 * across server updates. `next` is rewired in place; it must not be shared.
 */
export function shareStructure<T>(prev: T | null, next: T): T {
  if (prev === next) return next;
  if (typeof prev !== 'object' || typeof next !== 'object' || prev === null || next === null) return next;
  if (Array.isArray(prev) !== Array.isArray(next)) return next;
  const p = prev as Record<string, unknown>;
  const n = next as Record<string, unknown>;
  const keys = Object.keys(n);
  let same = keys.length === Object.keys(p).length;
  for (const k of keys) {
    const shared = shareStructure(p[k], n[k]);
    if (shared !== p[k] || !(k in p)) same = false;
    n[k] = shared;
  }
  return same ? prev : next;
}
