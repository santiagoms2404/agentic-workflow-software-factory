import type { AwsfConfig } from "./schema.ts";
import { isAbsoluteMachinePath } from "./machine-path.ts";
import {
  REDACTED_VALUE,
  containsCredential,
} from "../policy/redaction.ts";

// Credentials use the shared policy scrubber; effective config adds
// machine-path redaction because settings responses must not expose either
// class of runtime detail.
function shouldRedact(value: string): boolean {
  return isAbsoluteMachinePath(value) || containsCredential(value);
}

function redactDeep(node: unknown): unknown {
  if (typeof node === "string") {
    return shouldRedact(node) ? REDACTED_VALUE : node;
  }
  if (Array.isArray(node)) {
    return node.map(redactDeep);
  }
  if (node !== null && typeof node === "object") {
    return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, redactDeep(value)]));
  }
  return node;
}

// The redacted view of the committed config, safe to serve over
// `/api/v1/settings` and render in the dashboard's `SettingsRoute` ·
// `EffectiveConfig` panel. Structurally identical to `AwsfConfig` — nothing
// is dropped, string leaves that look like a machine path or a credential
// are replaced with `"[REDACTED]"`.
export type EffectiveConfig = AwsfConfig;

export function buildEffectiveConfig(config: AwsfConfig): EffectiveConfig {
  return redactDeep(config) as EffectiveConfig;
}

/**
 * Serializes an effective config to the JSON string persisted in
 * `sessions.config_snapshot_json` (`CHECK (json_valid(config_snapshot_json))`
 * in the observability schema). Always redacts first, so a raw `AwsfConfig`
 * is never accidentally captured verbatim.
 */
export function toConfigSnapshotJson(config: AwsfConfig): string {
  return JSON.stringify(buildEffectiveConfig(config));
}

/** Defense-in-depth for command boundaries that receive an already-redacted snapshot. */
export function redactConfigSnapshotJson(snapshotJson: string): string {
  let value: unknown;
  try { value = JSON.parse(snapshotJson); }
  catch { throw new SyntaxError("config snapshot is not valid JSON"); }
  return JSON.stringify(redactDeep(value));
}
