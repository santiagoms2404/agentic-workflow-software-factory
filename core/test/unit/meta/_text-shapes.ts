import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import ts from "typescript";
import { fileOnlyChecker, scanShipped, vueScripts } from "../hostile/source-sites.ts";
import { assertRatchet } from "./_ratchet.ts";
import { repoRoot } from "./_walk.ts";

type Binding = ts.VariableDeclaration | ts.BindingElement | ts.ImportSpecifier | ts.NamespaceImport;
export interface ShapeContext {
  readonly file: ts.SourceFile;
  binding(node: ts.Identifier): Binding | undefined;
}
export type Shape = ((node: ts.Node, context: ShapeContext) => boolean) & { readonly hint?: RegExp };
export function hintedShape(hint: RegExp, match: Shape): Shape {
  return Object.assign(match, { hint });
}

/** Budget S, using the same bounded, fail-closed source reader as the boundary inventory. */
export function scanShape(shape: Shape, root = repoRoot(), prefixes?: readonly string[]): string[] {
  return scanShipped(root, (path, text) => shapeSites(path, text, shape), prefixes);
}

export function shapeSites(path: string, text: string, shape: Shape): string[] {
  if (shape.hint !== undefined && !shape.hint.test(text)) return [];
  const vue = path.endsWith(".vue");
  const file = ts.createSourceFile(vue ? `${path}.ts` : path, vue ? vueScripts(text) : text, ts.ScriptTarget.Latest, true);
  let checker: ts.TypeChecker | undefined;
  const candidates = new Set<string>();
  function collect(node: ts.Node): void {
    if ((ts.isVariableDeclaration(node) || ts.isBindingElement(node) || ts.isImportSpecifier(node) ||
        ts.isNamespaceImport(node)) && ts.isIdentifier(node.name)) candidates.add(node.name.text);
    ts.forEachChild(node, collect);
  }
  collect(file);
  const context: ShapeContext = {
    file,
    binding(node) {
      if (!candidates.has(node.text)) return undefined;
      checker ??= fileOnlyChecker(file);
      const symbol = ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node);
      const declaration = symbol?.declarations?.[0];
      return declaration !== undefined && (ts.isVariableDeclaration(declaration) || ts.isBindingElement(declaration) ||
        ts.isImportSpecifier(declaration) || ts.isNamespaceImport(declaration)) ? declaration : undefined;
    },
  };
  const occurrences = new Map<string, number>();
  const starts = file.getLineStarts();
  function visit(node: ts.Node): void {
    if (shape(node, context)) {
      const anchor = ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node;
      const { line } = file.getLineAndCharacterOfPosition(anchor.getStart(file));
      const key = `${path} :: ${text.slice(starts[line], starts[line + 1]).trim()}`;
      occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return [...occurrences].map(([key, count]) => `${key} :: ${count}`);
}

export function assertPlants(shape: Shape, refused: readonly string[], allowed: readonly string[]): void {
  for (const text of refused) {
    const sites = shapeSites("plant.ts", text, shape);
    assert.ok(sites.length > 0, text);
    assert.throws(() => assertRatchet(sites, []), /new site:/u);
  }
  for (const text of allowed) assert.deepEqual(shapeSites("control.ts", text, shape), [], text);
}

export function assertEmptyRoots(t: TestContext, shape: Shape): void {
  const root = mkdtempSync(join(tmpdir(), "awsf-shape-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.throws(() => scanShape(shape, root, ["source"]), /missing or non-directory scan root/u);
  mkdirSync(join(root, "source"));
  assert.throws(() => scanShape(shape, root, ["source"]), /empty scan root/u);
}

export function unwrap(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) ||
    ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node)) node = node.expression;
  return node;
}

function literalName(node: ts.Node | undefined): string | undefined {
  return node !== undefined && (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) ? node.text : undefined;
}

export function accessName(node: ts.Expression): string | undefined {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) return node.argumentExpression.text;
  return undefined;
}

// Resolve simple local aliases and object destructuring, not arbitrary data flow.
export function callName(node: ts.Expression, context: ShapeContext, names: ReadonlySet<string>, depth = 0): string | undefined {
  if (depth === 8) return undefined;
  node = unwrap(node);
  const member = accessName(node);
  if (member !== undefined && names.has(member)) return member;
  if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "bind") {
    return callName(node.expression.expression, context, names, depth + 1);
  }
  if (!ts.isIdentifier(node)) return undefined;
  const declaration = context.binding(node);
  if (declaration !== undefined && ts.isVariableDeclaration(declaration) && declaration.initializer !== undefined) {
    return callName(declaration.initializer, context, names, depth + 1);
  }
  if (declaration !== undefined && (ts.isBindingElement(declaration) || ts.isImportSpecifier(declaration))) {
    const name = literalName(declaration.propertyName ?? declaration.name);
    return name !== undefined && names.has(name) ? name : undefined;
  }
  return names.has(node.text) ? node.text : undefined;
}

const TEXT_CUTS = new Set(["slice", "substring", "substr"]);
const BYTE_CUTS = new Set(["slice", "subarray"]);
const CUTS = new Set([...TEXT_CUTS, ...BYTE_CUTS, "clipText"]);
const SCRUBS = new Set(["scrubCredentialString", "scrubCredentials", "scrubJsonText", "stringifyRedacted", "scrubAndClip", "boundText"]);
const DECODE = new Set(["decode", "decodePersistenceUtf8"]);
const DECODE_CHAIN = new Set(["from", "toString"]);

