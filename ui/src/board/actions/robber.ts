import type { Board, BuildCheck } from 'common';
import { canPlayDevelopmentCard, cubeToPixel, pendingBlock } from 'common';
import { BubbleAction } from '../../components/board/ActionBubbles';
import { actableSoldierIds, robberTargets } from '../selectors';
import { directionOf, hexDirectionOf } from '../../utils/direction';
import { emitEffect } from '../../effects';
import { BoardActionsInput, ALLOWED, asDomain } from './types';
import { BoardRules } from './rules';
import { choiceGroup, firstAllowed } from './helpers';
import { PROJ_SIZE } from '../../constants';

/** A short label for a vertex next to the robber: its other hex tokens. */
const vertexLabel = (board: Board, vertexId: string, robberHexId: string): string => {
  const vertex = board.vertices[vertexId];
  const from = { position: cubeToPixel(board.hexes[robberHexId].coord, PROJ_SIZE) };
  const direction = directionOf(from, vertex);
  const tokens = vertex.hexIds
    .filter((id) => id !== robberHexId)
    .map((id) => board.hexes[id])
    .flatMap((h) => h?.rollNumber != null ? [`${h.rollNumber} ${h.terrain}`] : []);
  return tokens.length > 0 ? `${direction} · ${tokens.join(' / ')}` : `${direction} corner`;
};

/**
 * Fight from a corner, move one hex after winning, show pending destinations,
 * or confirm playing a Knight to start a move.
 */
export const robberActions = (
  input: BoardActionsInput,
  robberHexId: string,
  rules: BoardRules
): BubbleAction[] => {
  const { room, board, me, emit } = input;
  const actions: BubbleAction[] = [];

  const name = me.name;
  const turn = room.turnState;
  const isMyTurn = turn.player === name;
  const robberPending = room.robberMove?.player === name;
  const winPending = room.robberDefeatedBy?.playerName === name;

  // ---- Attack (1v1 robber fight) ----
  // Candidates: my soldiers on any vertex touching the robber's hex.
  const adjacentVertexIds = Object.values(board.vertices)
    .filter((v) => v.hexIds.includes(robberHexId))
    .map((v) => v.id);
  const perVertex = adjacentVertexIds
    .map((vertexId) => {
      const ids = actableSoldierIds(room, name, vertexId);
      const { candidate: fighter, check } = firstAllowed(ids, (id) => rules.fightRobberCheck(id, vertexId));
      return { vertexId, fighter, firstCheck: ids.length ? check : null };
    })
    .filter((v) => v.fighter || v.firstCheck);
  const fightChoices: BubbleAction[] = perVertex
    .filter((v): v is { vertexId: string; fighter: string; firstCheck: BuildCheck | null } => v.fighter != null)
    .map((v) => ({
      key: `attack-${v.vertexId}`,
      icon: 'attack',
      label: vertexLabel(board, v.vertexId, robberHexId),
      costText: 'Uses 1 soldier’s action',
      check: ALLOWED,
      run: () => emit.fightRobber(v.fighter, v.vertexId),
    }));
  const noFight = winPending
    ? 'You won — move the robber one hex over'
    : turn.phase !== 'Action'
      ? 'Can only fight the robber during Action phase'
      : !isMyTurn
        ? 'Not your turn to act'
        : 'No available soldier next to the robber';
  actions.push(choiceGroup({
    key: 'attack',
    icon: 'attack',
    label: 'Fight the Robber',
    costText: 'Choose a corner to fight from',
    family: 'combat',
  }, fightChoices, perVertex[0]?.firstCheck ?? { allowed: false, reason: noFight }));

  // ---- Move ----
  if (winPending) {
    // After defeating the robber it can only move ONE hex over (Rule:
    // "move robber 1 tile away of their choosing") — so the bubble expands
    // into direction-arrow chips like a soldier move, one per legal target.
    const defeated = room.robberDefeatedBy!;
    const moveChoices: BubbleAction[] = robberTargets(board, defeated.fromHexId)
      .map((hexId) => {
        const hex = board.hexes[hexId];
        const { direction, angle } = hexDirectionOf(
          board.hexes[defeated.fromHexId].coord,
          hex.coord
        );
        const where = `${hex.terrain}${hex.rollNumber !== null ? ` ${hex.rollNumber}` : ''}`;
        return {
          key: `robber-move-${hexId}`,
          icon: 'robber', // direction arrows are SVG, not emoji
          label: `Move robber ${direction} to ${where}`,
          costText: `${direction} · ${where}`,
          check: ALLOWED,
          run: () => emit.moveRobberAfterWin(hexId),
          closeOnRun: true,
          direction,
          angle,
        };
      });
    actions.push(choiceGroup({
      key: 'move-after-win',
      icon: 'robber',
      label: 'Move Robber',
      costText: 'Choose an adjacent hex',
      family: 'movement',
      movementGroups: ['robber'],
    }, moveChoices, { allowed: false, reason: 'No legal hex next to the robber' }));
  } else if (robberPending) {
    // Rolled 7 or played Knight: any hex is legal — no direction list can
    // cover that, so the bubble just zooms out to the highlighted targets.
    const block = pendingBlock(room, name, 'moveRobber');
    actions.push({
      key: 'show-robber-destinations',
      icon: 'robber',
      label: 'Show robber destinations',
      costText: '',
      check: block ? { allowed: false, reason: block } : ALLOWED,
      run: () => emitEffect('boardFit'),
      instant: true,
      family: 'movement',
      movementGroups: ['robber'],
    });
  } else {
    const knightIndex = me.developmentCards.indexOf('knight');
    const { asRoom, asMe } = asDomain(room, me);
    const moveCheck = knightIndex === -1
      ? { allowed: false, reason: 'You need a Knight card to move the robber' }
      : canPlayDevelopmentCard(asRoom, asMe, knightIndex);
    actions.push({
      key: 'knight-move-robber',
      icon: 'robber',
      label: 'Play Knight to Move Robber',
      costText: '1 Knight card · choose a hex next (no steal)',
      check: moveCheck,
      run: () => {
        if (knightIndex === -1) return;
        // Play the Knight, pick its robber effect, then zoom out to the
        // highlighted targets (server ordering makes the choice legal).
        emit.playDevelopmentCard(knightIndex);
        emit.chooseKnightEffect('robber');
        emitEffect('boardFit');
      },
      family: 'movement',
      movementGroups: ['robber'],
    });
  }

  return actions;
};
