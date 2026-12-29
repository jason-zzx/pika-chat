#!/usr/bin/env node
/**
 * Converts the 7 opaque oklch() preset themes in ../../src/app/theme-tokens.css
 * into #rrggbb Material 3 color tables at native/mobile/src/theme/presets.generated.ts.
 *
 * Pure Node (zero external dependencies) following CSS Color 4 OKLCH -> OKLab -> sRGB.
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const OKLCH_RE = /^oklch\(\s*([+-]?(?:\d+\.?\d*|\.\d+))\s+([+-]?(?:\d+\.?\d*|\.\d+))\s+([+-]?(?:\d+\.?\d*|\.\d+))\s*\)$/;

function clamp01(value) {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function linearToSrgb(channel) {
  const c = clamp01(channel);
  return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
}

function toHexByte(unit) {
  return Math.round(clamp01(unit) * 255)
    .toString(16)
    .padStart(2, "0");
}

function parseOklch(raw) {
  const match = raw.trim().match(OKLCH_RE);
  if (!match) {
    throw new Error(`Unsupported oklch literal: ${raw}`);
  }
  return {
    L: Number(match[1]),
    C: Number(match[2]),
    H: Number(match[3]),
  };
}

function oklchCoordsToHex(L, C, H) {
  const hRad = (H * Math.PI) / 180;
  const a = C * Math.cos(hRad);
  const b = C * Math.sin(hRad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const rLin = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const gLin = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const bLin = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  return `#${toHexByte(linearToSrgb(rLin))}${toHexByte(linearToSrgb(gLin))}${toHexByte(linearToSrgb(bLin))}`;
}

/**
 * Converts an opaque CSS `oklch(L C H)` color string to `#rrggbb`.
 * Throws if the input is not an opaque oklch() literal.
 */
export function oklchToHex(raw) {
  const { L, C, H } = parseOklch(raw);
  return oklchCoordsToHex(L, C, H);
}

function mapTokensToScheme(tokens, dark) {
  const rawToken = (name) => {
    const raw = tokens.get(name);
    if (!raw) {
      throw new Error(`Missing CSS token ${name}`);
    }
    return raw;
  };
  const hex = (name) => oklchToHex(rawToken(name));
  const primaryOklch = parseOklch(rawToken("--primary"));
  const cardOklch = parseOklch(rawToken("--card"));

  const primaryContainer = dark
    ? oklchCoordsToHex(
        0.34,
        Math.min(Math.max(primaryOklch.C * 0.9, 0.045), 0.095),
        primaryOklch.H,
      )
    : oklchCoordsToHex(0.91, Math.min(primaryOklch.C, 0.05), primaryOklch.H);

  const onPrimaryContainer = dark
    ? oklchCoordsToHex(0.94, Math.min(primaryOklch.C * 0.25, 0.025), primaryOklch.H)
    : oklchCoordsToHex(0.24, Math.min(primaryOklch.C * 0.45, 0.04), primaryOklch.H);

  const surfaceContainer = dark
    ? oklchCoordsToHex(cardOklch.L + 0.025, cardOklch.C, cardOklch.H)
    : hex("--sidebar");

  return {
    background: hex("--background"),
    onBackground: hex("--foreground"),
    surface: hex("--background"),
    onSurface: hex("--foreground"),
    onSurfaceVariant: hex("--muted-foreground"),
    surfaceContainerLowest: hex("--card"),
    surfaceContainerLow: hex("--card"),
    surfaceContainer,
    surfaceContainerHigh: hex("--secondary"),
    surfaceContainerHighest: hex("--sidebar-accent"),
    primary: hex("--primary"),
    onPrimary: hex("--primary-foreground"),
    primaryContainer,
    onPrimaryContainer,
    secondaryContainer: hex("--accent"),
    onSecondaryContainer: hex("--accent-foreground"),
    outline: hex("--input"),
    outlineVariant: hex("--border"),
    error: hex("--destructive"),
    errorContainer: dark
      ? oklchCoordsToHex(0.26, 0.075, 22)
      : oklchCoordsToHex(0.94, 0.035, 25),
    onErrorContainer: dark
      ? oklchCoordsToHex(0.89, 0.06, 22)
      : oklchCoordsToHex(0.36, 0.145, 25),
  };
}

export function parsePresetPalettes(css) {
  const palettes = {};
  for (const match of css.matchAll(
    /^\[data-theme=['"]([a-z0-9-]+)['"]\](\.dark)?\s*\{([^}]*)\}/gm,
  )) {
    const [, preset, darkSuffix, body] = match;
    const tokens = new Map(
      Array.from(body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g), (m) => [
        m[1],
        m[2].trim(),
      ]),
    );
    palettes[preset] ??= {};
    palettes[preset][darkSuffix ? "dark" : "light"] = mapTokensToScheme(
      tokens,
      Boolean(darkSuffix),
    );
  }
  return palettes;
}

function generate() {
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const appRoot = join(scriptDir, "..");
  const cssPath = join(appRoot, "../../src/app/theme-tokens.css");
  const outPath = join(appRoot, "src/theme/presets.generated.ts");

  const palettes = parsePresetPalettes(readFileSync(cssPath, "utf8"));
  if (Object.keys(palettes).length === 0) {
    throw new Error(`No [data-theme=...] blocks found in ${cssPath}`);
  }

  const content = `// AUTO-GENERATED by scripts/generate-presets.mjs from ../../src/app/theme-tokens.css.
// Do not edit or commit this file.

export const PRESET_PALETTES = ${JSON.stringify(palettes, null, 2)} as const;

export type GeneratedPresetName = keyof typeof PRESET_PALETTES;
`;

  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, content, "utf8");
}

if (fileURLToPath(import.meta.url) === resolve(process.argv[1] ?? "")) {
  generate();
}
