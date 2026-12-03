import { test } from "node:test";
import { assertRatchet } from "./_ratchet.ts";
import { assertEmptyRoots, assertPlants, preScrubCut, scanShape } from "./_text-shapes.ts";

test("no raw source cut directly feeds a credential scrubber", () => {
  assertRatchet(scanShape(preScrubCut), []);
});

test("scrub-before-cut fence refuses cuts and aliases entering scrubbers and empty roots", t => {
  assertPlants(preScrubCut, [
    'scrubCredentialString(value.slice(0, 19));', 'scrubCredentialString(clipText(value, count));',
    'scrubCredentials(value["slice"](-19));', 'boundText(raw.substring(0, limit), 10);',
    'import { scrubCredentialString as safe } from "./redaction.ts"; const cut = raw.substr(0, limit); safe(cut);',
    'import * as r from "./redaction.ts"; r["scrubJsonText"](raw.slice(0, limit).trim());',
    'const { scrubAndClip: show } = format; show(raw.slice(0, limit), 18);',
    'scrubCredentialString(`detail: ${raw.slice(0, limit)}`);',
  ], ['clipText(scrubCredentialString(raw), limit);', 'scrubAndClip(raw, limit);', 'scrubJsonText(JSON.stringify(raw));']);
  assertEmptyRoots(t, preScrubCut);
});