function candidate(node: ts.Expression | undefined): boolean {
  if (node === undefined) return false;
  node = unwrap(node);
  if (ts.isNumericLiteral(node)) return true;
  if (ts.isPrefixUnaryExpression(node)) return node.operator === ts.SyntaxKind.MinusToken && candidate(node.operand);
  if (ts.isBinaryExpression(node)) return candidate(node.left) || candidate(node.right);
  if (ts.isConditionalExpression(node)) return candidate(node.whenTrue) || candidate(node.whenFalse);
  if (ts.isIdentifier(node)) return /budget|cap|limit|max|room|ceiling|bound|width|(?:^|_)end$/iu.test(node.text);
  return false;
}

export const textCut = hintedShape(/\b(?:slice|substr|substring)\b|\\[ux]/u, (node, context) => {
  if (!ts.isCallExpression(node) || node.arguments.length === 0) return false;
  const expr = unwrap(node.expression);
  const viaCall = ts.isPropertyAccessExpression(expr) && expr.name.text === "call";
  const [start, end] = viaCall ? node.arguments.slice(1) : node.arguments;
  const name = callName(viaCall ? expr.expression : expr, context, TEXT_CUTS);
  if (name === undefined) return false;
  if (name === "substr") return end !== undefined;
  return start !== undefined && (ts.isNumericLiteral(start) && start.text === "0" && candidate(end) ||
    end === undefined && (ts.isPrefixUnaryExpression(start) && start.operator === ts.SyntaxKind.MinusToken && candidate(start) ||
    ts.isBinaryExpression(start) && start.operatorToken.kind === ts.SyntaxKind.MinusToken && accessName(unwrap(start.left)) === "length"));
});

function containsCut(node: ts.Expression, context: ShapeContext, cuts: ReadonlySet<string>, depth = 0): boolean {
  if (depth === 8) return false;
  node = unwrap(node);
  const into = (child: ts.Expression) => containsCut(child, context, cuts, depth + 1);
  if (ts.isIdentifier(node)) {
    const decl = context.binding(node);
    return decl !== undefined && ts.isVariableDeclaration(decl) && decl.initializer !== undefined && into(decl.initializer);
  }
  if (ts.isConditionalExpression(node)) return into(node.whenTrue) || into(node.whenFalse);
  if (ts.isTemplateExpression(node)) return node.templateSpans.some(span => into(span.expression));
  if (!ts.isCallExpression(node)) return false;
  if (callName(node.expression, context, cuts) !== undefined) return node.arguments.length > 0;
  if (callName(node.expression, context, DECODE_CHAIN) === "from") return node.arguments.some(into);
  if (ts.isPropertyAccessExpression(node.expression) || ts.isElementAccessExpression(node.expression)) return into(node.expression.expression);
  return false;
}

export const byteCut = hintedShape(/\b(?:subarray|slice)\b|\\[ux]/u, (node, context) => {
  if (!ts.isCallExpression(node)) return false;
  const expr = unwrap(node.expression);
  if (callName(expr, context, DECODE) !== undefined) return node.arguments.some(arg => containsCut(arg, context, BYTE_CUTS));
  if (callName(expr, context, BYTE_CUTS) === "subarray") return node.arguments.length > 0;
  return callName(expr, context, DECODE_CHAIN) === "toString" && (ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr)) &&
    (node.arguments.length === 0 || node.arguments.some(arg => ts.isStringLiteralLike(arg) && /^utf-?8$/iu.test(arg.text))) &&
    containsCut(expr.expression, context, BYTE_CUTS);
});

export const preScrubCut = hintedShape(/\b(?:slice|substring|substr|subarray|clipText)\b|\\[ux]/u, (node, context) => {
  if (!ts.isCallExpression(node) || !node.arguments[0]) return false;
  return callName(node.expression, context, SCRUBS) !== undefined && containsCut(node.arguments[0], context, CUTS);
});

function plainMap(node: ts.Expression, context: ShapeContext, depth = 0): boolean {
  if (depth === 8) return false;
  node = unwrap(node);
  if (ts.isObjectLiteralExpression(node)) return !node.properties.some(property => ts.isPropertyAssignment(property) &&
    literalName(property.name) === "__proto__" && property.initializer.kind === ts.SyntaxKind.NullKeyword);
  if (ts.isIdentifier(node)) {
    const decl = context.binding(node);
    return decl !== undefined && ts.isVariableDeclaration(decl) && decl.initializer !== undefined && plainMap(decl.initializer, context, depth + 1);
  }
  return false;
}

const FIRST_ASSIGN = ts.SyntaxKind.FirstAssignment;
const LAST_ASSIGN = ts.SyntaxKind.LastAssignment;
export const mapWrite = hintedShape(/\]|__proto__|\\[ux]/u, (node, context) => {
  if (!ts.isBinaryExpression(node) || node.operatorToken.kind < FIRST_ASSIGN || node.operatorToken.kind > LAST_ASSIGN) return false;
  const target = unwrap(node.left);
  if (ts.isPropertyAccessExpression(target)) return target.name.text === "__proto__" && plainMap(target.expression, context);
  if (!ts.isElementAccessExpression(target)) return false;
  const key = unwrap(target.argumentExpression);
  if (ts.isNumericLiteral(key) || ts.isStringLiteralLike(key) && key.text !== "__proto__") return false;
  return plainMap(target.expression, context);
});
