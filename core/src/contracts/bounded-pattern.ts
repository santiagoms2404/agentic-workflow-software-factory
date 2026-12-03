/** Secondary search on an input with an upstream character/byte budget.
 * Oversize input has no search result; never scan a clipped prefix as if it were whole.
 * The pattern itself must have a bounded number of passes over the accepted input.
 */
export function execBounded(pattern: RegExp, text: string, maxUnits: number): RegExpExecArray | null {
  return text.length <= maxUnits ? pattern.exec(text) : null;
}
