import { Board, SoldierObj } from 'common';
import {
  CREW_PANEL_ROW_SPACING,
  FORMATION_COLS,
  TROOP_ART,
} from '../constants';
import { troopArtKind, packRanks, FormationSoldier } from './garrisonFormation';

/** One drawn crew member: its sprite box center and size, in board coordinates. */
export type CrewSoldier = FormationSoldier;

/**
 * Lay out a ship's crew as a compact formation above the hull: one rank per
 * owner, packed with the same slot grid as a land garrison (packRanks) —
 * cannons lead (each taking two slots), then healthy infantry, then injured,
 * wrapping at FORMATION_COLS slots per row. The formation is centered on
 * `anchor` and returned in board coordinates — the caller scales it by
 * CREW_PANEL_SCALE about the anchor so it sits on the deck.
 *
 * Unlike land garrisons there is no count pill: the ship's capacity bounds the
 * crew, so every member is always drawn.
 */
export function layoutCrewFormation(
  board: Board,
  shipId: string,
  anchor: { x: number; y: number }
): CrewSoldier[] {
  const crew = Object.values(board.soldiers ?? {}).filter((s) => s.aboardShipId === shipId);
  if (crew.length === 0) return [];

  // One rank stack per owner (crew are grouped by owner like a land garrison).
  const byOwner = new Map<string, SoldierObj[]>();
  for (const s of crew) {
    const arr = byOwner.get(s.owner) ?? [];
    arr.push(s);
    byOwner.set(s.owner, arr);
  }

  // Stack the owners' ranks: the front rank (bottom) nearest the anchor, later
  // ranks above it. Center the whole formation horizontally on the anchor.
  const out: CrewSoldier[] = [];
  let rankIdx = 0;
  for (const group of byOwner.values()) {
    const ranks = packRanks(group, FORMATION_COLS);
    const widest = Math.max(...ranks.map((r) => r.width));
    for (const rank of ranks) {
      // Feet of this rank, above the anchor: each rank behind sits one row
      // spacing higher.
      const feetY = anchor.y - rankIdx * CREW_PANEL_ROW_SPACING;
      rank.troops.forEach((s, col) => {
        const art = troopArtKind(s);
        const { w, h } = TROOP_ART[art];
        out.push({
          soldier: s,
          art,
          x: anchor.x - widest / 2 + rank.offsets[col],
          y: feetY - h / 2,
          w,
          h,
        });
      });
      rankIdx++;
    }
  }
  return out;
}