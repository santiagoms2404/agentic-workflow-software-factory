import assert from "node:assert/strict";
import { test } from "node:test";
import { execBounded } from "../../../src/contracts/bounded-pattern.ts";
import { ownValue } from "../../../src/contracts/own-value.ts";
import { scrubAndClip } from "../../../src/contracts/scrubbed-text.ts";
import { utf8Prefix } from "../../../src/contracts/utf8-prefix.ts";
import { gateEnv } from "../../../src/adapters/env.ts";
import { clipText } from "../../../../dashboard/shared/text-safety.ts";
import { layoutTimeline } from "../../../../dashboard/src/timeline.ts";

// Fixed inputs (budget F/S); nothing is loaded from a corpus or project state.
test("text cuts stay within their UTF-16 budget without splitting a scalar", () => {
  assert.equal(clipText("x😀y", 2), "x");
  assert.equal(clipText("x😀y", 3), "x😀");
  assert.equal(clipText("x😀y", 2, "end"), "y");
  assert.equal(clipText("x😀y", 3, "end"), "😀y");
  assert.equal(clipText("😀", 1), "");
  assert.equal(clipText("\uD800x\uDC00", 3), "�x�");
  assert.equal(clipText("abc", 0), "");
});

test("byte prefix fits the scalar, including an original replacement character", () => {
  const bytes = Buffer.from("aé界😀�");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const expected = ["", "a", "a", "aé", "aé", "aé", "aé界", "aé界", "aé界", "aé界", "aé界😀", "aé界😀", "aé界😀", "aé界😀�"];
  for (const [limit, value] of expected.entries()) {
    const cut = utf8Prefix(bytes, limit);
    assert.ok(cut.length <= limit);
    assert.equal(decoder.decode(cut), value);
  }
  assert.equal(utf8Prefix(bytes, 4).buffer, bytes.buffer);
  assert.equal(utf8Prefix(bytes, -1).length, 0);
});

test("own-key reads and map-backed writers preserve data and reject inherited values", () => {
  const input = Object.fromEntries([["__proto__", "first"], ["constructor", "second"]]);
  assert.equal(ownValue(input, "toString"), undefined);
  assert.equal(ownValue(input, "__proto__"), "first");
  assert.equal(ownValue(input, "constructor"), "second");
  const timeline = layoutTimeline([{ id: "__proto__", start: 0, end: 1 }], { start: 0, end: 2 });
  assert.ok(Object.hasOwn(timeline, "__proto__"));
  assert.equal(Object.getPrototypeOf(timeline), Object.prototype);
  const env = gateEnv({}, input);
  assert.equal(ownValue(env, "__proto__"), "first");
  assert.equal(ownValue(env, "constructor"), "second");
  assert.equal(ownValue(env, "toString"), undefined);
});

test("bounded search refuses oversize text rather than matching a clipped prefix", () => {
  const pattern = /x/g;
  assert.equal(execBounded(pattern, "xxx", 2), null);
  assert.equal(pattern.lastIndex, 0);
  assert.equal(execBounded(pattern, "xx", 2)?.[0], "x");
  assert.equal(execBounded(/z/u, "xx", 2), null);
});

test("scrub sees a complete credential even when either display cut would miss it", () => {
  const value = ["Bearer", "q".repeat(20)].join(" ");
  assert.equal(scrubAndClip(`p:${value}`, 10), "p:[REDACTE");
  assert.equal(scrubAndClip(`${value}:s`, 10, "…", "end"), "…EDACTED]:s");
  assert.equal(scrubAndClip("hello 😀", 7, "…"), "hello …");
  assert.equal(scrubAndClip("hello", 5, "…"), "hello");
});
