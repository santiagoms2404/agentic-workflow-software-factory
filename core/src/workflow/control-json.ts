import { isPersistenceObject } from "../persistence/record-bytes.ts";

/** Apply the wire envelope's safe-integer rule to an already shape-checked payload. */
export function hasUnsafeEnvelopeInteger(value: unknown): boolean {
  if (typeof value === "number") return Number.isInteger(value) && !Number.isSafeInteger(value);
  return typeof value === "object" && value !== null && Object.values(value).some(hasUnsafeEnvelopeInteger);
}

/** For control documents whose entire JSON value is authoritative (not opaque tool data). */
export function assertLosslessControlJson(value: unknown): void {
  if (typeof value === "string" && /[\uD800-\uDFFF]/u.test(value)) throw new SyntaxError("unpaired surrogate in control JSON");
  if (typeof value === "number" && !Number.isSafeInteger(value)) throw new SyntaxError("unsafe integer in control JSON");
  if (value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const entry of value) assertLosslessControlJson(entry);
    return;
  }
  if (!isPersistenceObject(value)) throw new SyntaxError("invalid control JSON record");
  for (const entry of Object.values(value)) assertLosslessControlJson(entry);
}
