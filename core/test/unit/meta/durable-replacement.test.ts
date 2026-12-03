import assert from "node:assert/strict";
import { test } from "node:test";
import ts from "typescript";
import { assertRatchet } from "./_ratchet.ts";
import { accessName, assertEmptyRoots, assertPlants, callName, hintedShape, scanShape, unwrap, type ShapeContext } from "./_text-shapes.ts";

const MOVES = new Set(["rename", "renameSync", "link", "linkSync"]);
const SYNC_AND_APPEND = ["sync", "datasync", "fsync", "fsyncSync", "fdatasync", "fdatasyncSync", "syncDirectory", "syncDir", "fsyncPath", "syncReplacementDirectory", "appendFile", "appendFileSync"];
const ARG_1_FLAGS = 1;
const ARG_2_FLAGS = 2;
const RAW_CALL = 4;
const OPERATIONS = new Map<string, number>([
  ...[...MOVES, ...SYNC_AND_APPEND].map(name => [name, RAW_CALL] as const),
  ...["open", "openSync", "createWriteStream"].map(name => [name, ARG_1_FLAGS] as const),
  ...["writeFile", "writeFileSync"].map(name => [name, ARG_2_FLAGS] as const),
]);
const CALL_NAMES = new Set(OPERATIONS.keys());
const FLAG_CONSTANTS = new Set(["O_EXCL", "O_APPEND"]);
const FLAG_STRINGS = ["wx", "wx+", "xw", "xw+", "ax", "ax+", "xa", "xa+", "a", "a+", "as", "as+", "sa", "sa+"];

function operations(expression: ts.Expression, context: ShapeContext, depth = 0): number {
  if (depth === 8) return 0;
  const node = unwrap(expression);
  const refs = (child: ts.Expression) => operations(child, context, depth + 1);
  if (ts.isConditionalExpression(node)) return refs(node.whenTrue) | refs(node.whenFalse);
  if (ts.isBinaryExpression(node) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind)) {
    return refs(node.left) | refs(node.right);
  }
  if (ts.isIdentifier(node)) {
    const binding = context.binding(node);
    if (binding !== undefined && ts.isVariableDeclaration(binding)) return binding.initializer === undefined ? 0 : refs(binding.initializer);
    // A bare callback named rename or link is not a file API. Imported and
    // destructured bindings, and object/namespace calls, are checked below.
    if (binding === undefined && MOVES.has(node.text)) return 0;
  }
  if (ts.isCallExpression(node) && accessName(node.expression) === "bind" &&
      (ts.isPropertyAccessExpression(node.expression) || ts.isElementAccessExpression(node.expression))) return refs(node.expression.expression);
  return OPERATIONS.get(callName(node, context, CALL_NAMES) ?? "") ?? 0;
}

function flagged(expression: ts.Expression | undefined, context: ShapeContext, depth = 0): boolean {
  if (expression === undefined || depth === 8) return false;
  const node = unwrap(expression);
  const flags = (child: ts.Expression | undefined) => flagged(child, context, depth + 1);
  if (ts.isStringLiteralLike(node)) return FLAG_STRINGS.includes(node.text);
  if (ts.isBinaryExpression(node)) return flags(node.left) || flags(node.right);
  if (ts.isConditionalExpression(node)) return flags(node.whenTrue) || flags(node.whenFalse);
  if (ts.isObjectLiteralExpression(node)) return node.properties.some(property => {
    if (ts.isSpreadAssignment(property)) return flags(property.expression);
    if (ts.isShorthandPropertyAssignment(property)) return ["flag", "flags"].includes(property.name.text) && flags(property.name);
    if (!ts.isPropertyAssignment(property)) return false;
    const name = ts.isComputedPropertyName(property.name) ? property.name.expression : property.name;
    return (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) && ["flag", "flags"].includes(name.text) && flags(property.initializer);
  });
  if (ts.isIdentifier(node)) {
    const decl = context.binding(node);
    if (decl !== undefined && ts.isVariableDeclaration(decl)) return flags(decl.initializer);
  }
  return callName(node, context, FLAG_CONSTANTS) !== undefined;
}

