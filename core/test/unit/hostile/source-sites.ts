import assert from "node:assert/strict";
import { closeSync, constants, fstatSync, lstatSync, openSync, opendirSync, readSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { CODE_EXTS, DEFAULT_PRUNE } from "../meta/_walk.ts";

export const SOURCE_ROOTS = ["core/src", "dashboard/src", "dashboard/shared", "docs/driving"] as const;
const MAX_FILES = 4096;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 64 * MAX_FILE_BYTES;

const YAML = "yaml";
const VALUE = "@sinclair/typebox/value";
const COMPILER = "@sinclair/typebox/compiler";
const COMPILED = "<compiled TypeBox>";
const LIBRARIES = new Set([YAML, VALUE, COMPILER]);

export interface SourceSite {
  readonly key: string;
  readonly line: number;
  readonly column: number;
  readonly lineText: string;
  readonly kind: "json" | "yaml" | "typebox";
}

export function fileOnlyChecker(file: ts.SourceFile): ts.TypeChecker {
  // Resolve local bindings, including shadowing, without reading dependency
  // source, the project config or any TS libraries. The host contains one file.
  const host: ts.CompilerHost = {
    getSourceFile: name => name === file.fileName ? file : undefined,
    getDefaultLibFileName: () => "",
    getCurrentDirectory: () => "/",
    useCaseSensitiveFileNames: () => true,
    getCanonicalFileName: name => name,
    getNewLine: () => "\n",
    fileExists: name => name === file.fileName,
    readFile: name => name === file.fileName ? file.text : undefined,
    writeFile: () => assert.fail("the boundary scan does not emit"),
  };
  return ts.createProgram([file.fileName], { allowJs: true, noResolve: true, noLib: true, types: [] }, host).getTypeChecker();
}

function member(expression: ts.Expression): readonly [ts.Expression, string] | undefined {
  if (ts.isPropertyAccessExpression(expression)) return [expression.expression, expression.name.text];
  if (ts.isElementAccessExpression(expression) && ts.isStringLiteralLike(expression.argumentExpression)) {
    return [expression.expression, expression.argumentExpression.text];
  }
  return undefined;
}

function staticName(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  if (ts.isComputedPropertyName(name) && ts.isStringLiteralLike(name.expression)) return name.expression.text;
  return undefined;
}

function moduleOrigin(specifier: ts.Expression): string | undefined {
  return ts.isStringLiteralLike(specifier) && LIBRARIES.has(specifier.text) ? specifier.text : undefined;
}

function select(origin: string | undefined, key: string | undefined): string | undefined {
  if (origin === undefined || key === undefined) return undefined;
  if (origin === "globalThis") return key === "JSON" ? "JSON" : undefined;
  return key === "default" && LIBRARIES.has(origin) ? origin : `${origin}.${key}`;
}

function importOrigin(node: ts.ImportClause | ts.ImportSpecifier | ts.NamespaceImport): string | undefined {
  const clause = ts.isImportClause(node) ? node : ts.isImportSpecifier(node) ? node.parent.parent : node.parent;
  if (clause.isTypeOnly || ts.isImportSpecifier(node) && node.isTypeOnly) return undefined;
  const module = moduleOrigin(clause.parent.moduleSpecifier);
  return ts.isImportSpecifier(node) ? select(module, (node.propertyName ?? node.name).text) : module;
}

function matchCalls(file: ts.SourceFile): (call: ts.CallExpression) => SourceSite["kind"] | undefined {
  let checker: ts.TypeChecker | undefined;
  const resolving = new Set<ts.Node>();
  const memo = new Map<ts.Node, string | undefined>();

  function identifier(expression: ts.Identifier): string | undefined {
    checker ??= fileOnlyChecker(file);
    const declaration = checker.getSymbolAtLocation(expression)?.declarations?.[0];
    if (declaration === undefined) {
      return ["JSON", "globalThis", "require"].includes(expression.text) ? expression.text : undefined;
    }
    if (ts.isImportClause(declaration) || ts.isImportSpecifier(declaration) || ts.isNamespaceImport(declaration)) {
      return importOrigin(declaration);
    }
    const binding = ts.isBindingElement(declaration) && ts.isObjectBindingPattern(declaration.parent) ? declaration : undefined;
    const variable = binding === undefined ? declaration : binding.parent.parent;
    if (!ts.isVariableDeclaration(variable) || !ts.isVariableDeclarationList(variable.parent) ||
        (variable.parent.flags & ts.NodeFlags.Const) === 0 || variable.initializer === undefined) return undefined;
    const initializer = origin(variable.initializer);
    return binding === undefined ? initializer : select(initializer, staticName(binding.propertyName ?? expression));
  }

  function resolve(expression: ts.Expression): string | undefined {
    if (ts.isIdentifier(expression)) return identifier(expression);
    if (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) || ts.isTypeAssertionExpression(expression) ||
        ts.isNonNullExpression(expression) || ts.isSatisfiesExpression(expression)) return origin(expression.expression);
    const access = member(expression);
    if (access !== undefined) return select(origin(access[0]), access[1]);
    if (!ts.isCallExpression(expression)) return undefined;
    const callee = origin(expression.expression);
    if (callee === "require" && expression.arguments.length === 1) return moduleOrigin(expression.arguments[0]!);
    if (callee === `${COMPILER}.TypeCompiler.Compile`) return COMPILED;
    return undefined;
  }

  function origin(expression: ts.Expression): string | undefined {
    if (memo.has(expression)) return memo.get(expression);
    if (resolving.has(expression)) return undefined;
    resolving.add(expression);
    const result = resolve(expression);
    resolving.delete(expression);
    memo.set(expression, result);
    return result;
  }

  return call => {
    const callee = origin(call.expression);
    if (callee === "JSON.parse") return "json";
    if (callee === `${YAML}.parse` || callee === `${YAML}.parseDocument`) return "yaml";
    if (callee === `${VALUE}.Value.Check` || callee === `${VALUE}.Check` ||
        callee === `${VALUE}.Value.Parse` || callee === `${VALUE}.Parse` || callee === `${COMPILED}.Check`) return "typebox";
    return undefined;
  };
}

