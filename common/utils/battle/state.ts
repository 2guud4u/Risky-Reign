import { GameRoom, BattleState, SoldierBattleState, SoldierObj } from '../../index';

/**
 * Battle preconditions and battle-state construction for soldier battles.
 * Pure functions that operate on game state and return new state or results.
 */

/**
 * Check if a battle can be started at the given vertex.
 * Rules:
 * - Must be in Action phase
 * - Attacker must own selected soldiers
 * - Soldiers must not be injured (Rule 28)
 * - Soldiers cannot have been created this turn (Rule 24)
 * - Every attacking soldier must be on the target vertex
 * - Target vertex must have enemy soldiers (a settlement is not required)
 */
export function canStartBattle(
  room: Pick<GameRoom, 'turnState' | 'board'>,
  attackerName: string,
  soldierIds: string[],
  targetVertexId: string,
  defenderName?: string
): { allowed: boolean; reason?: string } {
  const turnState = room.turnState;

  // Must be Action phase
  if (turnState.phase !== 'Action') {
    return { allowed: false, reason: 'Can only attack during Action phase' };
  }

  // Must be the current player's turn
  if (turnState.player !== attackerName) {
    return { allowed: false, reason: 'Not your turn to act' };
  }

  if (soldierIds.length === 0) {
    return { allowed: false, reason: 'Select at least one soldier to attack with' };
  }

  const board = room.board;
  if (!board) {
    return { allowed: false, reason: 'No board available' };
  }

  // Validate all soldiers belong to attacker and meet requirements
  for (const soldierId of soldierIds) {
    const soldier = board.soldiers[soldierId];
    if (!soldier) {
      return { allowed: false, reason: `Soldier ${soldierId} not found` };
    }

    if (soldier.owner !== attackerName) {
      return { allowed: false, reason: 'You do not own this soldier' };
    }

    // Rule 28: Injured state cannot attack
    if (soldier.injured) {
      return { allowed: false, reason: `Soldier at ${soldier.vertexId} is injured and cannot attack` };
    }

    // Rule 30: each soldier gets one action per Action phase
    if (turnState.soldiersActedThisTurn.includes(soldierId)) {
      return { allowed: false, reason: 'A selected soldier already used its action this phase' };
    }

    // Rule 24: Cannot create and move/attack on same turn
    if (turnState.soldiersCreatedThisTurn.includes(soldierId)) {
      return { allowed: false, reason: 'Soldier was just created and cannot attack this turn' };
    }

    // GLOSSARY "Ship": a ship's crew fights from its own vertex — aboard is
    // fine there; troops only have to land to fight anywhere else.
    if (soldier.aboardShipId !== null) {
      const ship = board.ships[soldier.aboardShipId];
      if (ship?.vertexId !== soldier.vertexId) {
        return { allowed: false, reason: 'Land your troops before attacking' };
      }
    }
  }

  // Target vertex must exist
  const targetVertex = board.vertices[targetVertexId];
  if (!targetVertex) {
    return { allowed: false, reason: 'Target vertex not found' };
  }

  // Every attacking soldier must be on the target vertex
  for (const soldierId of soldierIds) {
    const soldier = board.soldiers[soldierId];
    if (soldier.vertexId !== targetVertexId) {
      return { allowed: false, reason: `Soldier at ${soldier.vertexId} must be on the target vertex (${targetVertexId}) to attack` };
    }
  }
  // Target vertex must have enemy soldiers (no settlement needed). Injured
  // troops count too: you can attack injured soldiers (Rules.md line 28),
  // which starts an "injured fight" (a roll-off) rather than a normal battle.
  // When a specific defender is chosen, only that defender's troops count.
  const hasEnemySoldiers = Object.values(board.soldiers).some(
    (s) => s.vertexId === targetVertexId && s.owner !== attackerName && (!defenderName || s.owner === defenderName)
  );

  if (!hasEnemySoldiers) {
    return { allowed: false, reason: 'No enemy soldiers at this vertex to attack' };
  }

  return { allowed: true };
}

/**
 * Check if a player's soldier can fight the robber 1v1 at the given vertex.
 * Rules:
 * - Must be in Action phase, on the current player's turn
 * - No battle in progress
 * - Soldier owned by the player, not injured (Rule 28), not created this turn (Rule 24), not yet acted this phase (Rule 30)
 * - The player has not fought the robber yet this Action phase (once per player per phase)
 * - The robber is on one of the vertex's hexes (the soldier is "nearby")
 */
