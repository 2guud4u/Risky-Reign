import { useMemo } from 'react';
import {
  Board,
  PixelCoord,
  boardBusy,
  canBuildRoadOn,
  canBuildSettlementAt,
} from 'common';
import { useGameState, useSelection } from '../contexts/GameContext';
import { resolveSelection } from '../board/actions/types';
import { useTutorialHints } from '../utils/tutorial';

/**
 * The required setup step — which piece the active player must place next
 * during setup, and whether the matching build bubble is open. Independent
 * of tutorial hints: this is the turn's status, not a suggestion. Returns
 * null when there is nothing to place (not my setup turn, both pieces down,
 * no board, or the board is frozen).
 *
 * The settlement step means the player still needs to place a settlement —
 * whether as a settlement or a city is their choice (the Place City bubble
 * is offered alongside Build Settlement). The road step comes after the
 * settlement. When both pieces are placed the hook returns null.
 */
export function useSetupPlacement(): { key: 'settlement' | 'road'; bubbleOpen: boolean } | null {
  const { gameRoom, currentPlayer } = useGameState();
  const { selectedObject } = useSelection();

  return useMemo(() => {
    if (!gameRoom || !currentPlayer || currentPlayer.eliminated) return null;
    if (gameRoom.gameStatus !== 'playing' || boardBusy(gameRoom)) return null;

    const board = gameRoom.board;
    const turn = gameRoom.turnState;
    if (!board || !turn || turn.phase !== 'SetUp') return null;
    if (turn.player !== currentPlayer.name) return null;

    const sel = selectedObject ? resolveSelection(board, selectedObject) : null;

    // Prefer the missing settlement, then the missing road.
    if (!turn.placedSettlement) {
      const bubbleOpen =
        sel?.kind === 'vertex' &&
        canBuildSettlementAt(board, turn, currentPlayer.name, sel.vertex.id).allowed;
      return { key: 'settlement', bubbleOpen };
    }
    if (!turn.placedRoad) {
      const bubbleOpen =
        sel?.kind === 'edge' &&
        canBuildRoadOn(board, turn, currentPlayer.name, sel.edge.id).allowed;
      return { key: 'road', bubbleOpen };
    }
    return null;
  }, [gameRoom, currentPlayer, selectedObject]);
}

/** One coaching step: what to do, and where on the board to point. */
export interface CoachStep {
  key: 'settlement' | 'road';
  /** The suggested vertex (settlement) or edge (road) id. */
  targetId: string;
  /** Board point the finger points at (a vertex, or an edge midpoint). */
  at: PixelCoord;
  /** Short caption drawn above the finger. */
  caption: string;
  /** Whether the matching build bubble is open (the finger moves to it). */
  bubbleOpen: boolean;
}

/**
 * Setup coach: while it's my SetUp turn (and hints are on), pick the next
 * thing to place and one legal spot for it — the same shared rule checks the
 * server enforces, so the suggestion is always valid. The settlement spot is
 * random but stable for the turn (seeded by the setup offset); the road hint
 * points at any legal edge (it need not touch the newest settlement). Returns
 * null when there's nothing to coach.
 */
export function useSetupCoach(board: Board | null): CoachStep | null {
  const { gameRoom, currentPlayer } = useGameState();
  const hintsOn = useTutorialHints();
  const turn = gameRoom?.turnState;
  const placement = useSetupPlacement();
  const active =
    hintsOn &&
    !!board &&
    !!placement &&
    !!turn &&
    !!currentPlayer;
  const stepKey = placement?.key;

  // Candidate spots are recomputed only when the board or the step key
  // changes, not on every hover/selection render.
  const step = useMemo(() => {
    if (!active || !board || !turn || !currentPlayer || !stepKey) return null;
    if (stepKey === 'settlement') {
      const legal = Object.keys(board.vertices).filter(
        (id) => canBuildSettlementAt(board, turn, currentPlayer.name, id).allowed
      );
      if (legal.length === 0) return null;
      // Stable per turn: the same spot until the offset (turn) changes.
      const id = legal[(turn.offset * 7919) % legal.length];
      return { key: 'settlement' as const, id, at: board.vertices[id].position };
    }
    const legal = Object.keys(board.edges).filter(
      (id) => canBuildRoadOn(board, turn, currentPlayer.name, id).allowed
    );
    if (legal.length === 0) return null;
    const id = legal[0];
    const e = board.edges[id];
    const a = board.vertices[e.vertexAId].position;
    const b = board.vertices[e.vertexBId].position;
    return { key: 'road' as const, id, at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  }, [active, board, turn, currentPlayer, stepKey]);

  if (!step) return null;
  return {
    ...step,
    targetId: step.id,
    caption: 'Click here',
    bubbleOpen: placement!.bubbleOpen,
  };
}