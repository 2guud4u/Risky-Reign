import { useCallback, useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import {
  DETAIL_ZOOM_IN,
  FOCUS_DURATION_MS,
  MAX_ZOOM,
  BATTLE_MAX_ZOOM,
  MIN_ZOOM,
  PAN_THRESHOLD,
  PINCH_MIN_DIST,
  ZOOM_STEP,
} from '../constants';
import { beginPan, beginPinch, panStep, pinchStep, type GestureTouch, type PanGesture, type PinchGesture } from '../utils/viewportGestures';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The board's camera, in SVG board coordinates. The gesture module owns
 * contacts; this module advances the camera for an already claimed gesture.
 *
 * Pan/zoom are driven imperatively (writing the `viewBox` attribute on the svg
 * element) rather than through React state: a per-frame `setState` would
 * re-render the whole SVG subtree on every wheel tick and mousemove. React only
 * re-renders when `isDirty` flips (to show/hide the reset button). Because the
 * `viewBox` prop passed to the `<svg>` never changes after mount, React's
 * reconciler never overwrites the imperatively-set attribute.
 *
 * Wheel and double-click adjust zoom. `focusOn` and the fit/reset operations
 * are also used by board selections, without starting a gesture.
 *
 * `lockOn` pins the camera (a battle on the board): every user and selection
 * driven move is ignored until `unlock`, which returns to the view from
 * before the lock.
 */
export function useBoardViewport(
  svgRef: React.RefObject<SVGSVGElement>,
  baseSize: number,
  /** The svg's on-screen size. The view always shows at least `baseSize`
   *  board units on the shorter side and extends on the longer side, so the
   *  map fills the whole area instead of a letterboxed square. */
  screen: { w: number; h: number } | null,
  hasBoard: boolean
) {
  // Source of truth lives in refs so pan/zoom never triggers a React render.
  const zoomRef = useRef(1);
  const centerRef = useRef({ x: 0, y: 0 });
  // Handle of the in-flight focus animation, so a new gesture can cancel it.
  const animRef = useRef<number | null>(null);
  // Pending once-per-frame viewBox write (pan/wheel can fire many times a frame).
  const frameRef = useRef<number | null>(null);
  // Only the "viewport differs from fit" flag is React state (drives the
  // reset button). It flips at most once per gesture.
  const [isDirty, setIsDirty] = useState(false);
  const dirtyRef = useRef(false);
  const markDirty = useCallback((dirty: boolean) => {
    if (dirtyRef.current === dirty) return;
    dirtyRef.current = dirty;
    setIsDirty(dirty);
  }, []);
  // The view before a click-to-focus, so closing the selection can return to it.
  const savedViewRef = useRef<{ zoom: number; center: { x: number; y: number }; dirty: boolean } | null>(null);
  // Camera lock: while set, only lockOn/unlock may move the view.
  const [locked, setLocked] = useState(false);
  const lockedRef = useRef(false);
  // The view to return to when the lock lifts.
  const lockSavedRef = useRef<{ zoom: number; center: { x: number; y: number }; dirty: boolean } | null>(null);
  // Where the in-flight animateTo is heading (the lock saves it, not a mid-glide frame).
  const animTargetRef = useRef<{ zoom: number; center: { x: number; y: number } } | null>(null);
  const reduceMotion = useReducedMotion();

  // Half-extents of the view in board units at zoom 1. The shorter screen
  // side spans `baseSize`; the longer side spans proportionally more.
  const aspect = screen && screen.w > 0 && screen.h > 0 ? screen.w / screen.h : 1;
  const halfW = (aspect >= 1 ? baseSize * aspect : baseSize) / 2;
  const halfH = (aspect >= 1 ? baseSize : baseSize / aspect) / 2;
  const extentRef = useRef({ halfW, halfH });
  extentRef.current = { halfW, halfH };

  // Individual soldiers are visible only at or above the detail threshold.
  // Re-render only when crossing that boundary.
  const [detailed, setDetailed] = useState(false);
  const detailedRef = useRef(false);

  /** Write the current zoom/center to the svg's viewBox attribute. */
  const applyViewBox = useCallback(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const zoom = zoomRef.current;
    const { x, y } = centerRef.current;
    const { halfW: hw, halfH: hh } = extentRef.current;
    svg.setAttribute(
      'viewBox',
      `${x - hw / zoom} ${y - hh / zoom} ${(2 * hw) / zoom} ${(2 * hh) / zoom}`
    );
    const next = zoom >= DETAIL_ZOOM_IN;
    if (next !== detailedRef.current) {
      detailedRef.current = next;
      setDetailed(next);
    }
  }, [svgRef]);

  // Re-fit the view when the area resizes (keeps the current zoom/center).
  useEffect(() => {
    if (hasBoard) applyViewBox();
  }, [applyViewBox, halfW, halfH, hasBoard]);

  /** Coalesce viewBox writes to at most one per animation frame. */
  const scheduleViewBox = useCallback(() => {
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      applyViewBox();
    });
  }, [applyViewBox]);

  /** Screen pixels per board unit at the current zoom (reads layout — call once per gesture). */
  const pxPerBoard = useCallback(() => {
    const rect = svgRef.current?.getBoundingClientRect();
    return rect && rect.width > 0 ? rect.width / ((2 * extentRef.current.halfW) / zoomRef.current) : 1;
  }, [svgRef]);

  /** Stop an in-flight focus animation (any manual pan/zoom wins). */
  const cancelAnim = useCallback(() => {
    if (animRef.current !== null) cancelAnimationFrame(animRef.current);
    animRef.current = null;
    animTargetRef.current = null;
  }, []);

  const zoomBy = useCallback(
    (factor: number) => {
      if (lockedRef.current) return;
      cancelAnim();
      zoomRef.current = clamp(zoomRef.current * factor, MIN_ZOOM, MAX_ZOOM);
      scheduleViewBox();
      markDirty(true);
    },
    [scheduleViewBox, cancelAnim, markDirty]
  );

  const reset = useCallback(() => {
    if (lockedRef.current) return;
    cancelAnim();
    zoomRef.current = 1;
    centerRef.current = { x: 0, y: 0 };
    savedViewRef.current = null;
    applyViewBox();
    markDirty(false);
  }, [applyViewBox, cancelAnim, markDirty]);

  /** Ease the view to `point` at `zoom` over FOCUS_DURATION_MS. */
  const animateTo = useCallback(
    (point: { x: number; y: number }, zoom: number) => {
      cancelAnim();
      const fromZoom = zoomRef.current;
      const toZoom = clamp(zoom, MIN_ZOOM, lockedRef.current ? BATTLE_MAX_ZOOM : MAX_ZOOM);
      const from = { ...centerRef.current };
      animTargetRef.current = { zoom: toZoom, center: { ...point } };
      const start = performance.now();
      const ease = (t: number) => 1 - Math.pow(1 - t, 3); // easeOutCubic
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / FOCUS_DURATION_MS);
        const k = ease(t);
        // Interpolate zoom geometrically so the scale change feels uniform;
        // the last frame lands exactly on the target (the formula can come
        // out a hair under it, e.g. 3.9999999999999996, and miss thresholds).
        zoomRef.current = t < 1 ? fromZoom * Math.pow(toZoom / fromZoom, k) : toZoom;
        centerRef.current = t < 1 ? { x: from.x + (point.x - from.x) * k, y: from.y + (point.y - from.y) * k } : { ...point };
        applyViewBox();
        animRef.current = t < 1 ? requestAnimationFrame(step) : null;
        if (t >= 1) animTargetRef.current = null;
      };
      animRef.current = requestAnimationFrame(step);
    },
    [applyViewBox, cancelAnim]
  );

  /** Jump straight to `point` at `zoom` (reduced motion). */
  const snapTo = useCallback(
    (point: { x: number; y: number }, zoom: number) => {
      cancelAnim();
      zoomRef.current = clamp(zoom, MIN_ZOOM, lockedRef.current ? BATTLE_MAX_ZOOM : MAX_ZOOM);
      centerRef.current = { ...point };
      applyViewBox();
    },
    [applyViewBox, cancelAnim]
  );

  /**
   * Pin the camera on `point` at exactly `zoom` (eased, or snapped under
   * reduced motion). `insetPx` screen pixels at the bottom are covered (the
   * battle bar): the view is shifted so `point` sits in the middle of the
   * area above them. The first lock remembers the view to return to — the
   * pre-focus view if a selection had zoomed in, else the current target.
   * Locking again while locked only moves the camera.
   */
  const lockOn = useCallback(
    (point: { x: number; y: number }, zoom: number, insetPx = 0) => {
      if (!lockSavedRef.current) {
        const target = animTargetRef.current;
        lockSavedRef.current = savedViewRef.current ?? {
          zoom: target?.zoom ?? zoomRef.current,
          center: { ...(target?.center ?? centerRef.current) },
          dirty: dirtyRef.current,
        };
        savedViewRef.current = null;
      }
      lockedRef.current = true;
      setLocked(true);
      const toZoom = clamp(zoom, MIN_ZOOM, BATTLE_MAX_ZOOM);
      const width = svgRef.current?.getBoundingClientRect().width ?? 0;
      // Screen pixels per board unit once at `toZoom`.
      const ppb = width > 0 ? (width * toZoom) / (2 * extentRef.current.halfW) : 0;
      const center = ppb > 0 && insetPx > 0 ? { x: point.x, y: point.y + insetPx / 2 / ppb } : point;
      if (reduceMotion) snapTo(center, toZoom);
      else animateTo(center, toZoom);
    },
    [animateTo, snapTo, reduceMotion, svgRef]
  );

  /** Lift the lock and return to the view from before it (no-op if unlocked). */
  const unlock = useCallback(() => {
    if (!lockedRef.current) return;
    lockedRef.current = false;
    setLocked(false);
    const saved = lockSavedRef.current;
    lockSavedRef.current = null;
    if (!saved) return;
    if (reduceMotion) snapTo(saved.center, saved.zoom);
    else animateTo(saved.center, saved.zoom);
    markDirty(saved.dirty);
  }, [animateTo, snapTo, markDirty, reduceMotion]);

  /**
   * Smoothly move the view to center `point` (board coordinates) at `zoom`
   * (never zooming out: the current zoom is kept if it is already closer).
   * The view before the first focus is remembered so `restoreView` can return
   * to it; focusing again (another selection) keeps that original view.
   */
  const focusOn = useCallback(
    (point: { x: number; y: number }, zoom: number) => {
      if (lockedRef.current) return;
      if (!savedViewRef.current) {
        savedViewRef.current = { zoom: zoomRef.current, center: { ...centerRef.current }, dirty: dirtyRef.current };
      }
      animateTo(point, Math.max(zoomRef.current, zoom));
      markDirty(true);
    },
    [animateTo, markDirty]
  );

  /** Glide back to the view from before the first `focusOn` (no-op if none). */
  const restoreView = useCallback(() => {
    if (lockedRef.current) return;
    const saved = savedViewRef.current;
    if (!saved) return;
    savedViewRef.current = null;
    animateTo(saved.center, saved.zoom);
    markDirty(saved.dirty);
  }, [animateTo, markDirty]);

  /** Glide to the full-board view (zoom 1, centered) — e.g. picking a hex
      while moving the robber needs every target on screen at once. */
  const fitView = useCallback(() => {
    if (lockedRef.current) return;
    animateTo({ x: 0, y: 0 }, 1);
    markDirty(false);
  }, [animateTo, markDirty]);

  /**
   * Glide to the smallest view containing every `point` (board coords) plus
   * `pad` units of margin — sail pick mode frames the ship with all its
   * reachable targets. Zooms out (or in) exactly to the box, and the saved
   * pre-focus view is left untouched.
   */
  const zoomToFit = useCallback(
    (points: { x: number; y: number }[], pad = 0) => {
      if (points.length === 0 || lockedRef.current) return;
      const xs = points.map((p) => p.x);
      const ys = points.map((p) => p.y);
      const { halfW: hw, halfH: hh } = extentRef.current;
      const zoom = Math.min(
        MAX_ZOOM,
        hw / Math.max((Math.max(...xs) - Math.min(...xs)) / 2 + pad, 1e-6),
        hh / Math.max((Math.max(...ys) - Math.min(...ys)) / 2 + pad, 1e-6)
      );
      // Instant (not the eased animateTo): entering pick mode shouldn't be
      // cancellable by an in-flight focus animation or a stalled frame loop.
      cancelAnim();
      zoomRef.current = zoom;
      centerRef.current = {
        x: (Math.min(...xs) + Math.max(...xs)) / 2,
        y: (Math.min(...ys) + Math.max(...ys)) / 2,
      };
      applyViewBox();
      markDirty(true);
    },
    [applyViewBox, cancelAnim, markDirty]
  );

  /** Drop the remembered pre-focus view — sail pick mode keeps its zoomed-out frame. */
  const forgetView = useCallback(() => {
    savedViewRef.current = null;
  }, []);

  const onDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      if (lockedRef.current) return;
      if (e.shiftKey) reset();
      else zoomBy(ZOOM_STEP);
    },
    [reset, zoomBy]
  );

  const startPan = useCallback((at: GestureTouch) => {
    return beginPan(at, centerRef.current.x, centerRef.current.y);
  }, []);

  const panTo = useCallback((pan: PanGesture, at: GestureTouch): PanGesture => {
    if (lockedRef.current) return pan;
    const next = panStep(pan, at, PAN_THRESHOLD, centerRef.current, pxPerBoard);
    if (!next) return pan;
    if (!pan.active) cancelAnim();
    centerRef.current = next.center;
    scheduleViewBox();
    markDirty(true);
    return next.pan;
  }, [cancelAnim, markDirty, pxPerBoard, scheduleViewBox]);

  const startPinch = useCallback((a: GestureTouch, b: GestureTouch) => {
    if (!lockedRef.current) cancelAnim();
    return beginPinch(a, b, centerRef.current, zoomRef.current);
  }, [cancelAnim]);

  const pinchTo = useCallback((pinch: PinchGesture, a: GestureTouch, b: GestureTouch): PinchGesture => {
    if (lockedRef.current) return pinch;
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return pinch;
    const next = pinchStep(pinch, a, b, rect, extentRef.current.halfW, PINCH_MIN_DIST, MIN_ZOOM, MAX_ZOOM);
    if (!next) return pinch;
    zoomRef.current = next.zoom;
    centerRef.current = next.center;
    scheduleViewBox();
    markDirty(true);
    return next.pinch;
  }, [markDirty, scheduleViewBox, svgRef]);

  useEffect(() => {
    if (!hasBoard) return;
    // A native non-passive listener keeps the wheel from also scrolling the page.
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomBy(e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP);
    };
    const svg = svgRef.current;
    svg?.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      svg?.removeEventListener('wheel', onWheel);
      cancelAnim();
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    };
  }, [svgRef, zoomBy, cancelAnim, hasBoard]);

  return {
    reset,
    /** Locked views have no reset: the battle owns the camera. */
    isDirty: isDirty && !locked,
    /** True while `lockOn` pins the camera. */
    locked,
    lockOn,
    unlock,
    /** True at or above DETAIL_ZOOM_IN; otherwise render count badges. */
    detailed,
    // Starting viewBox; after mount the attribute is driven imperatively and
    // re-applied on resize by the effect above.
    viewBox: `${-halfW} ${-halfH} ${2 * halfW} ${2 * halfH}`,
    onDoubleClick,
    focusOn,
    restoreView,
    fitView,
    zoomToFit,
    forgetView,
    startPan,
    panTo,
    startPinch,
    pinchTo,
  };
}
