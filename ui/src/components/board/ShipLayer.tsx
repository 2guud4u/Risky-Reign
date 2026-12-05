import React from 'react';
import { Board, PixelCoord, ShipObj, troopsAboard } from 'common';
import {
  BOARD_VERTEX_SIZE,
  CREW_PANEL_SCALE,
  CREW_PANEL_PAD,
  CREW_PANEL_GAP,
  CREW_PANEL_RADIUS,
  CREW_PLANK_H,
} from '../../constants';
import { TintedSprite } from '../TintedSprite';
import { SHIP_ART } from '../../utils/tintedArt';
import { C } from '../../theme';
import { layoutCrewFormation, CrewSoldier } from '../../utils/crewFormation';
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
        art={SHIP_ART}
        color={color}
        x={at.x - s}
        y={at.y - h * SHIP_ANCHOR_Y}
        width={w}
        height={h}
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
 * The panel's rounded plate: a warm wood-plank deck the crew stands on — a
 * vertical gradient base with horizontal plank seams, echoing the ship's own
 * hull planking. Sized to the formation's bounding box (plus padding), in the
 * same pre-transform space as the sprites.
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
  // Plank seams: horizontal joints every CREW_PLANK_H board units, drawn as
  // lines clipped to the rounded plate so they never bleed past the corners.
  const seams: number[] = [];
  for (let sy = y + CREW_PLANK_H; sy < y + h - 1; sy += CREW_PLANK_H) {
    seams.push(sy);
  }
  return (
    <g pointerEvents="none">
      <defs>
        <linearGradient id="crewDeckGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={C['crewDeck.from']} />
          <stop offset="1" stopColor={C['crewDeck.to']} />
        </linearGradient>
        <clipPath id="crewDeckClip">
          <rect x={x} y={y} width={w} height={h} rx={CREW_PANEL_RADIUS} />
        </clipPath>
      </defs>
      <rect x={x} y={y} width={w} height={h} rx={CREW_PANEL_RADIUS} fill="url(#crewDeckGrad)" />
      <g clipPath="url(#crewDeckClip)" stroke={C['crewDeck.seam']} strokeWidth={1} opacity={0.55}>
        {seams.map((sy) => (
          <line key={sy} x1={x} y1={sy} x2={x + w} y2={sy} />
        ))}
      </g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={CREW_PANEL_RADIUS}
        fill="none"
        stroke={C['crewDeck.edge']}
        strokeWidth={1.5}
      />
    </g>
  );
};

/**
 * The ship layer: every ship on the board, drawn above the vertices so its
 * clicks reach the ship before the vertex dot underneath. At detail zoom the
 * crew panel floats above each hull with the ship's troops as individual
 * sprites; below it the ship shows its count badge instead.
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
  onCrewClick: (soldierId: string) => void;
  onCrewDragStart?: (e: React.PointerEvent, ownerName: string, soldierId: string) => void;
  onClick: (shipId: string) => void;
}) {
  return (
    <>
      {Object.values(board.ships ?? {}).map((ship) => {
        const vertex = board.vertices[ship.vertexId];
        if (!vertex) return null;
        const crew = troopsAboard(board, ship.id);
        return (
          <ShipPiece
            key={ship.id}
            ship={ship}
            at={vertex.position}
            color={colorOf(ship.ownerId) ?? C['board.ship']}
            troops={crew.length}
            selected={ship.id === selectedShipId}
            detailed={detailed}
            crewFormation={layoutCrewFormation(board, ship.id, vertex.position)}
            playerColors={playerColors}
            pickableSoldierIds={pickableSoldierIds}
            pickedSoldierIds={pickedSoldierIds}
            boltedSoldierIds={boltedSoldierIds}
            onCrewClick={onCrewClick}
            onCrewDragStart={onCrewDragStart}
            onClick={onClick}
          />
        );
      })}
    </>
  );
});
