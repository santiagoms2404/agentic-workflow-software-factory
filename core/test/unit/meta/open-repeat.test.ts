import { test } from "node:test";
import { assertRatchet } from "./_ratchet.ts";
import { openRepeat } from "./_open-repeat.ts";
import { assertEmptyRoots, assertPlants, scanShape } from "./_text-shapes.ts";

// Anchored validators make a fixed number of linear passes from the same start.
// The Basic pattern is unanchored and its lookahead instead restarts per match candidate.
const EXCEPTIONS = [
  String.raw`core/src/registry/catalog-schema.ts :: pattern: "^(?!\\+)(?!.*\\s)(?!.*:)(?!.*/)[^\\s:/]+$", :: 1`,
  String.raw`core/src/registry/catalog-schema.ts :: pattern: "^(?!\\+)(?!.*\\s)(?!.*:)(?!-)(?!\\.)(?!.*//)(?!.*(?:^|/)\\.)(?!.*(?:^|/)[^/]*\\.lock(?:/|$))(?!.*\\.\\.)(?!.*@\\{)(?!.*[~^?*\\[\\\\])(?!.*\\/$)(?!.*\\.$)(?!@$)[^\\s:]+$", :: 1`,
  String.raw`core/src/contracts/closure-record.ts :: const path = Type.String({ minLength: 1, pattern: "^(?!/)(?![\\s\\S]*(?:^|[/\\n\\r\\u2028\\u2029])\\.\\.(?:[/\\n\\r\\u2028\\u2029]|$))[^\\\\]+$" }); :: 1`,
  String.raw`core/src/contracts/envelope-base.ts :: /^(?![/\\])(?![A-Za-z]:)(?!\.\/)(?![\s\S]*(?:^|[/\n\r\u2028\u2029])\.\.(?:[/\n\r\u2028\u2029]|$))(?![\s\S]*\/\/)(?![\s\S]*\/$)[^\\]+$/; :: 1`,
  String.raw`core/src/contracts/shift-selection-record.ts :: path: Type.String({ pattern: "^(?!/)(?![\\s\\S]*(?:^|[/\\n\\r\\u2028\\u2029])\\.\\.(?:[/\\n\\r\\u2028\\u2029]|$))[^\\\\]+\\.md$" }), :: 1`,
] as const;
const PENDING = String.raw`dashboard/shared/credential-patterns.ts :: /\bBasic\s+(?:[A-Za-z0-9+/]{12,}={1,2}|(?=.*[0-9+/])[A-Za-z0-9+/]{12,}={0,2}|[A-Za-z0-9+/]{20,}={0,2})/, :: 1`;

test("source patterns with overlapping open repeats are classified", () => {
  assertRatchet(scanShape(openRepeat), [...EXCEPTIONS, PENDING]);
});

test("open-repeat fence refuses literal, constructor and schema spellings and empty roots", t => {
  assertPlants(openRepeat, [
    '/(?=.*!)a+/;', '/[a-z]+[a-z]{2,}$/;', '/(?:a+)+$/;',
    'new RegExp("(?=.*!)a+");', 'const R = globalThis["RegExp"]; R(".*a.*b");',
    'const limit = "(?=.*!)a+"; Type.String({ pattern: limit });',
  ], ['/a+!b+/;', '/(a{1,12})+$/;', '/[A-Z]+(?:-[A-Z]+)*$/;', '/(?=.{1,16}$)[a-z]+/;',
    'new RegExp("a{1,10}.*");', 'const example = "new RegExp(.*a.*)";']);
  assertEmptyRoots(t, openRepeat);
});
