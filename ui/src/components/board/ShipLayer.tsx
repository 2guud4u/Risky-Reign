import React from 'react';
import { Board, PixelCoord, ShipObj, SoldierObj, troopsAboard } from 'common';
import {
  BOARD_VERTEX_SIZE,
  CREW_PANEL_SCALE,
  CREW_PANEL_PAD,
  CREW_PANEL_GAP,
  CREW_PLANK_H,
} from '../../constants';
import { TintedSprite } from '../TintedSprite';
import { SHIP_ART, SHIP_UNCLAIMED_ART } from '../../utils/tintedArt';
import { C } from '../../theme';
import { PIECE_OUTLINE_R } from './PieceOutline';
import { layoutCrewFormation, CrewSoldier } from '../../utils/crewFormation';
import { layoutShipStack } from '../../utils/shipStackLayout';
import SoldierGroup from '../SoldierGroup';
import { GarrisonArmy } from '../../utils/garrisonFormation';

/** Ship sprite width, in multiples of the vertex dot. */
const SHIP_SCALE = 6.4;
/** ship.png's canvas aspect (height / width) — 433×456 pixels. */
const SHIP_ASPECT = 456 / 433;
/** Fraction of the sprite height (from the top) that sits on the vertex: mid-hull. */
const SHIP_ANCHOR_Y = 0.78;
/** Troop-count badge radius, in multiples of the vertex dot. */
const BADGE_SCALE = 1.6;

/**
 * A ship drawn on its water vertex: the ship sprite with its sail and pennant
 * tinted in the owner's color. The whole glyph lives in a clickable group
 * (ship selection drives the Sail / Settle / Disembark bubbles). Aboard troops
 * render as a count badge below DETAIL_ZOOM_IN; at detail zoom the crew panel
 * replaces the badge with individual sprites (same art and scale as land
 * soldiers) so each can be tapped for disembark, heal, or cannon orders.
 *
 * `at` is this ship's own anchor: ships stacked on one vertex are fanned apart
 * by the caller, so hull, badge and crew panel all follow it.
 */
const ShipPiece: React.FC<{
  ship: ShipObj;
  at: PixelCoord;
  color: string;
  troops: number;
  selected: boolean;
  detailed: boolean;
  crewFormation: CrewSoldier[];
  playerColors: Record<string, string>;
  pickableSoldierIds: ReadonlySet<string>;
  pickedSoldierIds: ReadonlySet<string>;
  boltedSoldierIds: ReadonlySet<string>;
  onCrewClick: (soldierId: string) => void;
  onCrewDragStart?: (e: React.PointerEvent, ownerName: string, soldierId: string) => void;
  onClick: (shipId: string) => void;
}> = ({
  ship,
  at,
  color,
  troops,
  selected,
  detailed,
  crewFormation,
  playerColors,
  pickableSoldierIds,
  pickedSoldierIds,
  boltedSoldierIds,
  onCrewClick,
  onCrewDragStart,
  onClick,
}) => {
  const w = BOARD_VERTEX_SIZE * SHIP_SCALE;
  const h = w * SHIP_ASPECT;
  const s = w / 2; // half-width, for badge placement
  return (
    <g
      style={{ cursor: 'pointer' }}
      role="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick(ship.id);
      }}
    >
      <title>Ship — click for ship actions</title>
      {/* Selection ring */}
      {selected && (
        <circle
          cx={at.x}
          cy={at.y}
          r={BOARD_VERTEX_SIZE * 3.4}
          fill="none"
          stroke={C['board.danger']}
          strokeWidth={3}
          strokeDasharray="5,5"
          className="blink-circle"
        />
      )}
      <TintedSprite
        art={color === C['board.shipEmpty'] ? SHIP_UNCLAIMED_ART : SHIP_ART}
        color={color}
        x={at.x - s}
        y={at.y - h * SHIP_ANCHOR_Y}
        width={w}
        height={h}
        outline={PIECE_OUTLINE_R}
      />
      {/* Troop count badge: how many soldiers are aboard (below detail zoom). */}
      {!detailed && troops > 0 && (
        <g pointerEvents="none">
          <circle
            cx={at.x + s * 0.9}
            cy={at.y - s * 0.55}
            r={BOARD_VERTEX_SIZE * BADGE_SCALE}
            fill={color}
            stroke={C['white']}
            strokeWidth={2}
          />
          <text
            x={at.x + s * 0.9}
            y={at.y - s * 0.55}
            textAnchor="middle"
            dominantBaseline="central"
            fill={C['white']}
            fontSize={BOARD_VERTEX_SIZE * 2}
            fontWeight="bold"
          >
            {troops}
          </text>
        </g>
      )}
      {/* Crew panel: at detail zoom the crew is drawn as individual sprites
          above the hull, replacing the count badge. */}
      {detailed && crewFormation.length > 0 && (
        <CrewPanel
          at={{ x: at.x, y: at.y - h * SHIP_ANCHOR_Y - CREW_PANEL_GAP }}
          formation={crewFormation}
          playerColors={playerColors}
          pickableSoldierIds={pickableSoldierIds}
          pickedSoldierIds={pickedSoldierIds}
          boltedSoldierIds={boltedSoldierIds}
          onCrewClick={onCrewClick}
          onCrewDragStart={onCrewDragStart}
        />
      )}
    </g>
  );
};

