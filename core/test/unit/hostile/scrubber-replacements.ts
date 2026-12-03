// G04-1 owner candidates only. Neither protected implementation is changed here.
import { credentialKey, REDACTED_VALUE, scrubCredentialString } from "../../../src/policy/redaction.ts";

/** Same matches as Basic's original alternatives. Only a short unpadded run
 * needs the old same-line lookahead; index its evidence once instead of
 * repeating a scan over the same suffix for each candidate. */
export class BasicCredentialPattern extends RegExp {
  #candidate = /\bBasic\s+([A-Za-z0-9+/]{12,})(={0,2})/g;
  #input: string | undefined;
  #scannedFrom = -1;
  #lineEnd = -1;
  #lastEvidence = -1;

  constructor(patternOrFlags: RegExp | string = "", flags?: string) {
    // matchAll's RegExp species constructor passes the source object and flags.
    super(/\bBasic\s+[A-Za-z0-9+/]{12,}={0,2}/, flags ?? (typeof patternOrFlags === "string" ? patternOrFlags : ""));
  }

  override exec(input: string): RegExpExecArray | null {
    this.#candidate.lastIndex = this.global ? this.lastIndex : 0;
    if (input !== this.#input) {
      this.#input = input;
      this.#scannedFrom = -1;
      this.#lineEnd = -1;
    }
    for (let candidate = this.#candidate.exec(input); candidate !== null; candidate = this.#candidate.exec(input)) {
      const run = candidate[1]!;
      const tokenStart = candidate.index + candidate[0].length - run.length - candidate[2]!.length;
      if (run.length >= 20 || candidate[2]!.length > 0 || this.#hasEvidence(input, tokenStart)) {
        if (this.global) this.lastIndex = this.#candidate.lastIndex;
        candidate.length = 1;
        if (!this.global) this.#input = undefined;
        return candidate;
      }
      // A rejected run can end with another Basic marker. Do not skip it.
      this.#candidate.lastIndex = tokenStart;
    }
    if (this.global) this.lastIndex = 0;
    this.#input = undefined;
    return null;
  }

  #hasEvidence(text: string, start: number): boolean {
    if (start < this.#scannedFrom || start > this.#lineEnd) {
      this.#lastEvidence = -1;
      this.#scannedFrom = start;
      let end = start;
      for (; end < text.length; end += 1) {
        const code = text.charCodeAt(end);
        if (code === 10 || code === 13 || code === 0x2028 || code === 0x2029) break;
        if (code >= 48 && code <= 57 || code === 43 || code === 47) this.#lastEvidence = end;
      }
      this.#lineEnd = end;
    }
    return this.#lastEvidence >= start;
  }
}

/** Drop-in replacement body for the protected scrubber; preserves the ordinary
 * record prototype without invoking inherited setters on any input key. */
export function scrubCredentialsCandidate<T>(value: T, omitKey?: (key: string) => boolean): T {
  const seen = new WeakMap<object, unknown>();
  const visit = (node: unknown): unknown => {
    if (typeof node === "string") return scrubCredentialString(node);
    if (node === null || typeof node !== "object") return node;
    const prior = seen.get(node);
    if (prior !== undefined) return prior;
    if (Array.isArray(node)) {
      const output: unknown[] = [];
      seen.set(node, output);
      for (const item of node) output.push(visit(item));
      return output;
    }
    const output: Record<string, unknown> = {};
    seen.set(node, output);
    for (const [key, child] of Object.entries(node as Record<string, unknown>)) {
      if (omitKey?.(key)) continue;
      Object.defineProperty(output, key, {
        value: credentialKey(key) ? REDACTED_VALUE : visit(child),
        enumerable: true, configurable: true, writable: true,
      });
    }
    return output;
  };
  return visit(value) as T;
}
