/**
 * Helpers shared across the action tables: the failure result every
 * check-and-commit action returns when a rule rejects the call.
 */
import type { ActionResult } from '../dispatch';

/** A rejected action: the error short-circuits dispatch (no broadcast). */
export const fail = (error: string): ActionResult => ({ error });
