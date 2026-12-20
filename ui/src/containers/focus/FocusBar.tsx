import React, { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';

/**
 * Registry of the Battle focus bottom bar (battle, cannon shot, wall gate).
 * Each bar puts `useFocusBarRef()` on its visible panel; the board reads how
 * much of it the bar covers with `useFocusBarInset()` and frames the focus
 * above it. While one bar exits and the next mounts, the last registered
 * mounted bar wins.
 */

interface FocusBarActions {
  register: (el: HTMLElement) => void;
  unregister: (el: HTMLElement) => void;
}

const FocusBarActionsContext = createContext<FocusBarActions | null>(null);
const FocusBarElementContext = createContext<HTMLElement | null>(null);

export const FocusBarProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [bars, setBars] = useState<readonly HTMLElement[]>([]);
  const actions = useMemo<FocusBarActions>(
    () => ({
      register: (el) => setBars((prev) => [...prev.filter((b) => b !== el), el]),
      unregister: (el) => setBars((prev) => (prev.includes(el) ? prev.filter((b) => b !== el) : prev)),
    }),
    []
  );
  const current = bars.length > 0 ? bars[bars.length - 1] : null;
  return (
    <FocusBarActionsContext.Provider value={actions}>
      <FocusBarElementContext.Provider value={current}>{children}</FocusBarElementContext.Provider>
    </FocusBarActionsContext.Provider>
  );
};

/** Stable callback ref for a bar's visible panel: registers it while mounted. */
export function useFocusBarRef(): (el: HTMLElement | null) => void {
  const actions = useContext(FocusBarActionsContext);
  const registered = useRef<HTMLElement | null>(null);
  return useCallback(
    (el: HTMLElement | null) => {
      if (registered.current === el) return;
      if (registered.current) actions?.unregister(registered.current);
      registered.current = el;
      if (el) actions?.register(el);
    },
    [actions]
  );
}

/**
 * Viewport top of `el` once its bar frame's slide-in settles: translations on
 * `el` and its ancestors up to the fixed frame are taken out, so a measure
 * mid-animation matches the resting layout.
 */
function restingTop(el: HTMLElement): number {
  let top = el.getBoundingClientRect().top;
  if (typeof DOMMatrixReadOnly === 'undefined') return top;
  for (let n: HTMLElement | null = el; n; n = n.parentElement) {
    const style = getComputedStyle(n);
    if (style.transform && style.transform !== 'none') top -= new DOMMatrixReadOnly(style.transform).m42;
    if (style.position === 'fixed') break;
  }
  return top;
}

/**
 * Pixels of `container` covered by the registered bar, measured from the
 * bar's top to the container's bottom (so the bar frame's safe-area padding
 * counts). 0 with no bar. Re-measured as the bar or container resizes.
 */
export function useFocusBarInset(container: HTMLElement | null): number {
  const bar = useContext(FocusBarElementContext);
  const [inset, setInset] = useState(0);
  useLayoutEffect(() => {
    if (!bar || !container) {
      setInset(0);
      return;
    }
    const measure = () =>
      setInset(Math.max(0, Math.round(container.getBoundingClientRect().bottom - restingTop(bar))));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    observer.observe(container);
    return () => observer.disconnect();
  }, [bar, container]);
  return inset;
}
