// `journal.jsonl` — the truth the rest of the system is a rebuildable
// projection of. Append-only, fsynced before the write protocol's next step
// may run, byte-prefix immutable by construction.

import { mkdir, open, stat, type FileHandle } from "node:fs/promises";
import { dirname } from "node:path";
import { MAX_ENVELOPE_BYTES } from "../contracts/parse-envelope.ts";
import { scrubCredentials } from "../policy/redaction.ts";
import { decodePersistenceUtf8, isPersistenceObject, isPositiveSafeSequence } from "./record-bytes.ts";

/** Fsyncs a directory descriptor so newly created directory entries survive power failure. */
export async function syncDirectory(dir: string): Promise<void> {
  let handle: FileHandle | null = null;
  try {
    handle = await open(dir, "r");
    await handle.sync();
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EISDIR" || code === "EPERM" || code === "ENOTSUP" || code === "EBADF") {
      return;
    }
    throw err;
  } finally {
    if (handle !== null) {
      await handle.close();
    }
  }
}

/**
 * One line of `journal.jsonl`: the canonical event plus the journal's own
 * append-order stamp. `source_seq` is the journal's position — distinct from
 * a normalized event's own `seq` — and is what a crash-recovery reader
 * trusts to detect a gap, because it is recovered from the file itself
 * rather than kept only in memory.
 */
export interface JournalRecord<T> {
  source_seq: number;
  recorded_at: string;
  event: T;
}

export function isJournalRecord(value: unknown): value is JournalRecord<unknown> {
  return isPersistenceObject(value) && isPositiveSafeSequence(value.source_seq) &&
    typeof value.recorded_at === "string" && value.recorded_at.length > 0 && Object.hasOwn(value, "event");
}

function requireJournalSequence(value: unknown): number {
  if (!isJournalRecord(value)) throw new SyntaxError("invalid journal record shape or source_seq");
  return value.source_seq;
}

/**
 * An append-only, fsynced log file. `O_APPEND` (the `"a+"` flag) makes every
 * write land at the end atomically at the syscall level, and the handle is
 * opened once and reused so the byte prefix already synced to disk is never
 * reopened for truncation or rewrite — the property the byte-prefix proof
 * exercises. The `+` only adds positional reads, used for the last-byte
 * check below; it opens nothing for truncation.
 *
 * A line is only ever started at the beginning of a line (B4-04, B4-05). A
 * crash can persist a line's bytes without its newline, and an append
 * written straight after them would share that physical line: two JSON
 * objects on one line, which every reader refuses, so an acknowledged write
 * would be unreadable. So before the first write through a handle, and
 * again after any write that failed partway, the file's last byte is read,
 * and when it is not a newline the line is written behind one. The
 * unterminated bytes are never removed: terminating them is the only
 * change, and it is an append.
 */
export interface AppendOnlyLogOptions {
  syncDir?: (dir: string) => Promise<void>;
}

class AppendOnlyLog {
  private handle: FileHandle | null = null;
  private readonly path: string;
  private readonly syncDir: (dir: string) => Promise<void>;
  /** True once the file is known to end in a newline (or be empty). */
  private atLineStart = false;

  constructor(path: string, options: AppendOnlyLogOptions = {}) {
    this.path = path;
    this.syncDir = options.syncDir ?? syncDirectory;
  }

  private async ensureOpen(): Promise<FileHandle> {
    if (this.handle === null) {
      const dir = dirname(this.path);
      await mkdir(dir, { recursive: true });
      let isNew = false;
      try {
        await stat(this.path);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") {
          isNew = true;
        }
      }
      this.handle = await open(this.path, "a+", 0o600);
      this.atLineStart = false;
      if (isNew) {
        await this.syncDir(dir);
      }
    }
    return this.handle;
  }

  private async endsAtLineStart(handle: FileHandle): Promise<boolean> {
    const { size } = await handle.stat();
    if (size === 0) return true;
    const last = Buffer.alloc(1);
    await readFully(handle, last, size - 1);
    return last[0] === NEWLINE;
  }

  /** Appends one line and fsyncs before resolving — durable when this returns. */
  async appendLine(line: string): Promise<void> {
    const handle = await this.ensureOpen();
    const lead = this.atLineStart || (await this.endsAtLineStart(handle)) ? "" : "\n";
    // Until this write and its sync succeed, the file's last byte is unknown.
    this.atLineStart = false;
    await handle.appendFile(`${lead}${line}\n`, "utf8");
    await handle.sync();
    this.atLineStart = true;
  }

  async close(): Promise<void> {
    if (this.handle !== null) {
      const handle = this.handle;
      this.handle = null;
      await handle.close();
    }
  }
}

