import { CubeCoord, PixelCoord } from './Coordinates';
import { SoldierObj } from './Pieces';

/**
 * Domain layer. Shape-agnostic: works for ANY hex layout, not just the
 * standard 19-hex board. All ids are strings derived from coordinates
 * (see Coordinates.ts for the canonicalization spec).
 */

export type HexId = string;
export type VertexId = string;
export type EdgeId = string;
export type SettlementId = string;
export type RoadId = string;

/** A trade port (harbor) type: generic (3:1) or a special resource (2:1). */
export type PortType = 'generic' | 'Wood' | 'Brick' | 'Sheep' | 'Wheat' | 'Ore';
export interface HexNode {
  id: HexId;
  coord: CubeCoord;
  terrain: string;
  rollNumber: number | null;
  robber: boolean;
}

export interface VertexNode {
  id: VertexId;
  position: PixelCoord;
  /** 1-3 hexes that meet at this vertex (1 = board boundary). */
  hexIds: HexId[];
  settlementId: SettlementId | null;
  roadIds: EdgeId[];
  /** Trade port (harbor) at this coastal vertex: null, generic (3:1), or a special resource (2:1). */
  port: PortType | null;
}

export interface EdgeNode {
  id: EdgeId;
  vertexAId: VertexId;
  vertexBId: VertexId;
  /** 1-2 hexes on either side (1 = board boundary). */
  hexIds: HexId[];
  roadId: RoadId | null;
}

export interface SettlementObj {
  id: SettlementId;
  vertexId: VertexId;
  ownerId: string;
  /**
   * The player who originally built this settlement (Rules.md "Conqueror":
   * capturing an enemy building counts toward the bonus). Set at creation
   * and never updated by captures; absent on settlements saved before this
   * field existed — `countEnemyCaptures` treats a missing value as the
   * current owner's.
   */
  originalOwner?: string;
  level: 'settlement' | 'city';
  builtAt: number;
}

export interface RoadObj {
  id: RoadId;
  edgeId: EdgeId;
  ownerId: string;
  builtAt: number;
  /** A wall on a road gates enemy soldiers crossing its edge (wallGate pending). */
  isWall: boolean;
}

/** A ship on a sea/coast vertex; troops aboard move with it (aboardShipId). */
export interface ShipObj {
  id: string;
  vertexId: VertexId;
  ownerId: string;
}

export interface Board {
  hexes: Record<HexId, HexNode>;
  vertices: Record<VertexId, VertexNode>;
  edges: Record<EdgeId, EdgeNode>;
  settlements: Record<SettlementId, SettlementObj>;
  roads: Record<RoadId, RoadObj>;
  soldiers: Record<string, SoldierObj>;
  ships: Record<string, ShipObj>;
  metadata: {
    id: string;
    version: number;
    lastUpdated: number;
    generator: string;
  };
}
