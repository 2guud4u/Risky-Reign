/**
 * Display constants for the battle window's troops and mini-map. Layout
 * constants (spacing, radii, drop thresholds) live in `src/constants/`; these
 * are local to the battle window's SVG art.
 */

/** Minimum render size for the enlarged battle mini-map (MiniView). */
export const BATTLE_MINI_MIN_VIEW_SIZE = 300;

/** Opacity of a dead troop's icon. */
export const DEAD_TROOP_OPACITY = 0.4;

/** Vertical lift of a soldier icon, as a multiple of TROOP_R. */
export const SOLDIER_ICON_LIFT = 1.15;

/** Healthy-soldier figure height, as a multiple of TROOP_R. Every other troop
 *  sprite is sized relative to it by `TROOP_ART` (people-matched). */
export const SOLDIER_ICON_HEIGHT = 2.3;

/**
 * Bobbing finger beside the next troop to roll (pointing in from its open
 * side): glyph size and gap from the figure's edge (SVG px).
 */
export const ROLL_FINGER_SIZE = 30;
export const ROLL_FINGER_GAP = 2;

/** Size of the × on a dead troop. */
export const TROOP_LABEL_SIZE = 10;

/** Edge of a troop's rolled die, lying beside it. */
export const TROOP_DIE_SIZE = 18;
/** Die center's distance from its troop, away from the clash line. */
export const TROOP_DIE_OFFSET = 32;

/** Dark outline around a troop's × (drawn under the white fill). */
export const TROOP_LABEL_OUTLINE = 'rgba(17, 24, 39, 0.9)';
export const TROOP_LABEL_OUTLINE_WIDTH = 3;
