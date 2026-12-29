import type { MaterialColors, RgbaHex } from "@expo/ui/jetpack-compose";

/**
 * Strips the CSS `#RRGGBBAA` alpha tail for opaque M3 colors so Android's
 * `Color.parseColor` (which reads 8-digit hex as `#AARRGGBB`) and CSS both
 * receive clean `#rrggbb`.
 */
export function toRgbHex(color: RgbaHex | string): string {
  return color.replace(/^(#[0-9a-f]{6})[0-9a-f]{2}$/i, "$1").toLowerCase();
}

function parseRgb(hex: string): [number, number, number] {
  const clean = toRgbHex(hex);
  return [
    Number.parseInt(clean.slice(1, 3), 16),
    Number.parseInt(clean.slice(3, 5), 16),
    Number.parseInt(clean.slice(5, 7), 16),
  ];
}

function toHexByte(channel: number): string {
  return Math.max(0, Math.min(255, Math.round(channel)))
    .toString(16)
    .padStart(2, "0");
}

/** Converts a 6/8-digit hex color into an `rgba(r, g, b, alpha)` string. */
export function hexWithAlpha(hex: string, alpha: number): string {
  const [r, g, b] = parseRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Alpha-blends `fgHex` over `bgHex` into an opaque 6-digit `#rrggbb` hex. */
export function mixHex(fgHex: string, bgHex: string, alpha: number): string {
  const [fr, fg, fb] = parseRgb(fgHex);
  const [br, bg, bb] = parseRgb(bgHex);
  const inv = 1 - alpha;
  return `#${toHexByte(fr * alpha + br * inv)}${toHexByte(fg * alpha + bg * inv)}${toHexByte(fb * alpha + bb * inv)}`;
}

type PaletteInput = Record<
  | "surfaceContainerLowest"
  | "surfaceContainerLow"
  | "primary"
  | "onSurface"
  | "outlineVariant",
  string
>;

/** Colors the native screens derive from a preset or Material You palette. */
export function deriveColorTokens(
  base: PaletteInput,
  scheme: "light" | "dark",
) {
  const isLight = scheme === "light";
  const cardSurface = isLight
    ? base.surfaceContainerLowest
    : base.surfaceContainerLow;
  const washAlpha = isLight ? 0.1 : 0.13;
  return {
    // Same card color as `--card` in `buildDynamicCss`; the presets already have it.
    surfaceContainerLow: cardSurface,
    sheetBg: cardSurface,
    activeWash: hexWithAlpha(base.primary, washAlpha),
    activeWashOpaque: mixHex(base.primary, cardSurface, washAlpha),
    cardBorder: hexWithAlpha(base.outlineVariant, isLight ? 0.7 : 0.45),
    topBarBorder: hexWithAlpha(base.outlineVariant, 0.35),
    rippleColor: hexWithAlpha(base.onSurface, isLight ? 0.1 : 0.14),
  };
}

type DynamicColorInput = Pick<
  MaterialColors,
  | "surface"
  | "onSurface"
  | "onSurfaceVariant"
  | "surfaceContainerLowest"
  | "surfaceContainerLow"
  | "surfaceContainer"
  | "surfaceContainerHigh"
  | "secondaryContainer"
  | "onSecondaryContainer"
  | "outlineVariant"
  | "primary"
  | "onPrimary"
  | "error"
>;

/**
 * Maps Android Material You M3 ColorScheme roles to a `:root,.dark{...}` CSS
 * rule string for `document.adoptedStyleSheets` (`sheet.replaceSync(...)`).
 */
export function buildDynamicCss(
  colors: DynamicColorInput,
  scheme: "light" | "dark",
): string {
  const surface = toRgbHex(colors.surface);
  const onSurface = toRgbHex(colors.onSurface);
  const onSurfaceVariant = toRgbHex(colors.onSurfaceVariant);
  const cardSurface = toRgbHex(
    scheme === "light"
      ? colors.surfaceContainerLowest
      : colors.surfaceContainerLow,
  );
  const containerHigh = toRgbHex(colors.surfaceContainerHigh);
  const outlineVariant = toRgbHex(colors.outlineVariant);
  const primary = toRgbHex(colors.primary);
  const onPrimary = toRgbHex(colors.onPrimary);

  const tokens: Record<string, string> = {
    "--background": surface,
    "--foreground": onSurface,
    "--card": cardSurface,
    "--card-foreground": onSurface,
    "--popover": cardSurface,
    "--popover-foreground": onSurface,
    "--sidebar": toRgbHex(colors.surfaceContainer),
    "--sidebar-foreground": onSurface,
    "--sidebar-primary": primary,
    "--sidebar-primary-foreground": onPrimary,
    "--sidebar-accent": toRgbHex(colors.secondaryContainer),
    "--sidebar-accent-foreground": toRgbHex(colors.onSecondaryContainer),
    "--sidebar-border": `color-mix(in srgb, ${outlineVariant} 55%, transparent)`,
    "--sidebar-ring": primary,
    "--bubble": containerHigh,
    "--secondary": containerHigh,
    "--secondary-foreground": onSurfaceVariant,
    "--muted": containerHigh,
    "--muted-foreground": onSurfaceVariant,
    "--accent": containerHigh,
    "--accent-foreground": onSurface,
    "--primary": primary,
    "--primary-foreground": onPrimary,
    "--border": outlineVariant,
    "--input": outlineVariant,
    "--ring": primary,
    "--destructive": toRgbHex(colors.error),
  };

  return `:root,.dark{${Object.entries(tokens)
    .map(([name, value]) => `${name}:${value};`)
    .join("")}}`;
}
