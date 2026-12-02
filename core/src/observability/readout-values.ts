import { isPersistenceObject } from "../persistence/record-bytes.ts";
import { WORKTREE_RELATIVE_PATH_PATTERN } from "../contracts/envelope-base.ts";

const claimPath = new RegExp(WORKTREE_RELATIVE_PATH_PATTERN);

/** JSON records are data, not maps with inherited or reserved entries. */
export const readoutObject = isPersistenceObject;

/** Prose can span lines, but a decoded string must still be Unicode text. */
export function readoutText(value: unknown): value is string {
  return typeof value === "string" && !value.includes("\u0000") && !/[\uD800-\uDFFF]/u.test(value);
}

export function readoutAtom(value: unknown): value is string {
  return readoutText(value) && value.trim().length > 0 && !/[\r\n]/u.test(value);
}

/** A claimed path has the same structural floor as its wire envelope. */
export function readoutClaimPath(value: unknown): value is string {
  return readoutText(value) && claimPath.test(value);
}

/** Use on projections that read a count, not a fractional measurement. */
export function readoutCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}
