/**
 * Something that takes over the board camera (Battle focus): a battle, a
 * cannon shot, a wall gate. The camera locks on `point` and spans `viewSize`
 * board units across the shorter side of the area above the bottom bar
 * (the element marked `data-focus-bar`).
 */
export interface BoardFocusTarget {
  /** Stable through rolls, replays and bar resizes, for one-event viewing. */
  eventId: string;
  participant: boolean;
  point: { x: number; y: number };
  viewSize: number;
  /** Set while the focus is a fight: the only board soldiers still drawn.
   *  Everyone else steps off the board until it ends, and the fight's own
   *  troops are drawn by the focus layer. Unset: every soldier stays drawn. */
  shownSoldierIds?: ReadonlySet<string>;
}

/** A fight whose layer draws every soldier involved: the board shows none. */
export const NO_SOLDIERS: ReadonlySet<string> = new Set();
