import assert from "node:assert/strict";
import type { Stats } from "node:fs";
import { lstat, mkdtemp, open, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  DurableReplacementError, replaceDurableFile, replacementTempMatches, syncReplacementDirectory,
} from "../../../src/persistence/durable-replacement.ts";

const io = { open, rename, lstat, syncDirectory: syncReplacementDirectory };
// T12 value budget: at most 4 KiB per replacement, including injected writes.
const original = "original";
const value = "replacement 🧭";

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "awsf-replace-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const target = join(directory, "current");
  await writeFile(target, original);
  return { directory, target };
}

function refusal(result: (error: DurableReplacementError) => void): (error: unknown) => boolean {
  return error => {
    assert.ok(error instanceof DurableReplacementError);
    assert.ok(error.message.includes(error.temporary));
    result(error);
    return true;
  };
}

function atSync(change: (path: string) => Promise<void>): typeof open {
  return async (path, flags, mode) => {
    const file = await open(path, flags, mode);
    const sync = file.sync.bind(file);
    file.sync = async () => {
      await sync();
      await change(String(path));
    };
    return file;
  };
}

test("short writes are completed, verified with bounded reads, then published and directory-synced", async t => {
  const { directory, target } = await fixture(t);
  const payload = value.repeat(200);
  const length = Buffer.byteLength(payload);
  assert.ok(length <= 4096);
  const order: string[] = [];
  let writes = 0;
  let readBudget = 0;
  await replaceDurableFile(target, payload, {}, {
    ...io,
    async open(path, flags, mode) {
      const file = await open(path, flags, mode);
      assert.equal((await file.stat()).mode & 0o077, 0);
      const write = file.write.bind(file);
      file.write = ((bytes: Buffer, start: number, size: number, position: number) => {
        writes += 1;
        return write(bytes, start, Math.min(size, 173), position);
      }) as typeof file.write;
      const sync = file.sync.bind(file);
      file.sync = async () => { await sync(); order.push("file"); };
      const read = file.read.bind(file);
      file.read = ((bytes: Buffer, start: number, size: number, position: number) => {
        assert.deepEqual(order, ["file"]);
        assert.ok(size <= 16 * 1024);
        readBudget += size;
        return read(bytes, start, size, position);
      }) as typeof file.read;
      return file;
    },
    async rename(from, to) {
      assert.equal(await readFile(to, "utf8"), original);
      order.push("rename");
      await rename(from, to);
    },
    async syncDirectory(path) {
      assert.equal(path, directory);
      order.push("directory");
      await syncReplacementDirectory(path);
    },
  });
  assert.ok(writes > 1);
  assert.equal(readBudget, length + 1);
  assert.deepEqual(order, ["file", "rename", "directory"]);
  assert.equal(await readFile(target, "utf8"), payload);
  assert.deepEqual(await readdir(directory), ["current"]);
});

function withMode(stat: Stats, mode: number): Stats {
  stat.mode = (stat.mode & ~0o7777) | mode;
  return stat;
}

for (const [platform, reportedMode] of [["win32", 0o666], ["linux", 0o777]] as const) {
  test(`${platform} publishes despite temporary mode ${reportedMode.toString(8)} without leaving a temporary`, async t => {
    const { directory, target } = await fixture(t);
    await replaceDurableFile(target, value, {}, {
      ...io, platform,
      async open(path, flags, mode) {
        assert.equal(flags, "wx+");
        assert.equal(mode, 0o600);
        const file = await open(path, flags, mode);
        const stat = file.stat.bind(file);
        file.stat = (async () => withMode(await stat(), reportedMode)) as typeof file.stat;
        if (platform === "linux") file.chmod = () => assert.fail("chmod is unsupported on this mount");
        return file;
      },
      lstat: (async path => withMode(await lstat(path), reportedMode)) as typeof lstat,
    });
    assert.equal(await readFile(target, "utf8"), value);
    assert.deepEqual(await readdir(directory), ["current"]);
  });
}

for (const check of ["regular file", "one link"]) {
  test(`win32 still requires ${check} before writing`, async t => {
    const { target } = await fixture(t);
    await assert.rejects(replaceDurableFile(target, value, {}, {
      ...io, platform: "win32",
      async open(path, flags, mode) {
        const file = await open(path, flags, mode);
        const stat = file.stat.bind(file);
        file.stat = (async () => {
          const created = withMode(await stat(), 0o666);
          if (check === "regular file") created.isFile = () => false;
          else created.nlink = 2;
          return created;
        }) as typeof file.stat;
        file.write = () => assert.fail("unsafe temporary must not be written");
        return file;
      },
    }), refusal(error => {
      assert.equal(error.publication, "not-published");
      assert.equal(error.owned, undefined);
      assert.match(error.message, /not a private exclusive regular file/u);
    }));
    assert.equal(await readFile(target, "utf8"), original);
  });
}

test("zero progress refuses publication and keeps the exact written prefix in the named temporary", async t => {
  const { target } = await fixture(t);
  let temporary = "";
  let failure: DurableReplacementError | undefined;
  await assert.rejects(replaceDurableFile(target, value, {}, {
    ...io,
    async open(path, flags, mode) {
      const file = await open(path, flags, mode);
      const write = file.write.bind(file);
      file.write = ((bytes: Buffer, start: number, _size: number, position: number) => position === 0
        ? write(bytes, start, 3, position)
        : Promise.resolve({ bytesWritten: 0, buffer: bytes })) as typeof file.write;
      return file;
    },
  }), refusal(error => {
    failure = error;
    temporary = error.temporary;
    assert.match(error.message, /made no progress/u);
    assert.equal(error.publication, "not-published");
  }));
  assert.ok(failure?.owned);
  assert.equal(await replacementTempMatches(failure.owned), true);
  assert.equal(await readFile(temporary, "utf8"), "rep");
  assert.equal(await readFile(target, "utf8"), original);
});

