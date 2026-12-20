import React, { useEffect, useRef } from 'react';
import { useReducedMotion } from 'motion/react';
import { RESOURCES, ResourceKey } from 'common';
import { RESOURCE_ICONS } from '../utils/resourceIcons';
import { FlyIcon } from '../types/flyIcon';
import GameIcon from './ui/GameIcon';

let nextId = 0;
export const nextIconId = (): number => nextId++;

/**
 * Convert an SVG-space point (the board's pre-projection coordinate space) to
 * screen coordinates using the SVG's current transform matrix. Returns null
 * if the SVG has no CTM (e.g. not yet laid out).
 */
export function toScreen(
  svg: SVGSVGElement,
  x: number,
  y: number
): { x: number; y: number } | null {
  const ctm = svg.getScreenCTM();
  if (!ctm) return null;
  const pt = svg.createSVGPoint();
  pt.x = x;
  pt.y = y;
  const p = pt.matrixTransform(ctm);
  return { x: p.x, y: p.y };
}

/**
 * Resolve the resource anchor point: the center of the fanned card for
 * `resource` (falling back to the whole hand section when that card isn't
 * dealt — count 0 renders no card), then the pull tab while the hand is
 * collapsed, then the screen center.
 */
export function resolveResourceAnchor(
  onResolve: (center: { x: number; y: number }) => void,
  resource?: string
): void {
  const centerOf = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  };
  if (resource) {
    const card = document.querySelector(`[data-resource-card="${resource}"]`);
    if (card) {
      onResolve(centerOf(card));
      return;
    }
  }
  const section = document.querySelector('[data-resource-section]');
  if (section && section.getAttribute('aria-hidden') !== 'true') {
    onResolve(centerOf(section));
    return;
  }
  // Collapsed or combat-hidden: the section sits below the viewport, so fly
  // to the pull tab (the one part of the hand still on screen) instead.
  const tab = document.querySelector('[data-hand-pull-tab]');
  if (tab) {
    onResolve(centerOf(tab));
    return;
  }
  if (section) {
    onResolve(centerOf(section));
    return;
  }
  onResolve({ x: window.innerWidth / 2, y: window.innerHeight / 2 });
}

/**
 * One icon per unit of each resource (in `RESOURCES` order), staggered so the
 * icons fly one after another instead of stacking. `pointFor` gives the screen
 * source and target for a resource (the gain layer resolves these per resource;
 * the spend layer returns the same pair for all). `staggerMs` is the delay
 * between successive launches.
 */
export function buildFlightIcons(
  counts: Partial<Record<ResourceKey, number>>,
  pointFor: (resource: ResourceKey) => { source: { x: number; y: number }; target: { x: number; y: number } },
  staggerMs: number
): FlyIcon[] {
  const icons: FlyIcon[] = [];
  let staggerIdx = 0;
  for (const resource of RESOURCES) {
    const count = counts[resource] ?? 0;
    if (count <= 0) continue;
    const { source, target } = pointFor(resource);
    for (let i = 0; i < count; i++) {
      icons.push({
        id: nextIconId(),
        resource,
        sourceX: source.x,
        sourceY: source.y,
        targetX: target.x,
        targetY: target.y,
        delay: staggerIdx++ * staggerMs,
      });
    }
  }
  return icons;
}

/**
 * A resource icon that flies from its source point to the target point, then
 * reports itself done so the parent can remove it.
 */
export const FlyIconView: React.FC<{
  icon: FlyIcon;
  duration: number;
  onDone: (id: number) => void;
}> = ({ icon, duration, onDone }) => {
  const ref = useRef<HTMLDivElement>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    // Reduced motion: no travel. The tray's own count change is the feedback.
    if (reduceMotion) {
      doneRef.current(icon.id);
      return;
    }
    const el = ref.current;
    if (!el) return;
    const anim = el.animate(
      [
        {
          transform: `translate(${icon.sourceX}px, ${icon.sourceY}px) scale(1)`,
          opacity: 1,
        },
        {
          transform: `translate(${icon.targetX}px, ${icon.targetY}px) scale(0.9)`,
          opacity: 1,
          offset: 0.85,
        },
        {
          transform: `translate(${icon.targetX}px, ${icon.targetY}px) scale(0.4)`,
          opacity: 0,
        },
      ],
      {
        duration,
        delay: icon.delay,
        easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
        fill: 'forwards',
      }
    );
    anim.onfinish = () => doneRef.current(icon.id);
    return () => anim.cancel();
  }, [icon, duration, reduceMotion]);

  return (
    <div
      ref={ref}
      className="fixed left-0 top-0 z-[60] pointer-events-none will-change-transform"
      style={{ transform: `translate(${icon.sourceX}px, ${icon.sourceY}px)`, opacity: 0 }}
    >
      <GameIcon name={RESOURCE_ICONS[icon.resource]} size={26} className="drop-shadow" />
    </div>
  );
};