/** How many bytes of the journal's tail one read takes. */
export const TAIL_CHUNK_BYTES = 64 * 1024;
const MAX_TAIL_BYTES = 3 * TAIL_CHUNK_BYTES; // W04 session streams, budget J.

// A compiled review prompt embeds up to one envelope of review context. Budget
// another envelope's worth for re-escaping that JSON in the row's text field,
// and one for pretty-printing, surrounding prompt text and journal framing.
// Enforce this ceiling on the actual serialized UTF-8 row, including its LF.
export const MAX_ATTEMPT_ROW_BYTES = 3 * MAX_ENVELOPE_BYTES;
// A full row plus a torn prefix of the next row (at most row size minus its LF)
// and the delimiter before the full row. No scan past this suffix is needed.
const MAX_ATTEMPT_TAIL_BYTES = 2 * MAX_ATTEMPT_ROW_BYTES;

const NEWLINE = 0x0a;

/** The part of a `FileHandle` a tail read uses. */
export interface TailHandle {
  stat(): Promise<{ size: number }>;
  read(buffer: Buffer, offset: number, length: number, position: number): Promise<{ bytesRead: number }>;
  close(): Promise<void>;
}

export interface LastSourceSeqOptions {
  /** Attempt writes opt in to their wider row budget; the default is budget J. */
  kind?: "attempt" | "session";
  chunkBytes?: number;
  /** Opens the journal for reading. Injected so a test can count the bytes read. */
  open?: (path: string) => Promise<TailHandle>;
}

/**
 * A final line the crash cut short: unterminated and not a whole record.
 * Same meaning as `TornTail` in `replay.ts` — a write the journal never
 * acknowledged — and the same rule: it stays in the file, as found.
 */
export interface JournalTornTail {
  /** The unterminated bytes, decoded as UTF-8 (a cut mid-character decodes lossily; the file does not change). */
  text: string;
  /** Byte offset where the torn line begins — where the durable prefix ends. */
  byteOffset: number;
}

/** What the end of a journal says, read without reading the whole file. */
export interface JournalTail {
  /** The `source_seq` of the last whole record, or 0 when there is none. */
  lastSourceSeq: number;
  /** The torn final line, when there is one. Reported, never removed. */
  tornTail: JournalTornTail | null;
}

interface TailReadBudget {
  remaining: number;
  lastChunk?: { start: number; bytes: Buffer };
}

async function tailChunkBefore(handle: TailHandle, end: number, chunkBytes: number, budget: TailReadBudget) {
  const cached = budget.lastChunk;
  if (cached !== undefined && end > cached.start && end <= cached.start + cached.bytes.length) {
    return { start: cached.start, bytes: cached.bytes.subarray(0, end - cached.start) };
  }
  const length = Math.min(chunkBytes, end, budget.remaining);
  if (length === 0) throw new RangeError("journal tail unavailable: read budget exceeded");
  budget.remaining -= length;
  const start = end - length;
  const bytes = Buffer.alloc(length);
  await readFully(handle, bytes, start);
  return (budget.lastChunk = { start, bytes });
}

/** The last non-empty line ending at or before byte `end`, read backwards in bounded chunks. */
async function lastLineBefore(
  handle: TailHandle,
  end: number,
  chunkBytes: number,
  budget: TailReadBudget,
): Promise<{ bytes: Buffer; start: number; terminated: boolean } | null> {
  // The line's bytes, in reverse chunk order.
  const pieces: Buffer[] = [];
  let found = false;
  let trailingNewlines = 0;
  let start = 0;
  let position = end;
  while (position > 0) {
    const { start: chunkStart, bytes: chunk } = await tailChunkBefore(handle, position, chunkBytes, budget);
    position = chunkStart;
    let last = chunk.length - 1;
    if (!found) {
      while (last >= 0 && chunk[last] === NEWLINE) last -= 1;
      trailingNewlines += chunk.length - 1 - last;
      if (last < 0) continue;
      found = true;
    }
    const newline = chunk.lastIndexOf(NEWLINE, last);
    pieces.push(chunk.subarray(newline + 1, last + 1));
    if (newline >= 0) {
      start = position + newline + 1;
      break;
    }
  }
  if (!found) return null;
  return { bytes: Buffer.concat(pieces.reverse()), start, terminated: trailingNewlines > 0 };
}

