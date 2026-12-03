import ts from "typescript";
import { callName, hintedShape, unwrap, type ShapeContext } from "./_text-shapes.ts";

const REGEXP = new Set(["RegExp"]);
// Read regex atoms rather than treating escaped operators or character-class
// members as quantifiers. Groups and alternatives delimit adjacent runs.
const TOKEN = /\[(?:\\[\s\S]|[^\\\]])*\]|\\[\s\S]|\(\?(?:[=!]|<[=!]|:)|\{\d+,\}|\{\d+(?:,\d+)?\}|[\s\S]/gu;
const OPEN = /^(?:[+*]|\{\d+,\})$/u;
const ALPHABET = Array.from({ length: 128 }, (_, unit) => String.fromCharCode(unit));

function hits(a: string, b: string, flags: string): boolean {
  try {
    const keptFlags = flags.replace(/[dgy]/gu, "");
    const left = new RegExp(`^(?:${a})$`, keptFlags);
    const right = new RegExp(`^(?:${b})$`, keptFlags);
    return [...ALPHABET, ...a, ...b, "\u2028", "😀"].some(char => left.test(char) && right.test(char));
  } catch { return false; }
}

export function overlappingRepeats(pattern: string, flags = ""): boolean {
  const tokens = pattern.match(TOKEN) ?? [];
  let opens = 0;
  let lookOpen = false;
  const groups: { readonly look: boolean; start: number }[] = [];
  let previous: { atom: string; end: number } | undefined;
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (token.startsWith("(")) {
      groups.push({ look: /^\(\?(?:[=!]|<[=!])$/u.test(token), start: index });
      previous = undefined;
    } else if (token === "|") {
      previous = undefined;
    } else if (token === ")") {
      const group = groups.pop();
      if (group && OPEN.test(tokens[index + 1] ?? "")) {
        // An open repeat on the group of an already open atom, e.g. (a+)+.
        if (OPEN.test(tokens[group.start + 2] ?? "") && index === group.start + 3) return true;
      }
      previous = undefined;
    } else if (OPEN.test(token)) {
      opens += 1;
      lookOpen ||= groups.some(group => group.look);
      const atom = tokens[index - 1] ?? "";
      if (previous && hits(previous.atom, atom, flags)) {
        const between = tokens.slice(previous.end + 1, index - 1).filter(part => part !== "?");
        if (between.length === 0 || between.length === 1 && hits(previous.atom, between[0]!, flags) && hits(atom, between[0]!, flags)) return true;
      }
      previous = { atom, end: index };
    }
  }
  return opens > 1 && lookOpen;
}

function patternText(node: ts.Expression, context: ShapeContext, depth = 0): string | undefined {
  if (depth === 8) return undefined;
  node = unwrap(node);
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isIdentifier(node)) {
    const ref = context.binding(node);
    if (ref && ts.isVariableDeclaration(ref) && ref.initializer) return patternText(ref.initializer, context, depth + 1);
  }
  return undefined;
}

export const openRepeat = hintedShape(/[+*]|\{\d+,\}/u, (node, context) => {
  if (ts.isRegularExpressionLiteral(node)) {
    const value = node.getText(context.file);
    const slash = value.lastIndexOf("/");
    return overlappingRepeats(value.slice(1, slash), value.slice(slash + 1));
  }
  if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && node.arguments?.[0] &&
      /\bRegExp\b|\\[ux]/u.test(context.file.text) && callName(node.expression, context, REGEXP) === "RegExp") {
    const pattern = patternText(node.arguments[0], context);
    const flags = node.arguments[1] === undefined ? "" : patternText(node.arguments[1], context);
    return pattern !== undefined && overlappingRepeats(pattern, flags);
  }
  if (ts.isPropertyAssignment(node) && (ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name)) && node.name.text === "pattern") {
    const pattern = patternText(node.initializer, context);
    return pattern !== undefined && overlappingRepeats(pattern);
  }
  return false;
});
