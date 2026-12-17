import type { Board } from '../types/Board';
import type { TurnState, UndoEntry } from '../types/Logic';
import type { Player } from '../types/Player';
import type { GameRoom } from '../types/Room';

export type UndoEntryByKind = { [Entry in UndoEntry as Entry['kind']]: Entry };

/** The owner of each forward rule supplies its inverse and eligible phase. */
export type UndoRules = {
  [Kind in keyof UndoEntryByKind]: {
    /** The phase the entry may be undone in; per-entry when it varies. */
    phase: 'Build' | 'Action' | ((entry: UndoEntryByKind[Kind]) => 'Build' | 'Action');
    reverse: (room: GameRoom, board: Board, player: Player, entry: UndoEntryByKind[Kind]) => void;
  };
};

/** Make the soldier's action available again without disturbing the other actions. */
export function refundSoldierAction(turn: TurnState, soldierId: string): void {
  const acted = turn.soldiersActedThisTurn;
  let kept = acted.indexOf(soldierId);
  if (kept === -1) return;
  for (let i = kept + 1; i < acted.length; i++) {
    const id = acted[i];
    if (id !== soldierId) acted[kept++] = id;
  }
  acted.length = kept;
}