/**
 * The crew panel: a neutral rounded rect floating above the hull, holding the
 * ship's crew as individual sprites (owner-tinted, same art and scale as land
 * soldiers). Each sprite is tappable to pick it for disembark / heal / cannon
 * orders; picked sprites carry the green check badge, actable ones the bolt.
 */
const CrewPanel: React.FC<{
  at: PixelCoord;
  formation: CrewSoldier[];
  playerColors: Record<string, string>;
  pickableSoldierIds: ReadonlySet<string>;
  pickedSoldierIds: ReadonlySet<string>;
  boltedSoldierIds: ReadonlySet<string>;
  onCrewClick: (soldierId: string) => void;
  onCrewDragStart?: (e: React.PointerEvent, ownerName: string, soldierId: string) => void;
}> = ({ at, formation, playerColors, pickableSoldierIds, pickedSoldierIds, boltedSoldierIds, onCrewClick, onCrewDragStart }) => {
  // Render the formation at full board resolution and scale it with the same
  // SVG transform land garrisons use (BoardSoldiers): sprites, marker strokes,
  // and the panel plate all shrink together, so the crew reads exactly like
  // land soldiers. The pivot is the formation's own feet line, pinned to the
  // anchor — scaling about the anchor instead would drop the sprites back down
  // into the hull.
  const feetY = Math.max(...formation.map((fs) => fs.y + fs.h / 2));
  // One SoldierGroup per owner so each rank is tinted by its owner, mirroring
  // the land garrison rendering.
  const byOwner = new Map<string, CrewSoldier[]>();
  for (const fs of formation) {
    const owner = fs.soldier.owner;
    const arr = byOwner.get(owner) ?? [];
    arr.push(fs);
    byOwner.set(owner, arr);
  }

  return (
    <g
      transform={`translate(${at.x} ${at.y}) scale(${CREW_PANEL_SCALE}) translate(${-at.x} ${-feetY})`}
    >
      {/* The panel plate is decorative — clicks on it fall through to the
          board — while the crew sprites stay interactive. Sized in the same
          pre-transform space as the sprites. */}
      <PanelPlate formation={formation} />
      {[...byOwner.entries()].map(([ownerName, troops]) => {
        const bounds = {
          minX: Math.min(...troops.map((fs) => fs.x - fs.w / 2)),
          maxX: Math.max(...troops.map((fs) => fs.x + fs.w / 2)),
          minY: Math.min(...troops.map((fs) => fs.y - fs.h / 2)),
          maxY: Math.max(...troops.map((fs) => fs.y + fs.h / 2)),
        };
        const army: GarrisonArmy = {
          ownerName,
          group: troops.map((fs) => fs.soldier),
          soldiers: troops,
          flip: false,
          bounds,
          // The crew panel never shows a count pill (capacity bounds the crew,
          // so every member is drawn) — the fields exist only to satisfy the
          // GarrisonArmy shape.
          pillCenterX: at.x,
          pillY: bounds.maxY + CREW_PANEL_GAP,
          pillWidth: 0,
        };
        return (
          <g key={ownerName} pointerEvents="all">
            <SoldierGroup
              army={army}
              playerColors={playerColors}
              onSoldierClick={onCrewClick}
              selectableSoldierIds={pickableSoldierIds}
              selectedSoldierIds={pickedSoldierIds}
              canActSoldierIds={boltedSoldierIds}
              draggableSoldierIds={onCrewDragStart ? pickableSoldierIds : undefined}
              onSoldierDragStart={onCrewDragStart ? (e, _owner, soldierId) => onCrewDragStart(e, ownerName, soldierId) : undefined}
            />
          </g>
        );
      })}
    </g>
  );
};

