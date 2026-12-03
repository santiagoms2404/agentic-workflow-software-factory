/** A display cut within a UTF-16 budget. Both ends fall between Unicode scalars. */
export function clipText(text: string, limit: number, from: "start" | "end" = "start"): string {
  if (!(limit > 0)) return "";
  const count = Math.min(Math.floor(limit), text.length);
  let start = from === "start" ? 0 : text.length - count;
  let end = start + count;
  if (start < end && start > 0 && splitPair(text, start)) start += 1;
  if (start < end && end < text.length && splitPair(text, end)) end -= 1;
  // With the Unicode flag this matches only unpaired surrogates, not astral scalars.
  return text.slice(start, end).replace(/[\uD800-\uDFFF]/gu, "\uFFFD");
}

function splitPair(text: string, offset: number): boolean {
  const high = text.charCodeAt(offset - 1);
  const low = text.charCodeAt(offset);
  return high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff;
}
