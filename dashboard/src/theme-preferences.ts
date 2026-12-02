export type ThemeMode = "dark" | "light" | "system";

/** An unreadable store supplies no preferences; valid fields are independent. */
export function decodeLabPalette<Palette extends string>(raw: string | null, paletteIds: ReadonlySet<Palette>): { palette?: Palette; mode?: ThemeMode } {
  if (raw === null) return {};
  try {
    const stored: unknown = JSON.parse(raw);
    if (stored === null || typeof stored !== "object" || Array.isArray(stored) ||
        Object.hasOwn(stored, "__proto__") || Object.hasOwn(stored, "constructor")) return {};
    const { palette, mode } = stored as { palette?: unknown; mode?: unknown };
    return {
      ...(paletteIds.has(palette as Palette) ? { palette: palette as Palette } : {}),
      ...(mode === "dark" || mode === "light" || mode === "system" ? { mode } : {}),
    };
  } catch { return {}; }
}
