// Pure parsing boundary for quota-axi's default JSON report. Process state,
// filesystem state, and the current time are all supplied by the caller or not
// used at all.

export interface QuotaScopeReadout {
  readonly scope: string | null;
  readonly effectivePercentRemaining: number | null;
  readonly minutesToReset: number | null;
  /** Identity and exact reset instant of the semantic binding window. */
  readonly windowId: string | null;
  readonly resetsAt: string | null;
  /** The window limiting effective availability, independently of runway. */
  readonly percentWindow: { readonly windowId: string; readonly resetsAt: string } | null;
  readonly rejected: boolean;
}

export interface QuotaProviderReadout {
  readonly provider: string | null;
  readonly stateStatus: string | null;
  readonly quotaSemanticsStatus: string | null;
  readonly reason: string | null;
  readonly remedy: string | null;
  readonly scopes: readonly QuotaScopeReadout[];
}

export interface QuotaReadoutRecord {
  readonly providers: readonly QuotaProviderReadout[];
}

export interface ParsedQuotaReadout {
  readonly readout: QuotaReadoutRecord;
  /** Everything about the report the host could not read. Empty is the good case. */
  readonly faults: readonly string[];
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function optionalString(
  source: JsonObject,
  field: string,
  path: string,
  faults: string[],
): string | null {
  const value = source[field];
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return value;
  faults.push(`${path}.${field} was ${JSON.stringify(value)}, which is not a string — recorded as null`);
  return null;
}

function requiredString(
  source: JsonObject,
  field: string,
  path: string,
  faults: string[],
): string | null {
  const value = optionalString(source, field, path, faults);
  if (value === null && (source[field] === undefined || source[field] === null)) {
    faults.push(`${path}.${field} was missing — recorded as null`);
  }
  return value;
}

function unavailableProvider(provider: string | null = null): QuotaProviderReadout {
  return {
    provider,
    stateStatus: null,
    quotaSemanticsStatus: null,
    reason: null,
    remedy: null,
    scopes: [],
  };
}

function limitingWindowId(
  effective: JsonObject,
  runway: JsonObject,
  runwayStatus: string,
  path: string,
  faults: string[],
): string | null {
  if (runwayStatus === "projected_exhaustion") {
    return requiredString(runway, "limitingWindowId", `${path}.runway`, faults);
  }

  if (runwayStatus !== "through_reset") return null;

  const ids = effective["limitingWindowIds"];
  if (!Array.isArray(ids)) {
    faults.push(`${path}.limitingWindowIds was not an array — minutes to reset recorded as null`);
    return null;
  }
  const strings = ids.filter((id): id is string => typeof id === "string");
  if (strings.length !== ids.length) {
    faults.push(`${path}.limitingWindowIds contained a non-string id — minutes to reset recorded as null`);
  }
  // A valid composite scope need not have one binding window. Its effective
  // percentage remains known even when a single reset cannot be measured.
  if (strings.length !== 1 || strings.length !== ids.length) return null;
  return strings[0] ?? null;
}

function minutesForBindingWindow(
  rawWindows: readonly unknown[],
  bindingWindowId: string,
  nowMs: number | null,
  path: string,
  faults: string[],
): number | null {
  if (nowMs === null) return null;

  // The id is selected solely by effectiveAvailability. Raw windows are only
  // dereferenced to find the reset instant attached to that already-named id.
  const matches = rawWindows.filter(
    (candidate): candidate is JsonObject => isObject(candidate) && candidate["id"] === bindingWindowId,
  );
  if (matches.length !== 1) {
    faults.push(`${path} could not dereference binding window ${JSON.stringify(bindingWindowId)} exactly once — minutes to reset recorded as null`);
    return null;
  }

  const resetsAt = matches[0]?.["resetsAt"];
  if (resetsAt === undefined || resetsAt === null) return null;
  if (typeof resetsAt !== "string") {
    faults.push(`${path}.${bindingWindowId}.resetsAt was not a string — minutes to reset recorded as null`);
    return null;
  }
  const resetMs = Date.parse(resetsAt);
  if (!Number.isFinite(resetMs)) {
    faults.push(`${path}.${bindingWindowId}.resetsAt was not an instant — minutes to reset recorded as null`);
    return null;
  }
  return Math.max(0, Math.ceil((resetMs - nowMs) / 60_000));
}

function parseScopeFigure(
  raw: unknown,
  index: number,
  stateStatus: string | null,
  semanticsStatus: string | null,
  rawWindows: readonly unknown[],
  nowMs: number | null,
  providerPath: string,
  faults: string[],
): Omit<QuotaScopeReadout, "windowId" | "resetsAt" | "percentWindow" | "rejected"> & { readonly bindingWindowId: string | null } {
  const path = `${providerPath}.quotaSemantics.effectiveAvailability[${String(index)}]`;
  if (!isObject(raw)) {
    faults.push(`${path} was not an object — recorded as unavailable`);
    return { scope: null, effectivePercentRemaining: null, minutesToReset: null, bindingWindowId: null };
  }

  const scope = requiredString(raw, "scope", path, faults);
  const effectiveStatus = requiredString(raw, "status", path, faults);

  // Freshness and semantic resolution are structural payload facts. Raw
  // windows remain diagnostic data and cannot override either one.
  if (stateStatus !== "fresh" || semanticsStatus !== "known" || (effectiveStatus !== "known" && effectiveStatus !== "rejected")) {
    return { scope, effectivePercentRemaining: null, minutesToReset: null, bindingWindowId: null };
  }

  const percentage = effectiveStatus === "rejected" ? 0 : raw["effectivePercentRemaining"];
  if (typeof percentage !== "number" || !Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
    faults.push(`${path}.effectivePercentRemaining was ${JSON.stringify(percentage)}, which is not a percentage — recorded as unavailable`);
    return { scope, effectivePercentRemaining: null, minutesToReset: null, bindingWindowId: null };
  }

  const runway = raw["runway"];
  if (!isObject(runway)) {
    faults.push(`${path}.runway was not an object — minutes to reset recorded as null`);
    return { scope, effectivePercentRemaining: percentage, minutesToReset: null, bindingWindowId: null };
  }
  const runwayStatus = requiredString(runway, "status", `${path}.runway`, faults);
  if (runwayStatus === "unknown") {
    return { scope, effectivePercentRemaining: percentage, minutesToReset: null, bindingWindowId: null };
  }
  if (runwayStatus !== "through_reset" && runwayStatus !== "projected_exhaustion") {
    if (runwayStatus !== null) {
      faults.push(`${path}.runway.status was ${JSON.stringify(runwayStatus)}, which is not understood — minutes to reset recorded as null`);
    }
    return { scope, effectivePercentRemaining: percentage, minutesToReset: null, bindingWindowId: null };
  }

  const bindingWindowId = limitingWindowId(raw, runway, runwayStatus, path, faults);
  if (bindingWindowId === null) {
    return { scope, effectivePercentRemaining: percentage, minutesToReset: null, bindingWindowId: null };
  }
  return {
    scope,
    effectivePercentRemaining: percentage,
    minutesToReset: minutesForBindingWindow(rawWindows, bindingWindowId, nowMs, `${providerPath}.windows`, faults),
    bindingWindowId,
  };
}

function parseScope(
  raw: unknown, index: number, stateStatus: string | null, semanticsStatus: string | null,
  rawWindows: readonly unknown[], nowMs: number | null, providerPath: string, faults: string[],
): QuotaScopeReadout {
  const figure = parseScopeFigure(raw, index, stateStatus, semanticsStatus, rawWindows, nowMs, providerPath, faults);
  const { bindingWindowId, ...scopeFigure } = figure;
  // Only the semantic binding chooses a window; raw percentages never do.
  let windowId: string | null = null;
  let resetsAt: string | null = null;
  if (figure.minutesToReset !== null && bindingWindowId !== null) {
    windowId = bindingWindowId;
    const window = rawWindows.find((value): value is JsonObject => isObject(value) && value["id"] === windowId);
    resetsAt = typeof window?.["resetsAt"] === "string" ? window["resetsAt"] : null;
  }
  // For percent, use the semantic limiter, not a runway projection or raw percentages.
  const ids = isObject(raw) ? raw["limitingWindowIds"] : null;
  const percentId = Array.isArray(ids) && ids.length === 1 && typeof ids[0] === "string" ? ids[0] : null;
  const matches = percentId === null ? [] : rawWindows.filter((value): value is JsonObject => isObject(value) && value["id"] === percentId);
  const reset = matches.length === 1 ? matches[0]?.["resetsAt"] : null;
  const percentWindow = scopeFigure.effectivePercentRemaining !== null && percentId && typeof reset === "string" && Number.isFinite(Date.parse(reset))
    ? { windowId: percentId, resetsAt: reset } : null;
  return { ...scopeFigure, windowId, resetsAt, percentWindow,
    rejected: stateStatus === "fresh" && semanticsStatus === "known" && isObject(raw) && raw["status"] === "rejected" };
}

function parseProvider(
  raw: unknown,
  index: number,
  nowMs: number | null,
  faults: string[],
): QuotaProviderReadout {
  const path = `providers[${String(index)}]`;
  if (!isObject(raw)) {
    faults.push(`${path} was not an object — recorded as unavailable`);
    return unavailableProvider();
  }

  const provider = requiredString(raw, "provider", path, faults);
  const state = raw["state"];
  if (!isObject(state)) {
    faults.push(`${path}.state was not an object — recorded as unavailable`);
    return unavailableProvider(provider);
  }
  const stateStatus = requiredString(state, "status", `${path}.state`, faults);
  const reason = optionalString(state, "reason", `${path}.state`, faults);
  const remedy = optionalString(state, "remedy", `${path}.state`, faults);

  const semantics = raw["quotaSemantics"];
  if (!isObject(semantics)) {
    faults.push(`${path}.quotaSemantics was not an object — recorded as unavailable`);
    return { provider, stateStatus, quotaSemanticsStatus: null, reason, remedy, scopes: [] };
  }
  const quotaSemanticsStatus = requiredString(semantics, "status", `${path}.quotaSemantics`, faults);

  const windows = raw["windows"];
  const rawWindows: readonly unknown[] = Array.isArray(windows) ? windows : [];
  if (!Array.isArray(windows)) {
    faults.push(`${path}.windows was not an array — reset instants are unavailable`);
  }

  const availability = semantics["effectiveAvailability"];
  if (!Array.isArray(availability)) {
    faults.push(`${path}.quotaSemantics.effectiveAvailability was not an array — recorded as unavailable`);
    return { provider, stateStatus, quotaSemanticsStatus, reason, remedy, scopes: [] };
  }

  return {
    provider,
    stateStatus,
    quotaSemanticsStatus,
    reason,
    remedy,
    scopes: availability.map((scope, scopeIndex) =>
      parseScope(scope, scopeIndex, stateStatus, quotaSemanticsStatus, rawWindows, nowMs, path, faults),
    ),
  };
}

/**
 * Parses quota-axi default JSON bytes using the caller's pinned instant.
 *
 * Unknown values stay null. Every malformed field encountered is reported, and
 * malformed input always returns an unavailable record instead of throwing.
 */
export function parseQuotaReadout(input: string | Uint8Array, now: string): ParsedQuotaReadout {
  const faults: string[] = [];
  const parsedNow = Date.parse(now);
  const nowMs = Number.isFinite(parsedNow) ? parsedNow : null;
  if (nowMs === null) faults.push(`now was ${JSON.stringify(now)}, which is not an instant`);

  let raw: unknown;
  try {
    const rawText = typeof input === "string" ? input : new TextDecoder("utf-8", { fatal: true }).decode(input);
    raw = JSON.parse(rawText) as unknown;
  } catch {
    faults.push("quota report was not JSON — recorded as unavailable");
    return { readout: { providers: [] }, faults };
  }

  if (!isObject(raw)) {
    faults.push("quota report was not an object — recorded as unavailable");
    return { readout: { providers: [] }, faults };
  }
  const providers = raw["providers"];
  if (!Array.isArray(providers)) {
    faults.push("quota report providers was not an array — recorded as unavailable");
    return { readout: { providers: [] }, faults };
  }

  return {
    readout: {
      providers: providers.map((provider, index) => parseProvider(provider, index, nowMs, faults)),
    },
    faults,
  };
}
