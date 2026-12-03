// Stage one of the observability pipeline: provider bytes become lines.
//
// ---------------------------------------------------------------------------
// LITERAL PORT — attribution required by the plan's Q9 resolution.
//
//   MIT License · Copyright (c) 2026 IndyDevDan
//   fusion-harness `core/adapters.ts:98-143` — `LineFramer`, its per-instance
//   streaming decoder, `flush`, and the `frameLines` whole-string entry point.
//   `NO_LINES` is carried with it.
//
// Carried rather than re-derived because the three properties this task has to
// prove are exactly the three that file already implements and tests, and a
// re-derivation would have been a second, subtly different copy of a boundary
// condition nobody wants two opinions about.
//
// AWSF adds byte counting, a line ceiling and strict decoding of byte frames.
// ---------------------------------------------------------------------------

import { utf8ByteLength } from "../../contracts/typebox.ts";
import { scrubAndClip } from "../../contracts/scrubbed-text.ts";

const NO_LINES: readonly string[] = Object.freeze([]);
// Keep the readable prefix and show the bad byte, but also force a JSON
// refusal: replacement alone inside a quoted field could leave valid JSON.
const UNREADABLE_SUFFIX = "\uFFFD\u0000";
const OVERSIZE_LINE = "[provider line exceeded the framing limit]\u0000";

/**
 * The most one unterminated line may hold, in UTF-16 code units.
 *
 * A provider line is `JSON.parse`d whole, and the framer used to hold it without
 * limit. A line grown past V8's string ceiling made `push` throw a RangeError,
 * which surfaced as a backend fault for a stream that was only oversized. Past
 * this ceiling the line is replaced with a marker, not a clipped fragment that
 * could expose a partial credential or accidentally parse. The
 * ceiling sits far above any real event (a large file read is the usual case)
 * and far below V8's own limit (B11-20).
 */
export const MAX_LINE_LENGTH = 32 * 1024 * 1024;

/**
 * Incremental newline framing.
 *
 * A live child hands over bytes at boundaries it chooses, never at line
 * boundaries, so framing has to be incremental: `push` returns only the lines a
 * newline has closed and carries the rest forward, and `flush` releases whatever
 * an abrupt EOF left behind, so a half-written final line stays visible as a
 * malformed line instead of vanishing.
 *
 * Byte chunks run through one streaming decoder, so a chunk boundary landing
 * inside a multi-byte code point is carried across as well. That decoder is
 * per-framer state and deliberately not a module-level one: two concurrent runs
 * must not share a half-read code point.
 *
 * **Framing bounds no run.** The framer keeps reading lines past the output
 * budget so a run that overruns it can still observe its own terminal event
 * instead of being misreported as a truncated, terminal-less stream. The budget
 * lives one stage downstream, in `output-budget.ts`, and it bounds what is
 * *emitted*, never what is *read*. The only limit framing applies is on one
 * line's own size, at `MAX_LINE_LENGTH`.
 */
export class LineFramer {
  #decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  #pending = "";
  #byteTail = false;
  #invalid = false;
  #oversize = false;
  #bytes = 0;

  /**
   * Bytes handed to this framer.
   *
   * AWSF's own: the liveness monitor's `noteOutput` takes a byte COUNT and
   * refuses to see content, so the framer — which is already touching every
   * byte — is the cheapest honest place to count them. A framer that reported
   * lines instead would let a provider emitting one endless unterminated line
   * look silent.
   */
  get bytes(): number {
    return this.#bytes;
  }

  /** Whether an unterminated tail is currently held — i.e. whether `flush` has anything to release. */
  get hasPending(): boolean {
    return this.#oversize || this.#invalid || this.#pending.length > 0 || this.#byteTail;
  }

  /** Bytes may split a code point; text is taken as already decoded. */
  push(chunk: Uint8Array | string): readonly string[] {
    if (typeof chunk === "string") {
      this.#bytes += utf8ByteLength(chunk);
      return this.#pushText(chunk);
    }
    this.#bytes += chunk.length;
    const lines: string[] = [];
    let start = 0;
    // LF never appears inside a valid multibyte code point. Frame at the
    // byte boundary so a bad line cannot hide a later valid one in this chunk.
    for (let lf = chunk.indexOf(10); lf !== -1; lf = chunk.indexOf(10, start)) {
      this.#holdBytes(chunk.subarray(start, lf), false);
      lines.push(this.#takeLine());
      start = lf + 1;
    }
    if (start < chunk.length) this.#holdBytes(chunk.subarray(start), true);
    return lines.length === 0 ? NO_LINES : lines;
  }

  /** End of stream: release the tail; a dangling partial code point makes it unreadable. */
  flush(): readonly string[] {
    this.#holdBytes(undefined, false);
    const tail = this.#takeLine();
    return tail.length === 0 ? NO_LINES : [tail];
  }

  #pushText(text: string): readonly string[] {
    if (text.length === 0) return NO_LINES;
    this.#holdBytes(undefined, false);
    if (!text.includes("\n")) {
      this.#hold(text);
      return NO_LINES;
    }
    const parts = text.split("\n");
    const lines: string[] = [];
    const last = parts.length - 1;
    for (let index = 0; index < last; index += 1) {
      this.#hold(parts[index]!);
      lines.push(this.#takeLine());
    }
    this.#hold(parts[last]!);
    return lines.length === 0 ? NO_LINES : lines;
  }

  #holdBytes(bytes: Uint8Array | undefined, stream: boolean): void {
    // A nonempty streaming byte tail can be held entirely inside the decoder.
    if (stream) this.#byteTail = true;
    if (this.#oversize) {
      // Reset the streaming decoder at the end of the dropped line.
      if (!stream) this.#decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
      return;
    }
    if (this.#invalid) return;
    let text: string;
    try {
      text = this.#decoder.decode(bytes, { stream });
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      this.#invalid = true;
      this.#decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
      return;
    }
    this.#hold(text);
  }

  #takeLine(): string {
    const line = this.#oversize ? OVERSIZE_LINE : this.#invalid
      ? scrubAndClip(this.#pending, MAX_LINE_LENGTH - UNREADABLE_SUFFIX.length) + UNREADABLE_SUFFIX
      : this.#pending;
    this.#pending = "";
    this.#byteTail = false;
    this.#invalid = false;
    this.#oversize = false;
    return line;
  }

  #hold(segment: string): void {
    if (this.#invalid || this.#oversize) return;
    if (segment.length > MAX_LINE_LENGTH - this.#pending.length) {
      this.#pending = "";
      this.#oversize = true;
    } else {
      this.#pending += segment;
    }
  }
}

/** Whole-string entry point, for callers that already hold the complete stream. */
export function frameLines(stdout: string): readonly string[] {
  const framer = new LineFramer();
  return [...framer.push(stdout), ...framer.flush()];
}
