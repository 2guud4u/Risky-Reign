/**
 * Per-room handles for phase, Wall gate and cannon-shot timers, keyed by
 * `${kind}:${roomId}`. The caller's token identifies the state being timed;
 * this map only owns arming, clearing and firing.
 */
type Entry = { handle: NodeJS.Timeout; token: unknown };

const timers = new Map<string, Entry>();

/**
 * Replace the room's `kind` timer: clears any handle already armed and
 * records `token` for `armedRoomTimer`. `onExpire` runs after `delayMs`
 * (unref'd — a timer must never keep the process alive).
 */
export function armRoomTimer(
  roomId: string,
  kind: string,
  delayMs: number,
  token: unknown,
  onExpire: () => void
): void {
  const key = `${kind}:${roomId}`;
  clearTimeout(timers.get(key)?.handle);
  const handle = setTimeout(() => {
    timers.delete(key);
    onExpire();
  }, delayMs);
  handle.unref?.();
  timers.set(key, { handle, token });
}

/** The token the room's `kind` timer was armed with (undefined when disarmed). */
export function armedRoomTimer(roomId: string, kind: string): unknown {
  return timers.get(`${kind}:${roomId}`)?.token;
}

/** Clear the room's `kind` timer if one is armed. */
export function disarmRoomTimer(roomId: string, kind: string): void {
  const key = `${kind}:${roomId}`;
  clearTimeout(timers.get(key)?.handle);
  timers.delete(key);
}
