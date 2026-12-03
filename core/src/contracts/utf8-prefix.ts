/** Longest prefix of well-formed UTF-8 within the byte limit, without decoding or copying.
 * The caller owns validity; at most three continuation bytes precede the cut.
 * Boundary walk adapted from fusion-harness core/adapters.ts:81–96
 * (MIT License, Copyright (c) 2026 IndyDevDan).
 */
export function utf8Prefix(bytes: Uint8Array, limit: number): Uint8Array {
  let end = limit > 0 ? Math.min(Math.floor(limit), bytes.length) : 0;
  for (let back = 0; end > 0 && ((bytes[end] ?? 0) & 0xc0) === 0x80; back += 1) {
    // Fail closed if an invalid buffer violates the boundary-walk premise.
    if (back === 3) return bytes.subarray(0, 0);
    end -= 1;
  }
  return bytes.subarray(0, end);
}