/**
 * The panel's plate: the ship's own hull planking continued under the crew.
 * Boards run horizontally, stacked back-to-front like the sprite's strakes
 * (measured off ui/public/art/pieces/ship.png: ~10–16 px planks with
 * near-black joints). Each board is cut with a jagged (sawtooth) end at both
 * sides and ends at its own line — no two planks flush — like weathered
 * end-grain. Staggered vertical butt joints keep the boards from reading as
 * stripes. Sized to the formation's bounding box (plus padding), in the same
 * pre-transform space as the sprites.
 */
const PanelPlate: React.FC<{ formation: CrewSoldier[] }> = ({ formation }) => {
  const minX = Math.min(...formation.map((fs) => fs.x - fs.w / 2));
  const maxX = Math.max(...formation.map((fs) => fs.x + fs.w / 2));
  const minY = Math.min(...formation.map((fs) => fs.y - fs.h / 2));
  const maxY = Math.max(...formation.map((fs) => fs.y + fs.h / 2));
  const x = minX - CREW_PANEL_PAD;
  const y = minY - CREW_PANEL_PAD;
  const w = maxX - minX + 2 * CREW_PANEL_PAD;
  const h = maxY - minY + 2 * CREW_PANEL_PAD;
  // Boards: back (top) to front (bottom), so the front board's seam overlaps
  // the board behind it exactly as the hull's strakes do.
  const boards: { y: number; h: number; fill: string }[] = [];
  for (let by = y, i = 0; by < y + h; by += CREW_PLANK_H, i++) {
    boards.push({
      y: by,
      h: Math.min(CREW_PLANK_H, y + h - by),
      fill: i % 2 === 0 ? C['crewDeck.boardA'] : C['crewDeck.boardB'],
    });
  }
  // Butt joints: one short vertical seam per board, staggered so no two boards
  // line up (as on the hull).
  const buttJoints = boards.map((b, i) => ({
    x: x + w * (0.3 + 0.4 * ((i * 7) % 5) / 4),
    y1: b.y + 1,
    y2: b.y + b.h - 1,
  }));
  // Ragged ends: each board is cut as a sawtooth (jagged) profile at both
  // ends, and every board ends at its own line — no two planks flush — like
  // the weathered end-grain of real hull planking. The deck's silhouette IS
  // the stack of boards, so there is no separate border stroke.
  const planks = boards.map((b, i) => {
    // Deterministic per-board variation: ends inset/outset by ±2 board units,
    // teeth varied by ±30% so no two boards' cuts match.
    const r = (n: number) => ((i * 31 + n * 17) % 9) / 9 - 0.5;
    const left = x + r(1) * 4;
    const right = x + w + r(2) * 4;
    const jag = 3;
    const y0 = b.y;
    const y1 = b.y + b.h;
    const m1 = y0 + b.h * 0.33;
    const m2 = y0 + b.h * 0.66;
    const f = (v: number) => v.toFixed(1);
    const d = [
      `M ${f(left)} ${f(y0)}`,
      `L ${f(right)} ${f(y0)}`,
      `L ${f(right + jag * (0.7 + r(3)))} ${f(m1)}`,
      `L ${f(right - jag * (0.5 + r(4)))} ${f(m2)}`,
      `L ${f(right)} ${f(y1)}`,
      `L ${f(left)} ${f(y1)}`,
      `L ${f(left - jag * (0.7 + r(5)))} ${f(m2)}`,
      `L ${f(left + jag * (0.5 + r(6)))} ${f(m1)}`,
      'Z',
    ].join(' ');
    return { d, left, right, fill: b.fill, y: b.y };
  });
  return (
    <g pointerEvents="none">
      {planks.map((p) => (
        <g key={p.y}>
          <path d={p.d} fill={p.fill} stroke={C['crewDeck.seam']} strokeWidth={0.75} />
          {/* Lighter top edge: the plank's lit upper face. */}
          <line
            x1={p.left + 1.5}
            y1={p.y + 1}
            x2={p.right - 1.5}
            y2={p.y + 1}
            stroke={C['crewDeck.plankLight']}
            strokeWidth={1}
          />
        </g>
      ))}
      <g stroke={C['crewDeck.seam']} strokeWidth={1} opacity={0.7}>
        {buttJoints.map((j, i) => (
          <line key={i} x1={j.x} y1={j.y1} x2={j.x} y2={j.y2} />
        ))}
      </g>
    </g>
  );
};


