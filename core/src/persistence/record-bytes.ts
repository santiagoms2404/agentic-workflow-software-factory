const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** Do not let replacement characters silently change an on-disk record. */
export function decodePersistenceUtf8(bytes: Uint8Array): string {
  try { return utf8.decode(bytes); }
  catch { throw new SyntaxError("persistence record is not valid UTF-8"); }
}

export function isPersistenceObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) &&
    !Object.hasOwn(value, "__proto__") && !Object.hasOwn(value, "constructor");
}

export function isPositiveSafeSequence(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

/** Status shapes differ by writer; validate the common envelope and stamps, not its payload. */
export function assertStoredStatus(value: unknown): asserts value is Record<string, unknown> {
  if (!isPersistenceObject(value)) throw new SyntaxError("persistence status is not a record object");
  for (const key of ["revision", "source_seq", "lastSourceSeq"]) {
    if (!Object.hasOwn(value, key)) continue;
    const seq = value[key];
    if (seq !== 0 && !isPositiveSafeSequence(seq)) throw new SyntaxError(`invalid persistence status ${key}`);
  }
}
