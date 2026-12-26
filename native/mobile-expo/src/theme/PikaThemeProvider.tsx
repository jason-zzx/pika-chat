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
  useState,
  type ReactNode,
} from "react";
import { useColorScheme } from "react-native";

import {
  readAppearance,
  writeAppearance,
  type ThemeMode,
} from "../lib/storage";
import { buildDynamicCss, toRgbHex } from "./dynamic-tokens";
import {
  PRESET_PALETTES,
  type GeneratedPresetName,
} from "./presets.generated";

export type PikaThemeValue = {
  mode: ThemeMode;
  effectivePreset: "default" | GeneratedPresetName;
  resolvedScheme: "light" | "dark";
  colorOverrides: Partial<MaterialColors> | undefined;
  /** CSS rule applied via WebView `adoptedStyleSheets`; empty string for named presets. */
  dynamicCss: string;
  /** 6-digit `#rrggbb` color for the status-bar top safe area on chat/auth WebViews. */
  topInsetColor: string;
  surfaceColor: string;
  onSurfaceColor: string;
  primaryColor: string;
  setPreference: (next: { mode?: ThemeMode; preset?: string }) => Promise<void>;
};

const PikaThemeContext = createContext<PikaThemeValue | null>(null);

export function PikaThemeProvider({ children }: { children: ReactNode }) {
  const systemScheme = useColorScheme();
  const [mode, setMode] = useState<ThemeMode>("system");
  const [preset, setPreset] = useState<string>("default");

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
    if (preset in PRESET_PALETTES) {
      const name = preset as GeneratedPresetName;
      const scheme = PRESET_PALETTES[name][resolvedScheme];
      return {
        mode,
        effectivePreset: name,
        resolvedScheme,
        colorOverrides: scheme,
        dynamicCss: "",
        topInsetColor: scheme.surfaceContainer,
        surfaceColor: scheme.surface,
        onSurfaceColor: scheme.onSurface,
        primaryColor: scheme.primary,
        setPreference,
      };
    }

    return {
      mode,
      effectivePreset: "default",
      resolvedScheme,
      colorOverrides: undefined,
      dynamicCss: buildDynamicCss(materialColors),
      topInsetColor: toRgbHex(materialColors.surfaceContainer),
      surfaceColor: toRgbHex(materialColors.surface),
      onSurfaceColor: toRgbHex(materialColors.onSurface),
      primaryColor: toRgbHex(materialColors.primary),
      setPreference,
    };
  }, [mode, preset, resolvedScheme, materialColors, setPreference]);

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