/**
 * A ship's tint: grey while empty (no crew aboard, owner or not), the
 * crewing player's color once anyone is aboard (crews are never mixed, so
 * the color is unambiguous), falling back to the neutral unowned tint.
 */
function shipColor(
  crew: SoldierObj[],
  colorOf: (ownerId: string | null) => string | undefined
): string {
  if (crew.length === 0) return C['board.shipEmpty'];
  return colorOf(crew[0].owner) ?? C['board.shipEmpty'];
}

/**
 * The ship layer: every ship on the board, drawn above the vertices so its
 * clicks reach the ship before the vertex dot underneath. The hull covering
 * its vertex is how the vertex's own options reach the player — the ship's
 * bubble list carries them (see `boardActions`). Ships sharing one vertex
 * are fanned apart (see `layoutShipStack`) so each stays separately clickable
 * and the crew panels above them never clash. At detail zoom the crew panel
 * floats above each hull with the ship's troops as individual sprites; below
 * it the ship shows its count badge instead.
 */
export const ShipLayer = React.memo(function ShipLayer({
  board,
  selectedShipId,
  colorOf,
  playerColors,
  detailed,
  pickableSoldierIds,
  pickedSoldierIds,
  boltedSoldierIds,
  shownSoldierIds,
  onCrewClick,
  onCrewDragStart,
  onClick,
}: {
  board: Board;
  selectedShipId: string | null;
  colorOf: (ownerId: string | null) => string | undefined;
  playerColors: Record<string, string>;
  detailed: boolean;
  pickableSoldierIds: ReadonlySet<string>;
  pickedSoldierIds: ReadonlySet<string>;
  boltedSoldierIds: ReadonlySet<string>;
  /** While a fight holds the board, the only soldiers drawn: other crews
   *  step off their decks (each hull keeps its crew's color). */
  shownSoldierIds?: ReadonlySet<string> | null;
  onCrewClick: (soldierId: string) => void;
  onCrewDragStart?: (e: React.PointerEvent, ownerName: string, soldierId: string) => void;
  onClick: (shipId: string) => void;
}) {
  // Ships sharing a vertex fan out around it; a lone ship sits on the vertex.
  const byVertex = new Map<string, ShipObj[]>();
  for (const ship of Object.values(board.ships ?? {})) {
    if (!board.vertices[ship.vertexId]) continue;
    const arr = byVertex.get(ship.vertexId) ?? [];
    arr.push(ship);
    byVertex.set(ship.vertexId, arr);
  }
  const crewBoard = shownSoldierIds
    ? {
        ...board,
        soldiers: Object.fromEntries(Object.entries(board.soldiers ?? {}).filter(([, s]) => shownSoldierIds.has(s.id))),
      }
    : board;
  return (
    <>
      {[...byVertex.entries()].map(([vertexId, stack]) => {
        const vertex = board.vertices[vertexId];
        // At detail zoom the crew panel floats above each hull; two panels on
        // one vertex must not cover each other's sail, so the fan widens to
        // the widest panel the stack shows (crewWidth, in board units). The
        // probe's width is anchor-invariant — the formation centers on its own
        // anchor — so measuring at the vertex sizes the fanned fan exactly.
        const probe = layoutCrewFormation(crewBoard, stack[0].id, vertex.position);
        const crewWidth =
          detailed && probe.length > 0
            ? Math.max(...probe.map((fs) => fs.x + fs.w / 2)) -
              Math.min(...probe.map((fs) => fs.x - fs.w / 2)) +
              2 * CREW_PANEL_PAD
            : 0;
        const anchors = layoutShipStack(stack, vertex.position, crewWidth);
        return stack.map((ship, i) => {
          const at = anchors[i];
          const crew = troopsAboard(board, ship.id);
          const shownCrew = crewBoard === board ? crew : troopsAboard(crewBoard, ship.id);
          return (
            <ShipPiece
              key={ship.id}
              ship={ship}
              at={at}
              color={shipColor(crew, colorOf)}
              troops={shownCrew.length}
              selected={ship.id === selectedShipId}
              detailed={detailed}
              crewFormation={layoutCrewFormation(crewBoard, ship.id, at)}
              playerColors={playerColors}
              pickableSoldierIds={pickableSoldierIds}
              pickedSoldierIds={pickedSoldierIds}
              boltedSoldierIds={boltedSoldierIds}
              onCrewClick={onCrewClick}
              onCrewDragStart={onCrewDragStart}
              onClick={onClick}
            />
          );
        });
      })}
    </>
  );
});
