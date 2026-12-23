import { useSyncExternalStore } from 'react';

/**
 * A board-local scalar subscription: one closure value plus a listener set,
 * the same shape as DiceStore in DiceTray but for a single value. Only the
 * subscribing component re-renders when the value changes — the camera's
 * dirty/detail flags and the robber hover id update here on events/effects,
 * never during render, and never re-render the whole board.
 */
/** The stable handle `createBoardFeedback` returns: subscribe, read and
 *  update one scalar without React state. */
export interface BoardFeedback<T> {
  getSnapshot: () => T;
  subscribe: (notify: () => void) => () => void;
  set: (next: T) => void;
}

export function createBoardFeedback<T>(initial: T): BoardFeedback<T> {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => value,
    subscribe: (notify: () => void) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    set: (next: T) => {
      if (Object.is(value, next)) return;
      value = next;
      for (const fn of listeners) fn();
    },
  };
}

/** Subscribe a component to one scalar; the only re-render it causes. */
export function useBoardFeedback<T>(feedback: BoardFeedback<T>): T {
  return useSyncExternalStore(feedback.subscribe, feedback.getSnapshot);
}
