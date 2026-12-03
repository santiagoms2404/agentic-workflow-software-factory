// `status.json` and `private/continuity.json` — atomically replaced, never
// partially observable. Every write goes to a fresh temp file, is fsynced,
// and is then renamed into place; POSIX and NTFS both make `rename` a single
// atomic syscall, so a concurrent reader either sees the old complete file
// or the new complete file and nothing in between.

import { mkdir, readFile, unlink } from "node:fs/promises";
import { dirname } from "node:path";
import { scrubCredentials } from "../policy/redaction.ts";
import { assertStoredStatus, decodePersistenceUtf8 } from "./record-bytes.ts";

import { DurableReplacementError, replaceDurableFile, replacementTempMatches, type OwnedReplacementTemp } from "./durable-replacement.ts";

/** Removes only the exclusive-created inode while it still contains our exact written prefix. */
async function removeOwnedTemp(owned: OwnedReplacementTemp): Promise<void> {
  if (!await replacementTempMatches(owned)) return;
  try { await unlink(owned.path); } catch { /* preserve uncertain or no-longer-present paths */ }
}

async function writeAtomic(path: string, value: unknown, mode: number): Promise<void> {
  // Serialize before creating anything: caller data that cannot be encoded must
  // not be mistaken for a temporary-file failure or trigger cleanup by name.
  const json = JSON.stringify(value);
  if (typeof json !== "string") throw new TypeError("status value is not JSON serializable");
  await mkdir(dirname(path), { recursive: true });
  try {
    await replaceDurableFile(path, json, { mode });
  } catch (error) {
    if (error instanceof DurableReplacementError && error.owned !== undefined) await removeOwnedTemp(error.owned);
    throw error;
  }
}

export function decodeStatus<T>(bytes: Uint8Array): T {
  const value: unknown = JSON.parse(decodePersistenceUtf8(bytes));
  assertStoredStatus(value);
  return value as T;
}

export function decodeOptionalStatus<T>(bytes: Uint8Array): T | null {
  const text = decodePersistenceUtf8(bytes);
  if (text.trim().length === 0) return null;
  const value: unknown = JSON.parse(text);
  assertStoredStatus(value);
  return value as T;
}

async function readJson<T>(path: string): Promise<T> {
  return decodeStatus<T>(await readFile(path));
}

async function tryReadJson<T>(path: string): Promise<T | null> {
  try {
    return decodeOptionalStatus<T>(await readFile(path));
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** Replaces `status.json` atomically. Never truncated-then-written in place. */
export function writeStatus(path: string, status: unknown): Promise<void> {
  return writeAtomic(path, scrubCredentials(status), 0o644);
}

export function readStatus<T>(path: string): Promise<T> {
  return readJson<T>(path);
}

/** `null` when no status has been written yet, rather than throwing ENOENT. */
export function tryReadStatus<T>(path: string): Promise<T | null> {
  return tryReadJson<T>(path);
}

/** `private/continuity.json`, mode 0600 — never world- or group-readable. */
export function writeContinuity(path: string, continuity: unknown): Promise<void> {
  return writeAtomic(path, scrubCredentials(continuity), 0o600);
}

export function readContinuity<T>(path: string): Promise<T> {
  return readJson<T>(path);
}

export function tryReadContinuity<T>(path: string): Promise<T | null> {
  return tryReadJson<T>(path);
}
