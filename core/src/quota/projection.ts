import type { PercentProjection, PercentReading, PercentSample, PercentWindowReading } from "../contracts/phase-recovery.ts";
import type { QuotaProbeResult } from "./probe.ts";

/** A percent decision needs one fresh, semantically identified account window. */
export function percentWindowReading(
  probe: QuotaProbeResult, providers: readonly string[], observedAt: string,
): PercentWindowReading | null {
  if (probe.availability !== "known" || providers.length !== 1) return null;
  const matches = probe.readout.providers.filter(value => value.provider === providers[0]);
  const provider = matches[0];
  if (matches.length !== 1 || !provider?.provider || provider.reason?.trim() || provider.scopes.length !== 1) return null;
  const scope = provider.scopes[0]!;
  if (!scope.scope || scope.effectivePercentRemaining === null || scope.percentWindow === null ||
      Date.parse(scope.percentWindow.resetsAt) <= Date.parse(observedAt)) return null;
  return { provider: provider.provider, scope: scope.scope, remaining: scope.effectivePercentRemaining,
    ...scope.percentWindow, observedAt };
}

export function percentReading({ remaining, windowId, resetsAt, observedAt }: PercentWindowReading): PercentReading {
  return { remaining, windowId, resetsAt, observedAt };
}

/** A reset, limiter change, or increase cannot measure consumption for this phase. */
export function measurePhasePercent(
  phaseKey: string, before: PercentWindowReading, after: PercentWindowReading,
): PercentSample | null {
  if (before.provider !== after.provider || before.scope !== after.scope || before.windowId !== after.windowId ||
      Date.parse(before.resetsAt) !== Date.parse(after.resetsAt) || after.remaining > before.remaining) return null;
  return { phaseKey, before: percentReading(before), after: percentReading(after), consumed: before.remaining - after.remaining };
}

export function projectPhasePercent(floor: number, inputs: readonly PercentSample[]): PercentProjection {
  const sorted = inputs.map(sample => sample.consumed).sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const median = sorted.length === 0 ? null : sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
  return { floor, median, required: Math.max(floor, median ?? 0), inputs: [...inputs] };
}
