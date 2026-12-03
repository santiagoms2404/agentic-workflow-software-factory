import { randomBytes } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { lstat, open, rename, type FileHandle } from "node:fs/promises";
import { dirname, join } from "node:path";

interface FileIdentity {
  readonly dev: number;
  readonly ino: number;
  readonly mode: number;
}

/** Proof material for a caller that already owns an authorized cleanup site. */
export interface OwnedReplacementTemp {
  readonly path: string;
  readonly identity: FileIdentity;
  readonly bytes: Buffer;
  readonly length: number;
}

export class DurableReplacementError extends Error {
  readonly temporary: string;
  readonly publication: "not-published" | "uncertain";
  readonly #owned: OwnedReplacementTemp | undefined;

  get owned(): OwnedReplacementTemp | undefined { return this.#owned; }

  constructor(
    target: string,
    temporary: string,
    publication: "not-published" | "uncertain",
    owned: OwnedReplacementTemp | undefined,
    cause: unknown,
  ) {
    const detail = publication === "uncertain" ? "rename completed but directory durability is uncertain" : "not published";
    super(`replacement of ${target}: ${detail} (temporary ${temporary}): ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = "DurableReplacementError";
    this.temporary = temporary;
    this.publication = publication;
    this.#owned = owned;
  }
}

/** Strict by default; the legacy immutable checkpoint protocol tolerates unsupported directory fsync. */
export async function syncReplacementDirectory(directory: string, noFollow = false, tolerateUnsupported = false): Promise<void> {
  let handle: FileHandle | undefined;
  try {
    handle = await open(directory, constants.O_RDONLY | (noFollow ? constants.O_NOFOLLOW : 0));
    await handle.sync();
  } catch (error) {
    if (!tolerateUnsupported || !unsupportedDirectorySync(error)) throw error;
  } finally { await handle?.close(); }
}

function unsupportedDirectorySync(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return code === "EISDIR" || code === "EPERM" || code === "ENOTSUP" || code === "EBADF";
}

const disk = { open, lstat, rename, syncDirectory: syncReplacementDirectory };
type ReplacementIO = typeof disk & { readonly platform?: NodeJS.Platform };

function sameIdentity(stat: Stats, identity: FileIdentity): boolean {
  return stat.isFile() && stat.nlink === 1 && stat.dev === identity.dev && stat.ino === identity.ino && stat.mode === identity.mode;
}

function sameVersion(stat: Stats, before: Stats): boolean {
  return sameIdentity(stat, before) && stat.size === before.size && stat.mtimeMs === before.mtimeMs && stat.ctimeMs === before.ctimeMs;
}

/** Read budget: at most the written length plus one byte, in chunks of at most 16 KiB. */
async function exactVersion(handle: FileHandle, owned: OwnedReplacementTemp): Promise<Stats | undefined> {
  const before = await handle.stat();
  if (!sameIdentity(before, owned.identity) || before.size !== owned.length) return undefined;
  const chunk = Buffer.alloc(Math.min(16 * 1024, owned.length + 1));
  let offset = 0;
  while (offset < owned.length) {
    const { bytesRead } = await handle.read(chunk, 0, Math.min(chunk.length, owned.length - offset), offset);
    if (bytesRead === 0 || chunk.compare(owned.bytes, offset, offset + bytesRead, 0, bytesRead) !== 0) return undefined;
    offset += bytesRead;
  }
  if ((await handle.read(chunk, 0, 1, offset)).bytesRead !== 0) return undefined;
  return sameVersion(await handle.stat(), before) ? before : undefined;
}

/** Recheck proof after an error before a caller considers its existing cleanup. */
export async function replacementTempMatches(owned: OwnedReplacementTemp): Promise<boolean> {
  try {
    if (!sameIdentity(await lstat(owned.path), owned.identity)) return false;
    const handle = await open(owned.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    let version: Stats | undefined;
    try { version = await exactVersion(handle, owned); } finally { await handle.close(); }
    return version !== undefined && sameVersion(await lstat(owned.path), version);
  } catch { return false; }
}

interface ReplacementOptions {
  /** Final permission bits where supported; staging requests 0600. */
  readonly mode?: number;
  /** Request the final mode without applying the umask. */
  readonly exactMode?: boolean;
  /** The private store already requires a directory sync before rename, without following a symlink. */
  readonly privateDirectory?: boolean;
}

/**
 * Stage bytes beside the target, verify the owned inode, then atomically replace it. Never cleans up.
 * Outside the private-directory protocol, if a POSIX mount ignores 0600 at creation
 * and reports group or other access bits, publish without promising a POSIX mode.
 * The identity and byte checks still apply.
 */
export async function replaceDurableFile(
  target: string, value: string, options: ReplacementOptions = {}, io: ReplacementIO = disk,
): Promise<void> {
  const directory = dirname(target);
  const temporary = join(directory, `.${randomBytes(16).toString("hex")}.tmp`);
  const bytes = Buffer.from(value, "utf8");
  const mode = (options.mode ?? 0o600) & (options.exactMode ? 0o777 : ~process.umask());
  const posix = (io.platform ?? process.platform) !== "win32";
  let owned: OwnedReplacementTemp | undefined;
  let published = false;
  try {
    const handle = await io.open(temporary, "wx+", 0o600);
    let version: Stats | undefined;
    try {
      const created = await handle.stat();
      const modeIgnored = posix && !options.privateDirectory && (created.mode & 0o077) !== 0;
      if (!created.isFile() || created.nlink !== 1 ||
          (posix && (created.mode & (modeIgnored ? 0o7000 : 0o7077)) !== 0)) {
        throw new Error("temporary is not a private exclusive regular file");
      }
      owned = { path: temporary, identity: created, bytes, length: 0 };
      while (owned.length < bytes.length) {
        const offset: number = owned.length;
        const { bytesWritten } = await handle.write(bytes, offset, bytes.length - offset, offset);
        if (bytesWritten === 0) throw new Error("temporary write made no progress");
        owned = { ...owned, length: offset + bytesWritten };
      }
      if (!sameIdentity(await handle.stat(), created)) throw new Error("temporary identity changed while writing");
      if (!modeIgnored) {
        await handle.chmod(mode);
        const ready = await handle.stat();
        if (posix && (ready.mode & 0o7777) !== mode) throw new Error("temporary mode changed");
        owned = { ...owned, identity: { dev: created.dev, ino: created.ino, mode: ready.mode } };
      }
      await handle.sync();
      if (options.privateDirectory) await io.syncDirectory(directory, true);
      version = await exactVersion(handle, owned);
    } catch (cause) {
      await handle.close().catch(() => undefined);
      throw cause;
    }
    await handle.close();
    if (version === undefined || !sameVersion(await io.lstat(temporary), version)) {
      throw new Error("temporary changed before publication");
    }
    // Name-based rename has a remaining check-to-rename window. Callers must
    // control the directory and serialize any protocol that requires one writer.
    await io.rename(temporary, target);
    published = true;
    try {
      await io.syncDirectory(directory, options.privateDirectory);
    } catch (cause) {
      if (options.privateDirectory || !unsupportedDirectorySync(cause)) throw cause;
    }
  } catch (cause) {
    throw new DurableReplacementError(target, temporary, published ? "uncertain" : "not-published", published ? undefined : owned, cause);
  }
}
