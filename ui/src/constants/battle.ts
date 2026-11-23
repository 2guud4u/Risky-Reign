/**
 * Battle window layout constants: formation offsets and troop sizes. Art
 * constants (sprite crops, label sizes) live in `components/battle/constants.ts`.
 */


/** Distance of each side's formation from the vertex center (world units). */
export const SIDE_OFFSET = 130;
/** Rolled troops stop this far inside the center clash line while rolling. */
export const CENTER_GAP = 15;
/** Distance from the clash line where a pair fights its duel (and where the
 *  front line stands once the round resolves — the armies line up at the
 *  animation's spots so the replay starts with no shuffle). */
export const FIGHT_GAP = 30;
export const ROW_H = 34;
/** Troop circle radius. */
export const TROOP_R = 26;
/** Small soldier dot radius — matches how garrisoned soldiers are drawn in MiniView. */
export const SOLDIER_DOT_R = 6;
/** Horizontal spacing between columns of the waiting line. */
export const COL_W = 34;
/** Maximum troops in a single column of the waiting line. */
export const SIDE_COL_MAX = 6;
