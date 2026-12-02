import { randomUUID } from "node:crypto";
import { lstat, open, readFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { AttemptLock } from "../persistence/attempt-lock.ts";
import { decodePersistenceUtf8, isPersistenceObject, isPositiveSafeSequence } from "../persistence/record-bytes.ts";
import { createHostPort } from "./process-controller.ts";
import { runSystemCommand } from "./transport-broker.ts";

export interface Holder { id: string; pid: number; startIdentity: string }
const pathFor = (directory: string) => join(directory, "execution-lease.json");

/** Publish a complete, fsynced lease atomically; an interrupted stage is never authoritative. */
async function writeLease(directory: string, lease: Holder): Promise<void> {
  const target = pathFor(directory);
  const temporary = join(directory, `.execution-lease-${lease.id}.tmp`);
  const file = await open(temporary, "wx", 0o600);
  try {
    await file.writeFile(JSON.stringify(lease));
    await file.sync();
  } finally { await file.close(); }
  // A crash before this rename leaves only a unique staging file. Readers use
  // the canonical path exclusively, so the next claim can safely publish anew.
  await rename(temporary, target);
  try {
    const parent = await open(directory, "r");
    try { await parent.sync(); } finally { await parent.close(); }
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== "EISDIR" && code !== "EPERM" && code !== "ENOTSUP" && code !== "EBADF") throw err;
  }
}

async function readLease(path: string): Promise<Buffer> {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || (process.platform !== "win32" && (info.mode & 0o077) !== 0) || (process.platform !== "win32" && info.nlink !== 1) || (process.getuid !== undefined && info.uid !== process.getuid())) throw new Error("unsafe execution lease");
  return readFile(path);
}

function isLeaseIdentity(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !/[\0\r\n\uD800-\uDFFF]/u.test(value);
}

async function holder(directory: string, read: typeof readLease = readLease): Promise<Holder | null> {
  let bytes: Buffer;
  try { bytes = await read(pathFor(directory)); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
  let value: unknown;
  try { value = JSON.parse(decodePersistenceUtf8(bytes)); }
  catch (cause) { throw new Error("ambiguous execution lease", { cause }); }
  if (!isPersistenceObject(value) || !isPositiveSafeSequence(value.pid) || !isLeaseIdentity(value.id) || !isLeaseIdentity(value.startIdentity)) throw new Error("ambiguous execution lease");
  return { id: value.id, pid: value.pid, startIdentity: value.startIdentity };
}
/**
 * THIS process holds the attempt's execution lease, right now.
 *
 * `assertNoExecutionController` proves nobody else is driving; this proves the
 * caller is. A recovery that adopts an interrupted run's leftovers needs both:
 * the lease was the thing that dead run held, so holding it now is what makes
 * "the writer is gone" a fact rather than an assumption.
 */
export async function ownExecutionLease(directory: string): Promise<Holder> {
  const current = await holder(directory);
  if (current === null || current.pid !== process.pid) throw new Error("this process does not hold the attempt's execution lease");
  if (current.startIdentity) {
    const self = createHostPort({ command: runSystemCommand }).census().find(row => row.pid === process.pid && row.alive);
    if (!self?.startIdentity || self.startIdentity !== current.startIdentity) {
      throw new Error("this process does not hold the attempt's execution lease");
    }
  }
  return current;
}

export async function assertOwnExecutionLease(directory: string): Promise<void> {
  await ownExecutionLease(directory);
}

/**
 * The controller a durable record names is not running now.
 *
 * `assertNoExecutionController` asks about whoever holds the lease *file*;
 * this asks about one specific, already-recorded process — the one that created
 * an artefact a recovery is about to adopt. A lease file can be gone while its
 * writer lives, so "no controller" is not the same fact as "that writer is
 * dead", and the second is the one an adoption needs. `startIdentity` is what
 * makes it proof against PID reuse; a port that cannot report one is treated as
 * a live match, never as an absence.
 */
export function assertControllerSettled(controller: { pid: number; startIdentity: string }, what: string): void {
  const live = createHostPort({ command: runSystemCommand }).census().find(row => row.pid === controller.pid && row.alive);
  if (live !== undefined && (live.startIdentity === null || live.startIdentity === controller.startIdentity)) {
    throw new Error(`${what} was created by process ${String(controller.pid)}, which is still running; recovery never takes over from a live writer`);
  }
}

const controllerCensus = () => createHostPort({ command: runSystemCommand }).census();

export async function assertNoExecutionController(directory: string,
  io = { read: readLease, census: controllerCensus }): Promise<void> {
  const old = await holder(directory, io.read);
  if (old === null) return;
  const rows = io.census();
  const live = rows.find(row => row.pid === old.pid && row.alive);
  if (live !== undefined && (live.startIdentity === null || live.startIdentity === old.startIdentity)) throw new Error("attempt already has a live or unknown execution controller");
}
/** A separate claim lock serializes lease takeover without colliding with journal write locks. */
export async function withExecutionLease<T>(directory: string, validate: () => Promise<void>, execute: (id: string) => Promise<T>): Promise<T> {
  const id = randomUUID();
  await new AttemptLock(join(directory, "execution-claim.lock")).withLock(async () => {
    await assertNoExecutionController(directory);
    await validate();
    const self = createHostPort({ command: runSystemCommand }).census().find(row => row.pid === process.pid && row.alive);
    if (!self?.startIdentity) throw new Error("cannot establish controller identity");
    const old = await holder(directory);
    if (old !== null) await unlink(pathFor(directory));
    await writeLease(directory, { id, pid: process.pid, startIdentity: self.startIdentity });
  });
  try { return await execute(id); }
  finally {
    await new AttemptLock(join(directory, "execution-claim.lock")).withLock(async () => {
      if ((await holder(directory))?.id !== id) throw new Error("execution lease changed owner");
      await unlink(pathFor(directory));
    });
  }
}