/** A parse failure may be a torn write; a parsed but invalid record is corruption. */
function wholeRecordSeq(bytes: Buffer): number | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(decodePersistenceUtf8(bytes));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return null;
  }
  return requireJournalSequence(parsed);
}

/**
 * The journal's end: the `source_seq` of its last whole record, and the torn
 * final line when a crash left one (B4-04, B4-05). Missing, empty and
 * newline-only files have neither.
 *
 * Read backwards from the end in bounded chunks, never the whole file: every
 * status write constructs a fresh `Journal`, so a whole-file read here made
 * each write cost the size of the journal. The default budget J allows at most
 * 192 KiB. Attempt journals instead budget for their larger rows, including a
 * possible torn suffix. Both read in chunks of at most 64 KiB and trust no
 * sequence when the last record cannot be located within the selected budget.
 *
 * Which line is torn follows `scanJournalText` in `replay.ts`, so the writer
 * and every reader agree on what the file holds:
 *
 * - A terminated last line that fails to parse, or any parsed line with an
 *   invalid record shape or sequence, is corruption and throws.
 * - An unterminated last line that is one whole record (the crash kept its
 *   JSON but not its newline) counts: the next append writes the newline in
 *   front of itself, after which every reader sees that record complete.
 * - An unterminated last line that fails to parse is reported as a torn
 *   tail. `lastSourceSeq` is then the sequence of the previous line, which
 *   must parse and be a valid record. The bytes are left unchanged.
 */
export async function readJournalTail(path: string, options: LastSourceSeqOptions = {}): Promise<JournalTail> {
  const requestedChunk = options.chunkBytes ?? TAIL_CHUNK_BYTES;
  if (!Number.isSafeInteger(requestedChunk) || requestedChunk < 1) {
    throw new RangeError(`tail chunk size must be a positive integer, got ${String(requestedChunk)}`);
  }
  const chunkBytes = Math.min(requestedChunk, TAIL_CHUNK_BYTES);
  let handle: TailHandle;
  try {
    handle = await (options.open ?? ((target: string) => open(target, "r")))(path);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return { lastSourceSeq: 0, tornTail: null };
    throw err;
  }
  try {
    const { size } = await handle.stat();
    const budget: TailReadBudget = { remaining: options.kind === "attempt" ? MAX_ATTEMPT_TAIL_BYTES : MAX_TAIL_BYTES };
    const last = await lastLineBefore(handle, size, chunkBytes, budget);
    if (last === null) return { lastSourceSeq: 0, tornTail: null };
    if (last.terminated) {
      const lastSourceSeq = requireJournalSequence(JSON.parse(decodePersistenceUtf8(last.bytes)));
      return { lastSourceSeq, tornTail: null };
    }
    const seq = wholeRecordSeq(last.bytes);
    if (seq !== null) return { lastSourceSeq: seq, tornTail: null };
    const previous = await lastLineBefore(handle, last.start, chunkBytes, budget);
    const previousSeq = previous === null ? 0 : requireJournalSequence(JSON.parse(decodePersistenceUtf8(previous.bytes)));
    return { lastSourceSeq: previousSeq, tornTail: { text: last.bytes.toString("utf8"), byteOffset: last.start } };
  } finally {
    await handle.close();
  }
}

/**
 * The `source_seq` of the journal's last whole record, or 0 when there is
 * none — `readJournalTail` without its torn-tail report. A torn tail is not a
 * record, so it does not count; a caller that will append must use
 * `readJournalTail` instead, so the torn tail stays visible to it.
 */
export async function lastSourceSeq(path: string, options: LastSourceSeqOptions = {}): Promise<number> {
  return (await readJournalTail(path, options)).lastSourceSeq;
}