const rawDurability = hintedShape(/\b(?:(?:rename|link|fsync|fdatasync|appendFile)(?:Sync)?|sync|datasync|syncDirectory|syncDir|syncReplacementDirectory|fsyncPath|O_EXCL|O_APPEND)\b|['"`](?:[wa]x|x[wa]|as|sa|a)\+?['"`]|\\[ux]/u, (node, context) => {
  if (!ts.isCallExpression(node)) return false;
  let callee = unwrap(node.expression);
  let args: readonly ts.Expression[] = node.arguments;
  const member = accessName(callee);
  if ((member === "call" || member === "apply" || member === "bind") && (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee))) {
    callee = callee.expression;
    const list = args[1];
    args = member !== "apply" ? args.slice(1) : list !== undefined && ts.isArrayLiteralExpression(list) ? list.elements : [];
  }
  const kinds = operations(callee, context);
  return (kinds & RAW_CALL) !== 0 ||
    (kinds & ARG_1_FLAGS) !== 0 && flagged(args[1], context) ||
    (kinds & ARG_2_FLAGS) !== 0 && flagged(args[2], context);
});

interface Classification {
  readonly file: string;
  readonly protocol: string;
  /** Whole trimmed lines; repeated occurrences must carry an explicit count. */
  readonly lines: readonly (string | readonly [line: string, count: number])[];
}

const CLASSIFIED: readonly Classification[] = [
  { file: "core/src/persistence/durable-replacement.ts", protocol: "shared replacement", lines: [
    ["await handle.sync();", 2],
    'const handle = await io.open(temporary, "wx+", 0o600);',
    "if (options.privateDirectory) await io.syncDirectory(directory, true);",
    "await io.rename(temporary, target);",
    "await io.syncDirectory(directory, options.privateDirectory);",
  ] },
  { file: "core/src/persistence/journal.ts", protocol: "append-only journal", lines: [
    'this.handle = await open(this.path, "a+", 0o600);',
    "await this.syncDir(dir);",
    'await handle.appendFile(`${lead}${line}\\n`, "utf8");',
    ["await handle.sync();", 2],
  ] },
  { file: "core/src/persistence/attempt-lock.ts", protocol: "lock by hard link", lines: [
    "await link(tmpPath, this.lockPath);",
  ] },
  { file: "core/src/execution/continuity-store.ts", protocol: "private directory creation and immutable checkpoint publication (including its existing no-hard-link fallback)", lines: [
    "await syncReplacementDirectory(parent, true, true);",
    'const handle = await fs.open(path, "wx", CONTINUITY_FILE_MODE);',
    "await handle.sync();",
    "await syncReplacementDirectory(dirname(path), true, true);",
    "await fs.link(temporary, path);",
    "await fs.rename(temporary, path);",
    "await syncReplacementDirectory(directory, true, true);",
  ] },
  { file: "core/src/cli/commands/metrics-export.ts", protocol: "publish without overwrite by hard link", lines: [
    'fd = openSync(temporary, "wx", 0o600);', "fsyncSync(fd);", "linkSync(temporary, path);",
  ] },
  { file: "core/src/cli/commands/durable-file.ts", protocol: "WD7/B7-43 pinned private output durability", lines: [
    "await fsyncPath(path);", "await fsyncPath(dirname(path));", "try { await handle.sync(); } finally { await handle.close(); }",
  ] },
  { file: "core/src/git/protected-commit.ts", protocol: "exclusive Git staging and index lock", lines: [
    'const snapshotPath = join(stage, `content-${index}`); writeFileSync(snapshotPath, bytes, { mode: 0o600, flag: "wx" });',
    "const lock = openSync(lockPath, constants.O_RDWR | constants.O_CREAT | constants.O_EXCL, 0o600);",
    "writeFileSync(lock, stagedIndex); fsyncSync(lock);",
    "renameSync(lockPath, aside);",
    ["renameSync(lockPath, indexPath);", 2],
    "try { fsyncSync(indexDirectory); } finally { closeSync(indexDirectory); }",
  ] },
  { file: "core/src/git/protected-reconcile.ts", protocol: "Git index lock recovery", lines: [
    "const lock = adopted ?? openSync(lockPath, constants.O_RDWR | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);",
    "fsyncSync(lock);", "renameSync(lockPath, indexPath);", "try { fsyncSync(indexDirectory); } finally { closeSync(indexDirectory); }",
  ] },
  { file: "core/src/git/closure.ts", protocol: "create-only closure staging", lines: [
    'writeFileSync(file, after.get(path)!, { flag: "wx", mode: 0o600 });',
  ] },
  { file: "core/src/registry/plan-admission.ts", protocol: "create-only plan admission", lines: [
    'const fd = openSync(target, "wx", 0o644);', "fsyncSync(fd);",
  ] },
  { file: "core/src/workflow/visual-references.ts", protocol: "create-only visual inputs and frames", lines: [
    'await writeFile(path, text, { flag: "wx", mode: 0o600 });',
    'await writeFile(frame.path, verified.images.get(frame.id)!, { flag: "wx", mode: 0o444 });',
  ] },
  { file: "core/src/adapters/system-prompt-file.ts", protocol: "exclusive initial creation, separate descriptor-proven reuse", lines: [
    "const handle = await open(path, flags, 0o600);",
  ] },
  { file: "core/src/observability/rebuild.ts", protocol: "SQLite swap with retained database and sidecar compensation", lines: [
    "await link(targetPath, retainedPath);",
    "await doRename(`${targetPath}${suffix}`, `${retainedPath}${suffix}`);",
    "await doRename(candidatePath, targetPath);",
    "await doRename(`${retainedPath}${suffix}`, `${targetPath}${suffix}`);",
  ] },
];

