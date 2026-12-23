import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DETAIL_ZOOM_IN,
  LIVE_MAX_SCALE,
  MAX_ZOOM,
  MIN_ZOOM,
  PAN_THRESHOLD,
  PINCH_MIN_DIST,
  VIEW_SETTLE_MS,
  ZOOM_STEP,
} from '../constants';
import { createBoardFeedback } from '../board/feedback';
import { beginPan, beginPinch, panStep, pinchStep, type GestureTouch, type PanGesture, type PinchGesture, type ViewportRect } from '../utils/viewportGestures';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * The centroid of a map's hex positions in board units. The standard board's
 * hexes are symmetric around the origin, so this is (0, 0); a customized map
 * (Westeros, an editor draft) sits wherever its layout puts it, so the reset
 * view must be computed from the real tiles instead of assumed. Empty input
 * falls back to the origin (the standard board's center).
 */
export function mapCenter(hexes: ReadonlyArray<{ x: number; y: number }> | null): { x: number; y: number } {
  if (!hexes || hexes.length === 0) return { x: 0, y: 0 };
  let x = 0;
  let y = 0;
  for (const hex of hexes) {
    x += hex.x;
    y += hex.y;
  }
  return { x: x / hexes.length, y: y / hexes.length };
}

/**
 * The board's camera, in SVG board coordinates. The gesture module owns
 * contacts; this module advances the camera for an already claimed gesture.
 *
 * Pan/zoom are driven imperatively rather than through React state: a
 * per-frame `setState` would re-render the whole SVG subtree on every wheel
 * tick and mousemove. While the camera moves, each frame only sets a CSS
 * `transform` on the svg; the `viewBox` attribute — whose
 * every change repaints the whole board — is written once the motion settles,
 * and whenever the transform would stretch the last paint too far. React only
 * re-renders when `isDirty` flips (to show/hide the reset button). Because
 * the `viewBox` prop passed to the `<svg>` never changes after mount, React's
 * reconciler never overwrites the imperatively-set attribute.
 *
 * Only gestures move the board continuously. Temporary close-ups share one
 * return view: a battle can take over a selection, and a manual move after
 * selection makes the player's new framing permanent.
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
  // The board's own center (hex centroid): reset returns here, not to the
  // origin, so a customized map is re-centered instead of thrown off-view.
  const homeCenterRef = useRef({ x: 0, y: 0 });
  // Pending once-per-frame viewBox write (pan/wheel can fire many times a frame).
  const frameRef = useRef<number | null>(null);
  // The "viewport differs from fit" flag (drives the reset button) lives in
  // a board-local feedback scalar: only its subscribing control re-renders
  // when it flips, never the whole board. It flips at most once per gesture.
  const dirty = useRef(createBoardFeedback(false)).current;
  const savedViewRef = useRef<{ zoom: number; center: { x: number; y: number } } | null>(null);
  const [locked, setLocked] = useState(false);
  const lockedRef = useRef(false);

  // Half-extents of the view in board units at zoom 1. The shorter screen
  // side spans `baseSize`; the longer side spans proportionally more.
  const aspect = screen && screen.w > 0 && screen.h > 0 ? screen.w / screen.h : 1;
  const halfW = (aspect >= 1 ? baseSize * aspect : baseSize) / 2;
  const halfH = (aspect >= 1 ? baseSize : baseSize / aspect) / 2;
  const width = screen && screen.w > 0 ? screen.w : 0;
  const extentRef = useRef({ halfW, halfH, width });
  extentRef.current = { halfW, halfH, width };

  // Individual soldiers are visible only at or above the detail threshold.
  // Its subscribers (the detail layers) re-render only when crossing that
  // boundary — never the whole board.
  const detail = useRef(createBoardFeedback(false)).current;

  // The view the viewBox attribute holds (what is painted), the transform
  // that carries it to the live view while the camera moves, and the timer
  // that commits the live view once it rests.
  const shownRef = useRef({ zoom: 1, x: 0, y: 0 });
  const liveRef = useRef<{ tx: number; ty: number; s: number } | null>(null);
  const settleRef = useRef<number | null>(null);
  const mousePanningRef = useRef(false);

  const cancelSettle = useCallback(() => {
    if (settleRef.current === null) return;
    window.clearTimeout(settleRef.current);
    settleRef.current = null;
  }, []);

  const syncDetail = useCallback(() => {
    detail.set(zoomRef.current >= DETAIL_ZOOM_IN);
  }, [detail]);

  /** The svg's on-screen box as laid out, with the live transform undone. */
  const layoutRect = useCallback((): ViewportRect | null => {
    const r = svgRef.current?.getBoundingClientRect();
    const live = liveRef.current;
    if (!r || !live) return r ?? null;
    const width = r.width / live.s;
    const height = r.height / live.s;
    return {
      left: r.left + r.width / 2 - live.tx - width / 2,
      top: r.top + r.height / 2 - live.ty - height / 2,
      width,
      height,
    };
  }, [svgRef]);

  /** Paint the current zoom/center: write the viewBox, drop the transform. */
  const applyViewBox = useCallback(() => {
    cancelSettle();
    const svg = svgRef.current;
    if (!svg) return;
    const zoom = zoomRef.current;
    const { x, y } = centerRef.current;
    const { halfW: hw, halfH: hh } = extentRef.current;
    svg.setAttribute(
      'viewBox',
      `${x - hw / zoom} ${y - hh / zoom} ${(2 * hw) / zoom} ${(2 * hh) / zoom}`
    );
    shownRef.current = { zoom, x, y };
    if (liveRef.current) {
      liveRef.current = null;
      svg.style.transform = '';
      svg.style.willChange = '';
      svg.style.overflow = '';
    }
    syncDetail();
  }, [svgRef, syncDetail, cancelSettle]);

  /** Show the current zoom/center without repainting: transform the last
   *  paint onto it. Falls back to a real paint when there is no layout to
   *  measure, or the paint would be stretched past LIVE_MAX_SCALE. */
  const applyLive = useCallback(() => {
    const svg = svgRef.current;
    const { halfW, width } = extentRef.current;
    const layoutWidth = width || layoutRect()?.width || 0;
    const shown = shownRef.current;
    const s = zoomRef.current / shown.zoom;
    if (!svg || layoutWidth <= 0 || s > LIVE_MAX_SCALE || s < 1 / LIVE_MAX_SCALE) {
      applyViewBox();
      return;
    }
    // Screen pixels per board unit in the painted view.
    const ppb = (layoutWidth * shown.zoom) / (2 * halfW);
    const tx = (shown.x - centerRef.current.x) * ppb * s;
    const ty = (shown.y - centerRef.current.y) * ppb * s;
    if (!liveRef.current) {
      // Its own layer for the move, and the board past the old frame's edge
      // stays drawn (the container clips it) so a pan reveals no blank strip.
      svg.style.willChange = 'transform';
      svg.style.overflow = 'visible';
    }
    svg.style.transform = `translate(${tx}px, ${ty}px) scale(${s})`;
    liveRef.current = { tx, ty, s };
    syncDetail();
  }, [svgRef, layoutRect, applyViewBox, syncDetail]);

  /** Commit the live view shortly after the camera stops moving. */
  const settleSoon = useCallback(() => {
    settleRef.current = window.setTimeout(applyViewBox, VIEW_SETTLE_MS);
  }, [applyViewBox]);

  // Re-fit the view when the area resizes (keeps the current zoom/center).
  useEffect(() => {
    if (hasBoard) applyViewBox();
  }, [applyViewBox, halfW, halfH, hasBoard]);

  /** Coalesce camera moves to at most one per animation frame. */
  const scheduleViewBox = useCallback(() => {
    cancelSettle();
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      applyLive();
      if (!mousePanningRef.current && liveRef.current) settleSoon();
    });
  }, [cancelSettle, applyLive, settleSoon]);

  /** Screen pixels per board unit at the current zoom, sampled at activation. */
  const pxPerBoard = useCallback(() => {
    const { halfW, width } = extentRef.current;
    const layoutWidth = width || layoutRect()?.width || 0;
    return layoutWidth > 0 ? layoutWidth / ((2 * halfW) / zoomRef.current) : 1;
  }, [layoutRect]);

  const rememberView = useCallback(() => {
    savedViewRef.current ??= { zoom: zoomRef.current, center: centerRef.current };
  }, []);

  const forgetView = useCallback(() => {
    savedViewRef.current = null;
  }, []);

  const snapTo = useCallback((center: { x: number; y: number }, zoom: number) => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    mousePanningRef.current = false;
    centerRef.current = center;
    zoomRef.current = zoom;
    applyViewBox();
    const home = homeCenterRef.current;
    dirty.set(zoom !== 1 || center.x !== home.x || center.y !== home.y);
  }, [applyViewBox, dirty]);

  const zoomBy = useCallback((factor: number) => {
    if (lockedRef.current) return;
    const zoom = clamp(zoomRef.current * factor, MIN_ZOOM, MAX_ZOOM);
    if (zoom === zoomRef.current) return;
    forgetView();
    zoomRef.current = zoom;
    scheduleViewBox();
    dirty.set(true);
  }, [scheduleViewBox, forgetView, dirty]);

  const reset = useCallback(() => {
    if (lockedRef.current) return;
    forgetView();
    const { x, y } = homeCenterRef.current;
    snapTo({ x, y }, 1);
  }, [forgetView, snapTo]);

  /** Point the camera home at the board's center (the reset target). Call
   *  whenever the board changes so reset frames the current map. */
  const setHomeCenter = useCallback((base: { hexes: Record<string, { position: { x: number; y: number } }> } | null) => {
    homeCenterRef.current = mapCenter(base ? Object.values(base.hexes).map((h) => h.position) : null);
  }, []);

  const restoreView = useCallback(() => {
    const saved = savedViewRef.current;
    if (lockedRef.current || !saved) return;
    forgetView();
    snapTo(saved.center, saved.zoom);
  }, [forgetView, snapTo]);

  /** Frame the fight in the usable area above its bar. Changes to the
   *  formation or bar must not replace the original return view. */
  const lockOn = useCallback(
    (point: { x: number; y: number }, zoom: number, insetPx = 0) => {
      rememberView();
      lockedRef.current = true;
      setLocked(true);
      const toZoom = clamp(zoom, MIN_ZOOM, MAX_ZOOM);
      const width = layoutRect()?.width ?? 0;
      const ppb = (width * toZoom) / (2 * extentRef.current.halfW);
      const center = ppb > 0 && insetPx > 0 ? { x: point.x, y: point.y + insetPx / 2 / ppb } : point;
      snapTo(center, toZoom);
    },
    [rememberView, snapTo, layoutRect]
  );

  const unlock = useCallback(() => {
    if (!lockedRef.current) return;
    lockedRef.current = false;
    setLocked(false);
    restoreView();
  }, [restoreView]);

  /** Reveal individual troops only when their badge hides them. At detail
   *  zoom, keep the current framing unless the formation would be clipped. */
  const focusOn = useCallback((point: { x: number; y: number }, zoom: number, margin: number) => {
    if (lockedRef.current) return;
    const current = zoomRef.current;
    const { halfW, halfH } = extentRef.current;
    if (current >= DETAIL_ZOOM_IN &&
        Math.abs(point.x - centerRef.current.x) + margin <= halfW / current &&
        Math.abs(point.y - centerRef.current.y) + margin <= halfH / current) return;
    rememberView();
    snapTo(point, current >= DETAIL_ZOOM_IN ? current : zoom);
  }, [rememberView, snapTo]);

  /** Frame all sail targets only if the current view cuts some off.
   *  Cancel restores the view; a committed sail calls forgetView. */
  const zoomToFit = useCallback(
    (points: { x: number; y: number }[], pad = 0) => {
      if (points.length === 0 || lockedRef.current) return;
      let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
      for (const { x, y } of points) {
        left = Math.min(left, x - pad);
        right = Math.max(right, x + pad);
        top = Math.min(top, y - pad);
        bottom = Math.max(bottom, y + pad);
      }
      const { halfW, halfH } = extentRef.current;
      const { x, y } = centerRef.current;
      const zoom = zoomRef.current;
      if (left >= x - halfW / zoom && right <= x + halfW / zoom &&
          top >= y - halfH / zoom && bottom <= y + halfH / zoom) return;
      rememberView();
      snapTo({ x: (left + right) / 2, y: (top + bottom) / 2 },
        clamp(Math.min(2 * halfW / (right - left), 2 * halfH / (bottom - top)), MIN_ZOOM, zoom));
    },
    [rememberView, snapTo]
  );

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

  const panTo = useCallback((pan: PanGesture, at: PointerEvent): PanGesture => {
    const mouse = at.pointerType === 'mouse';
    // A camera cut invalidates the held pan's origin.
    if (lockedRef.current || (mouse && pan.active && !mousePanningRef.current)) return pan;
    const next = panStep(pan, at, PAN_THRESHOLD, centerRef.current, pxPerBoard, mouse ? 'press' : 'activation');
    if (!next) return pan;
    if (!pan.active) {
      if (mouse) mousePanningRef.current = true;
      forgetView();
      dirty.set(true);
    }
    centerRef.current = next.center;
    scheduleViewBox();
    return next.pan;
  }, [forgetView, pxPerBoard, scheduleViewBox, dirty]);

  const endMousePan = useCallback(() => {
    if (!mousePanningRef.current) return;
    mousePanningRef.current = false;
    if (frameRef.current === null && liveRef.current) settleSoon();
  }, [settleSoon]);

  const startPinch = useCallback((a: GestureTouch, b: GestureTouch) => {
    return beginPinch(a, b, centerRef.current, zoomRef.current);
  }, []);

  const pinchTo = useCallback((pinch: PinchGesture, a: GestureTouch, b: GestureTouch): PinchGesture => {
    if (lockedRef.current) return pinch;
    const rect = layoutRect();
    if (!rect || rect.width <= 0) return pinch;
    const next = pinchStep(pinch, a, b, rect, extentRef.current.halfW, PINCH_MIN_DIST, MIN_ZOOM, MAX_ZOOM);
    if (!next) return pinch;
    forgetView();
    zoomRef.current = next.zoom;
    centerRef.current = next.center;
    scheduleViewBox();
    dirty.set(true);
    return next.pinch;
  }, [forgetView, scheduleViewBox, layoutRect, dirty]);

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
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
      mousePanningRef.current = false;
      cancelSettle();
    };
  }, [svgRef, zoomBy, hasBoard, cancelSettle]);

  return {
    reset,
    setHomeCenter,
    /** Locked views have no reset: the battle owns the camera. */
    dirty,
    /** True while `lockOn` pins the camera. */
    locked,
    lockOn,
    unlock,
    /** True at or above DETAIL_ZOOM_IN; otherwise render count badges. */
    detail,
    // Starting viewBox; after mount the attribute is driven imperatively and
    // re-applied on resize by the effect above.
    viewBox: `${-halfW} ${-halfH} ${2 * halfW} ${2 * halfH}`,
    onDoubleClick,
    focusOn,
    restoreView,
    zoomToFit,
    forgetView,
    startPan,
    panTo,
    endMousePan,
    startPinch,
    pinchTo,
  };
}
