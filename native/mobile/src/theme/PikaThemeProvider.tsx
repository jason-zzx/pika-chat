import {
  useMaterialColors,
  type MaterialColors,
} from "@expo/ui/jetpack-compose";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useState,
  type ReactNode,
} from "react";
import { AppState, useColorScheme } from "react-native";

import {
  readAppearance,
  writeAppearance,
  type ThemeMode,
} from "../lib/storage";
import {
  buildDynamicCss,
  deriveColorTokens,
  toRgbHex,
} from "./dynamic-tokens";
import {
  PRESET_PALETTES,
  type GeneratedPresetName,
} from "./presets.generated";

type BaseColorTokenKey = keyof typeof PRESET_PALETTES.paper.light;
export type PikaColorTokens = Record<BaseColorTokenKey, string> & {
  /** Clean elevated canvas for BottomSheets and Dialogs (never sidebar-tinted). */
  sheetBg: string;
  /** Low-saturation primary wash (10% light / 13% dark) for selected RN rows. */
  activeWash: string;
  /** Opaque pre-mixed active wash over `sheetBg` for Compose `ListItem` containerColor. */
  activeWashOpaque: string;
  /** Unified 1dp card border color (70% light / 45% dark outlineVariant, matching Web embed). */
  cardBorder: string;
  /** Subtle 35% outlineVariant bottom border for default secondary TopBars. */
  topBarBorder: string;
  /** Android native `android_ripple` ink color. */
  rippleColor: string;
};

const BASE_COLOR_TOKEN_KEYS = Object.keys(
  PRESET_PALETTES.paper.light,
) as BaseColorTokenKey[];

export type PikaThemeValue = {
  mode: ThemeMode;
  preset: string;
  resolvedScheme: "light" | "dark";
  colors: PikaColorTokens;
  /** Pass to every Compose `Host`: a mounted one does not follow a new system palette by itself. */
  colorOverrides: Partial<MaterialColors>;
  /** CSS rule applied via WebView `adoptedStyleSheets`; empty string for named presets. */
  dynamicCss: string;
  setPreference: (next: { mode?: ThemeMode; preset?: string }) => Promise<void>;
  setSystemBarOverride: (
    override: { dark: boolean; backgroundColor: string } | null,
  ) => void;
  systemBarOverride: { dark: boolean; backgroundColor: string } | null;
};

const PikaThemeContext = createContext<PikaThemeValue | null>(null);

export function PikaThemeProvider({ children }: { children: ReactNode }) {
  const systemScheme = useColorScheme();
  const [mode, setMode] = useState<ThemeMode>("system");
  const [preset, setPreset] = useState<string>("default");
  const [systemBarOverride, setSystemBarOverride] = useState<{
    dark: boolean;
    backgroundColor: string;
  } | null>(null);

  useEffect(() => {
    let active = true;
    void readAppearance().then((stored) => {
      if (!active) return;
      setMode(stored.mode);
      setPreset(stored.preset);
    });
    return () => {
      active = false;
    };
  }, []);

  const resolvedScheme: "light" | "dark" =
    mode === "system" ? (systemScheme === "dark" ? "dark" : "light") : mode;

  // `useMaterialColors` reads the system palette only while rendering, and a new wallpaper causes no render.
  const [, rereadPalette] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") rereadPalette();
    });
    return () => sub.remove();
  }, []);
  const materialColors = useMaterialColors({ colorScheme: resolvedScheme });

  const setPreference = useCallback(
    async (next: { mode?: ThemeMode; preset?: string }) => {
      const nextMode = next.mode ?? mode;
      const nextPreset = next.preset ?? preset;
      setMode(nextMode);
      setPreset(nextPreset);
      await writeAppearance(nextMode, nextPreset);
    },
    [mode, preset],
  );

  const value = useMemo<PikaThemeValue>(() => {
    const presetColors =
      preset in PRESET_PALETTES
        ? PRESET_PALETTES[preset as GeneratedPresetName][resolvedScheme]
        : undefined;
    const baseColors =
      presetColors ??
      (Object.fromEntries(
        BASE_COLOR_TOKEN_KEYS.map((key) => [key, toRgbHex(materialColors[key])]),
      ) as Record<BaseColorTokenKey, string>);

    return {
      mode,
      preset,
      resolvedScheme,
      colors: {
        ...baseColors,
        ...deriveColorTokens(baseColors, resolvedScheme),
      },
      colorOverrides: presetColors ?? materialColors,
      dynamicCss: presetColors
        ? ""
        : buildDynamicCss(materialColors, resolvedScheme),
      setPreference,
      systemBarOverride,
      setSystemBarOverride,
    };
  }, [
    mode,
    preset,
    resolvedScheme,
    materialColors,
    setPreference,
    systemBarOverride,
  ]);

  return (
    <PikaThemeContext.Provider value={value}>
      {children}
    </PikaThemeContext.Provider>
  );
}

export function usePikaTheme(): PikaThemeValue {
  const ctx = useContext(PikaThemeContext);
  if (!ctx) {
    throw new Error("usePikaTheme must be used within PikaThemeProvider");
  }
  return ctx;
}