function classifiedSites(): string[] {
  return CLASSIFIED.flatMap(({ file, lines }) => lines.map(entry => {
    const [line, count] = typeof entry === "string" ? [entry, 1] : entry;
    return `${file} :: ${line} :: ${count}`;
  }));
}

test("raw durable-write spellings occur only in the replacement helper or exact classified protocols", () => {
  const known = classifiedSites();
  assert.equal(new Set(known).size, known.length, "a site must have one classification");
  assertRatchet(scanShape(rawDurability), known);
});

test("durable replacement fence refuses raw flags, moves and sync spellings and empty roots", t => {
  assertPlants(rawDurability, [
    ...FLAG_STRINGS.map(flag => `fs.open(path, ${JSON.stringify(flag)});`),
    'openSync(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL);',
    'const { O_EXCL: exclusive } = fs.constants; fs.open(path, exclusive | fs.constants.O_CREAT);',
    'const flag = exists ? "r+" : (fs.constants["O_APPEND"] | fs.constants.O_CREAT); fs.open(path, flag);',
    'const flag = "wx"; const options = { mode: 0o600, flag }; fs.writeFile(path, bytes, options);',
    'import { writeFileSync as write } from "node:fs"; write(path, bytes, { ["flag"]: "wx" });',
    'fs["createWriteStream"](path, { flags: "ax" });',
    'import { rename } from "node:fs/promises"; rename(stage, target);',
    'import { renameSync as move } from "node:fs"; move(stage, target);',
    'import * as fs from "node:fs/promises"; fs.rename(stage, target);',
    'import fs from "node:fs"; fs["renameSync"](stage, target);',
    'const { link: publish } = require("node:fs/promises"); publish(stage, target);',
    'import * as fs from "node:fs"; fs["linkSync"](stage, target);',
    'import { rename as move } from "node:fs/promises"; const install = injected ?? move; install(stage, target);',
    'const install = fs.rename.bind(fs); install(stage, target);',
    'fs.rename.call(fs, stage, target);', 'fs.link.apply(fs, [stage, target]);',
    'fs.open.call(fs, path, "wx");', 'fs.open.apply(fs, [path, "wx"]);', 'fs.open.bind(fs, path, "wx")();',
    'await directory.sync();', 'await directory["datasync"]();', 'await fs.fsync(fd);', 'fs.fsyncSync(fd);',
    'await fs.fdatasync(fd);', 'fs.fdatasyncSync(fd);',
    'const { sync: flush } = directory; await flush();', 'await syncDirectory(path);',
    'await this.syncDir(path);', 'await fsyncPath(path);', 'await syncReplacementDirectory(path, true, true);',
    'await file.appendFile(line);', 'fs.appendFileSync(path, line);',
  ], [
    'replaceDurableFile(target, value);', 'fs.open(path, "r+");', 'fs.writeFile(path, bytes, { encoding: "utf8" });',
    'fs.writeFile(path, "wx", { mode: 0o600 });', 'const sample = "await directory.sync()"; // fs.rename(source, target);',
    'function format(key: string, rename: (s: string) => string) { return rename(key); }',
  ]);
  assertEmptyRoots(t, rawDurability);
});
