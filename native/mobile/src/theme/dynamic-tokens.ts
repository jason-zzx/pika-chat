import type { MaterialColors, RgbaHex } from "@expo/ui/jetpack-compose";

/**
 * Strips the CSS `#RRGGBBAA` alpha tail for opaque M3 colors so Android's
 * `Color.parseColor` (which reads 8-digit hex as `#AARRGGBB`) and CSS both
 * receive clean `#rrggbb`.
 */
export function toRgbHex(color: RgbaHex | string): string {
  return color.replace(/^(#[0-9a-f]{6})[0-9a-f]{2}$/i, "$1").toLowerCase();
}

type DynamicColorInput = Pick<
  MaterialColors,
  | "surface"
  | "onSurface"
  | "onSurfaceVariant"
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
export function buildDynamicCss(colors: DynamicColorInput): string {
  const surface = toRgbHex(colors.surface);
  const onSurface = toRgbHex(colors.onSurface);
  const onSurfaceVariant = toRgbHex(colors.onSurfaceVariant);
  const containerLow = toRgbHex(colors.surfaceContainerLow);
  const containerHigh = toRgbHex(colors.surfaceContainerHigh);
  const outlineVariant = toRgbHex(colors.outlineVariant);
  const primary = toRgbHex(colors.primary);
  const onPrimary = toRgbHex(colors.onPrimary);

  const tokens: Record<string, string> = {
    "--background": surface,
    "--foreground": onSurface,
    "--card": containerLow,
    "--card-foreground": onSurface,
    "--popover": containerLow,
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