test("exclusive-create collision does not own or modify the colliding file", async t => {
  const { target } = await fixture(t);
  let temporary = "";
  await assert.rejects(replaceDurableFile(target, value, {}, {
    ...io,
    async open(path, flags, mode) {
      await writeFile(path, "other owner", { flag: "wx" });
      return open(path, flags, mode);
    },
  }), refusal(error => {
    temporary = error.temporary;
    assert.equal(error.owned, undefined);
    assert.equal(error.publication, "not-published");
    assert.equal((error.cause as NodeJS.ErrnoException).code, "EEXIST");
  }));
  assert.equal(await readFile(temporary, "utf8"), "other owner");
  assert.equal(await readFile(target, "utf8"), original);
});

test("replacement refuses a different inode even when it has the expected bytes", async t => {
  const { target } = await fixture(t);
  let temporary = "";
  let failure: DurableReplacementError | undefined;
  await assert.rejects(replaceDurableFile(target, value, {}, {
    ...io,
    open: atSync(async path => {
      await rename(path, `${path}.original`);
      await writeFile(path, value, { flag: "wx", mode: 0o600 });
    }),
  }), refusal(error => {
    failure = error;
    temporary = error.temporary;
    assert.match(error.message, /changed before publication/u);
    assert.equal(error.publication, "not-published");
  }));
  assert.ok(failure?.owned);
  assert.equal(await replacementTempMatches(failure.owned), false);
  assert.notEqual((await lstat(temporary)).ino, (await lstat(`${temporary}.original`)).ino);
  assert.equal(await readFile(temporary, "utf8"), value);
  assert.equal(await readFile(target, "utf8"), original);
});

test("replacement refuses changed bytes on the same inode at the same size", async t => {
  const { target } = await fixture(t);
  let temporary = "";
  let failure: DurableReplacementError | undefined;
  await assert.rejects(replaceDurableFile(target, value, {}, {
    ...io,
    open: atSync(async path => {
      const before = await lstat(path);
      const sameFile = await open(path, "r+");
      try { await sameFile.write("X", 0, "utf8"); } finally { await sameFile.close(); }
      const after = await lstat(path);
      assert.equal(after.ino, before.ino);
      assert.equal(after.size, before.size);
    }),
  }), refusal(error => {
    failure = error;
    temporary = error.temporary;
    assert.match(error.message, /changed before publication/u);
    assert.equal(error.publication, "not-published");
  }));
  assert.ok(failure?.owned);
  assert.equal(await replacementTempMatches(failure.owned), false);
  assert.match(await readFile(temporary, "utf8"), /^X/u);
  assert.equal(await readFile(target, "utf8"), original);
});

test("file sync failure leaves the temporary and does not rename", async t => {
  const { target } = await fixture(t);
  const fault = new Error("file sync failed");
  let temporary = "";
  await assert.rejects(replaceDurableFile(target, value, {}, {
    ...io, open: atSync(() => Promise.reject(fault)),
  }), refusal(error => {
    temporary = error.temporary;
    assert.equal(error.cause, fault);
    assert.equal(error.publication, "not-published");
  }));
  assert.equal(await readFile(temporary, "utf8"), value);
  assert.equal(await readFile(target, "utf8"), original);
});

for (const code of ["EISDIR", "EPERM", "ENOTSUP", "EBADF", "EIO"]) {
  test(`post-rename directory sync ${code} ${code === "EIO" ? "reports uncertainty" : "still reports publication"}`, async t => {
    const { target, directory } = await fixture(t);
    const fault = Object.assign(new Error("directory sync failed"), { code });
    let attempts = 0;
    const replacement = replaceDurableFile(target, value, {}, {
      ...io,
      async syncDirectory(path) {
        attempts += 1;
        assert.equal(path, directory);
        assert.equal(await readFile(target, "utf8"), value);
        throw fault;
      },
    });
    if (code === "EIO") {
      await assert.rejects(replacement, refusal(error => {
        assert.equal(error.publication, "uncertain");
        assert.equal(error.cause, fault);
        assert.equal(error.owned, undefined);
      }));
    } else {
      await replacement;
    }
    assert.equal(attempts, 1);
    assert.equal(await readFile(target, "utf8"), value);
    assert.deepEqual(await readdir(directory), ["current"]);
  });
}

test("failed directory sync after rename reports uncertainty, never success or cleanup ownership", async t => {
  const { target, directory } = await fixture(t);
  const fault = Object.assign(new Error("directory sync failed"), { code: "ENOTSUP" });
  await assert.rejects(replaceDurableFile(target, value, { privateDirectory: true }, {
    ...io,
    async syncDirectory(path, noFollow) {
      assert.equal(path, directory);
      assert.equal(noFollow, true);
      if (await readFile(target, "utf8") === value) throw fault;
      await syncReplacementDirectory(path, noFollow);
    },
  }), refusal(error => {
    assert.equal(error.cause, fault);
    assert.equal(error.publication, "uncertain");
    assert.equal(error.owned, undefined);
    assert.match(error.message, /rename completed but directory durability is uncertain/u);
  }));
  assert.equal(await readFile(target, "utf8"), value);
  assert.deepEqual(await readdir(directory), ["current"]);
});