export async function readFully(handle: TailHandle, buffer: Buffer, position: number): Promise<void> {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, position + offset);
    if (bytesRead === 0) throw new Error("journal shrank while its tail was being read");
    offset += bytesRead;
  }
}

/**
 * A journal append refused because the file ends in a torn record. Carries
 * the torn tail so the caller can report it; the file is left as found.
 */
export class TornJournalTailError extends Error {
  readonly path: string;
  readonly tornTail: JournalTornTail;

  constructor(path: string, tornTail: JournalTornTail) {
    super(
      `${path} ends in a torn record at byte ${String(tornTail.byteOffset)} ` +
        `(${String(Buffer.byteLength(tornTail.text, "utf8"))} unterminated bytes that are not a whole record); ` +
        "appending would bury it mid-file where every reader refuses the journal, " +
        "so the journal is retained unchanged and owner recovery is required",
    );
    this.name = "TornJournalTailError";
    this.path = path;
    this.tornTail = tornTail;
  }
}

/**
 * `journal.jsonl` for one attempt. `source_seq` starts at 1 and is
 * recovered from the file on first use, so a host restarted after a crash
 * resumes the sequence exactly where the file left off instead of reissuing
 * a number the crash already wrote.
 *
 * A torn tail refuses the append with `TornJournalTailError`, and keeps
 * refusing until the file no longer ends in one (B4-04). There is no third
 * way that keeps both the evidence and the journal readable: writing past
 * the torn bytes turns them into a whole line that is not JSON, which
 * `scanJournalText` refuses for every reader, and removing them truncates
 * evidence, which invariants 8 and 10 rule out. Refusing keeps the file
 * exactly as found and still readable (`scanJournal` reports the torn tail
 * and returns every record before it), and it names the tail instead of
 * surfacing a bare `SyntaxError`. A complete record that only lost its
 * newline is not torn: it is adopted, and the append starts on a new line.
 */
export interface JournalOptions {
  syncDir?: (dir: string) => Promise<void>;
}

export class Journal<T = unknown> {
  readonly path: string;
  private readonly log: AppendOnlyLog;
  private nextSeq: number | null = null;

  constructor(path: string, options: JournalOptions = {}) {
    this.path = path;
    this.log = new AppendOnlyLog(path, options);
  }

  private async ensureNextSeq(): Promise<number> {
    if (this.nextSeq === null) {
      const tail = await readJournalTail(this.path, { kind: "attempt" });
      if (tail.tornTail !== null) throw new TornJournalTailError(this.path, tail.tornTail);
      this.nextSeq = tail.lastSourceSeq + 1;
    }
    if (!isPositiveSafeSequence(this.nextSeq)) throw new RangeError("journal source_seq exhausted");
    return this.nextSeq;
  }

  /** Appends the next canonical event, fsyncs, and returns the stamped record. */
  async append(event: T): Promise<JournalRecord<T>> {
    const source_seq = await this.ensureNextSeq();
    const record = scrubCredentials({
      source_seq,
      recorded_at: new Date().toISOString(),
      event,
    } satisfies JournalRecord<T>);
    const line = JSON.stringify(record);
    const rowBytes = Buffer.byteLength(line, "utf8") + 1;
    if (rowBytes > MAX_ATTEMPT_ROW_BYTES) {
      throw new RangeError(`attempt journal row is ${String(rowBytes)} bytes; maximum is ${String(MAX_ATTEMPT_ROW_BYTES)}`);
    }
    await this.log.appendLine(line);
    this.nextSeq = source_seq + 1;
    return record;
  }

  async close(): Promise<void> {
    await this.log.close();
  }
}

export interface RawStream {
  /** Appends one raw chunk (already a complete line) and fsyncs. */
  appendChunk: (chunk: string) => Promise<void>;
  close: () => Promise<void>;
}

/**
 * Opens `raw/<run-id>.jsonl`: the private, unredacted provider stream
 * capture. Same append-only + fsync guarantee as the canonical journal, but
 * no envelope — invariant 9 already keeps thinking text out of the canonical
 * journal, and this file exists so the raw bytes stay recoverable without
 * ever being projected or displayed.
 */
export function openRawStream(path: string): RawStream {
  const log = new AppendOnlyLog(path);
  return {
    appendChunk: (chunk: string) => log.appendLine(chunk),
    close: () => log.close(),
  };
}
