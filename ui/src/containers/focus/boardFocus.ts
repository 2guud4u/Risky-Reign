/**
 * Something that takes over the board camera (Battle focus): a battle, a
 * cannon shot, a wall gate. The camera locks on `point` and spans `viewSize`
 * board units across the shorter side of the area above the bottom bar
 * (the element marked `data-focus-bar`).
 */
export interface BoardFocusTarget {
  point: { x: number; y: number };
  viewSize: number;
  /** Soldiers drawn by the focus layer itself: the board must not draw them twice. */
  hiddenSoldierIds?: ReadonlySet<string>;
}