function scopeOf(node: ts.Node): string {
  const names: string[] = [];
  for (let parent = node.parent; parent !== undefined; parent = parent.parent) {
    if ((ts.isFunctionDeclaration(parent) || ts.isClassDeclaration(parent) || ts.isMethodDeclaration(parent)) && parent.name) {
      names.push(staticName(parent.name) ?? "<computed>");
    } else if ((ts.isArrowFunction(parent) || ts.isFunctionExpression(parent)) &&
        ts.isVariableDeclaration(parent.parent) && ts.isIdentifier(parent.parent.name)) {
      names.push(parent.parent.name.text);
    }
  }
  return names.reverse().join(".") || "<module>";
}

export function vueScripts(text: string): string {
  const gaps = (part: string) => part.replace(/[^\r\n\u2028\u2029]/g, " ");
  const parts: string[] = [];
  let after = 0;
  for (const script of text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/dgu)) {
    const [start, end] = script.indices![1]!;
    parts.push(gaps(text.slice(after, start)), text.slice(start, end));
    after = end;
  }
  parts.push(gaps(text.slice(after)));
  return parts.join("");
}

export function scanText(path: string, text: string): SourceSite[] {
  // Only a known library or the JSON global can start a tracked chain, even
  // through local aliases. Keep escaped spellings for the syntax pass too.
  if (!/\b(?:yaml|typebox)\b|\\[ux]/u.test(text) && !(text.includes("JSON") && text.includes("parse"))) return [];
  const vue = path.endsWith(".vue");
  const file = ts.createSourceFile(vue ? `${path}.ts` : path, vue ? vueScripts(text) : text, ts.ScriptTarget.Latest, true);
  const kindOf = matchCalls(file);
  const sites: SourceSite[] = [];
  const counts = new Map<string, number>();
  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node)) {
      const kind = kindOf(node);
      if (kind !== undefined) {
        const start = node.getStart(file);
        const { line, character } = file.getLineAndCharacterOfPosition(start);
        const lines = file.getLineStarts();
        const base = `${path} :: ${scopeOf(node)} :: ${node.getText(file)}`;
        const count = (counts.get(base) ?? 0) + 1;
        counts.set(base, count);
        const key = count === 1 ? base : `${base} [${count}]`;
        sites.push({ key, kind, line: line + 1, column: character + 1, lineText: text.slice(lines[line], lines[line + 1]).trim() });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return sites;
}

function code(path: string): boolean {
  return !/\.(?:test|spec)\.[^.]+$/u.test(path) && CODE_EXTS.some(ext => path.endsWith(ext));
}

function* shippedFiles(root: string, prefix: string): Generator<string> {
  const dir = opendirSync(join(root, prefix));
  try {
    for (let entry = dir.readSync(); entry !== null; entry = dir.readSync()) {
      if ((DEFAULT_PRUNE as readonly string[]).includes(entry.name)) continue;
      const path = `${prefix}/${entry.name}`;
      assert.ok(!entry.isSymbolicLink(), `source inventory incomplete: linked source path ${path}`);
      if (entry.isDirectory()) yield* shippedFiles(root, path);
      else if (entry.isFile() && code(path)) yield path;
    }
  } finally { dir.closeSync(); }
}

function scanFile<T>(root: string, path: string, budget: { bytes: number }, inspect: (path: string, text: string) => T[]): T[] {
  const descriptor = openSync(join(root, path), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(descriptor);
    assert.ok(stat.isFile(), `source inventory incomplete: not a regular file: ${path}`);
    assert.ok(stat.size <= MAX_FILE_BYTES, `source inventory incomplete: file exceeds budget S (1 MiB): ${path}`);
    assert.ok(budget.bytes + stat.size <= MAX_TOTAL_BYTES, `source inventory incomplete: scan exceeds budget S (64 MiB): ${path}`);
    budget.bytes += stat.size;
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = readSync(descriptor, bytes, offset, bytes.length - offset, offset);
      assert.ok(count > 0, `source inventory incomplete: file changed during scan: ${path}`);
      offset += count;
    }
    assert.equal(fstatSync(descriptor).size, stat.size, `source inventory incomplete: file changed during scan: ${path}`);
    return inspect(path, bytes.toString("utf8"));
  } finally { closeSync(descriptor); }
}

/** Budget S: bound file count and bytes before reading; retain only site metadata. */
export function scanSources(root: string, prefixes: readonly string[] = SOURCE_ROOTS): SourceSite[] {
  return scanShipped(root, scanText, prefixes);
}

export function scanShipped<T>(root: string, inspect: (path: string, text: string) => T[], prefixes: readonly string[] = SOURCE_ROOTS): T[] {
  assert.ok(prefixes.length > 0, "source inventory incomplete: no scan roots");
  const budget = { bytes: 0 };
  let files = 0;
  const sites: T[] = [];
  for (const prefix of prefixes) {
    assert.ok(lstatSync(join(root, prefix), { throwIfNoEntry: false })?.isDirectory(),
      `source inventory incomplete: missing or non-directory scan root: ${prefix}`);
    const before = files;
    for (const path of shippedFiles(root, prefix)) {
      files += 1;
      assert.ok(files <= MAX_FILES, `source inventory incomplete: scan exceeds budget S (4096 files): ${path}`);
      for (const site of scanFile(root, path, budget, inspect)) sites.push(site);
    }
    assert.ok(files > before, `source inventory incomplete: empty scan root: ${prefix}`);
  }
  return sites;
}
