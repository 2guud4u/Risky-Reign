/**
 * Helpers shared across the action tables: the failure result every
 * check-and-commit action returns when a rule rejects the call, and
 * the ID generator for gates and other encounter identifiers.
 */
import type { ActionResult } from '../dispatch';

/** A rejected action: the error short-circuits dispatch (no broadcast). */
export const fail = (error: string): ActionResult => ({ error });

/** Generate a unique ID for a gate or other encounter. */
export const newId = (prefix: string) =>
  `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2)}`;
