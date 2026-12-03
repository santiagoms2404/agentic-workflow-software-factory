import { scrubCredentialString } from "../../../dashboard/shared/credential-patterns.ts";
import { clipText } from "../../../dashboard/shared/text-safety.ts";

/** Scrub the entire field before clipping. The optional omission marker is outside the budget. */
export function scrubAndClip(
  text: string, limit: number, marker = "", from: "start" | "end" = "start",
): string {
  const safe = scrubCredentialString(text);
  const clipped = clipText(safe, limit, from);
  if (safe.length === clipped.length) return clipped;
  return from === "start" ? clipped + marker : marker + clipped;
}