export function canFightRobber(
  room: Pick<GameRoom, 'turnState' | 'battleState' | 'board'>,
  playerName: string,
  soldierId: string,
  vertexId: string
): { allowed: boolean; reason?: string } {
  const turnState = room.turnState;

  if (turnState.phase !== 'Action') {
    return { allowed: false, reason: 'Can only fight the robber during Action phase' };
  }
  if (turnState.player !== playerName) {
    return { allowed: false, reason: 'Not your turn to act' };
  }
  if (room.battleState) {
    return { allowed: false, reason: 'A battle is already in progress' };
  }

  const board = room.board;
  if (!board) {
    return { allowed: false, reason: 'No board available' };
  }

  const soldier = board.soldiers[soldierId];
  if (!soldier) {
    return { allowed: false, reason: 'Soldier not found' };
  }
  if (soldier.owner !== playerName) {
    return { allowed: false, reason: 'You do not own this soldier' };
  }
  // Rule 28: Injured state cannot attack
  if (soldier.injured) {
    return { allowed: false, reason: 'An injured soldier cannot fight the robber' };
  }
  // Rule 30: each soldier gets one action per Action phase
  if (turnState.soldiersActedThisTurn.includes(soldierId)) {
    return { allowed: false, reason: 'This soldier already used its action this phase' };
  }
  // Rule 24: Cannot create and move/attack on same turn
  if (turnState.soldiersCreatedThisTurn.includes(soldierId)) {
    return { allowed: false, reason: 'A just-created soldier cannot fight the robber this turn' };
  }
  if (soldier.aboardShipId !== null) {
    return { allowed: false, reason: 'Land your troops before fighting the robber' };
  }
  // Once per player per entire Action phase
  if (turnState.robberFoughtThisPhase.includes(playerName)) {
    return { allowed: false, reason: 'You already fought the robber this Action phase' };
  }

  // The soldier must be on the vertex, and the robber must sit on one of
  // the vertex's hexes (the soldier is "nearby").
  const vertex = board.vertices[vertexId];
  if (!vertex) {
    return { allowed: false, reason: 'Vertex not found' };
  }
  if (soldier.vertexId !== vertexId) {
    return { allowed: false, reason: 'This soldier is not on that vertex' };
  }
  const robberHex = vertex.hexIds
    .map((id) => board.hexes[id])
    .find((h) => h && h.robber);
  if (!robberHex) {
    return { allowed: false, reason: 'The robber is not on a hex next to this vertex' };
  }

  return { allowed: true };
}

/** Living soldiers of one side in the given states, or an empty list. */
export function sideOf(
  states: BattleState['states'],
  playerName: string
): SoldierBattleState[] {
  return states[playerName]?.soldiers ?? [];
}

/**
 * Initialize a battle state when an attack starts.
 */
export function createBattleState(
  room: GameRoom,
  attackerName: string,
  soldierIds: string[],
  targetVertexId: string,
  defenderName?: string
): BattleState {
  const board = room.board!;
  // The defender faces the enemy troops garrisoned at the target vertex that
  // belong to the chosen defending player (when multiple enemy groups are
  // present the attacker must pick which one to fight). Injured troops sit
  // out of the front line (Rule 28) and don't fight on when the healthy ones
  // fall — the battle just ends. When the chosen group holds ONLY injured
  // troops, the whole fight is an "injured fight" where the injured
  // defenders DO roll (defender higher → they flee; otherwise they die).
  const allEnemySoldiers = Object.values(board.soldiers).filter(
    (s) => s.vertexId === targetVertexId && s.owner !== attackerName && (!defenderName || s.owner === defenderName)
  );
  const healthyEnemySoldiers = allEnemySoldiers.filter((s) => !s.injured);
  const injuredFight = healthyEnemySoldiers.length === 0 && allEnemySoldiers.length > 0;
  const enemySoldiers = allEnemySoldiers;

  // Choose the defending player's label: the chosen defender when specified,
  // otherwise the settlement owner when they have troops here, otherwise the
  // player with the most troops at the vertex.
  let resolvedDefender = defenderName ?? '';
  if (!resolvedDefender) {
    const counts = new Map<string, number>();
    for (const s of enemySoldiers) counts.set(s.owner, (counts.get(s.owner) ?? 0) + 1);
    if (counts.size > 0) {
      let best: [string, number] = ['', 0];
      for (const [name, count] of counts) {
        if (count > best[1] || (count === best[1] && name < best[0])) best = [name, count];
      }
      resolvedDefender = best[0];
      const settlementOwner =
        board.vertices[targetVertexId]?.settlementId
          ? board.settlements[board.vertices[targetVertexId].settlementId]?.ownerId
          : undefined;
      if (settlementOwner && (counts.get(settlementOwner) ?? 0) > 0) {
        resolvedDefender = settlementOwner;
      }
    }
  }

  // Create battle state with committed soldiers
  const states: Record<string, { soldiers: SoldierBattleState[] }> = {};

  // Attacker's soldiers
  states[attackerName] = {
    soldiers: soldierIds.map((id) => ({
      soldier: board.soldiers[id],
      rollNum: null,
      dead: false,
      injured: false,
    })),
  };

  // All defending troops at the target, keyed under the defender's label.
  if (enemySoldiers.length > 0) {
    states[resolvedDefender] = {
      soldiers: enemySoldiers.map((s) => ({
        soldier: s,
        rollNum: null,
        dead: false,
        injured: s.injured,
      })),
    };
  }

  return {
    attacker: attackerName,
    defender: resolvedDefender,
    vertexId: targetVertexId,
    states,
    phase: 'rolling',
    round: 1,
    injuredFight,
    // The Warmonger's battles: the attacker wins ties (Rules.md "Warmonger").
    warmongerAttacker: !!room.bonuses?.hasWarmonger?.[attackerName],
  };
}

/**
 * Initialize a battle state for a 1v1 fight against the robber. The robber is
 * represented as a pseudo-soldier on the defender side (it is not a real board
 * soldier). The robber's die is rolled by the caller (auto-roll).
 */
export function createRobberBattleState(
  room: GameRoom,
  playerName: string,
  soldierId: string,
  vertexId: string
): BattleState {
  const soldier = room.board!.soldiers[soldierId];
  // A pseudo-soldier standing in for the robber (the defender).
  const robberSoldier: SoldierObj = {
    id: 'robber',
    owner: 'Robber',
    injured: false,
    vertexId,
    type: 'infantry',
    stationed: true,
    aboardShipId: null,
  };
  return {
    attacker: playerName,
    defender: 'Robber',
    vertexId,
    states: {
      [playerName]: {
        soldiers: [{ soldier, rollNum: null, dead: false, injured: false }],
      },
      Robber: {
        soldiers: [{ soldier: robberSoldier, rollNum: null, dead: false, injured: false }],
      },
    },
    phase: 'rolling',
    round: 1,
    robberFight: true,
  };
}
