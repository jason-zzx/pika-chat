"use client";

import { useEffect } from "react";

import {
  themeDocumentCookie,
  type ResolvedTheme,
  type ThemePreference,
} from "@/lib/theme";

export function persistTheme(preference: ThemePreference) {
  const resolved: ResolvedTheme =
    preference.mode === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : preference.mode;
  document.documentElement.classList.toggle("dark", resolved === "dark");
  if (preference.preset === "default") {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = preference.preset;
  }
  // The installed PWA's status bar (and the native shells' window chrome)
  // reads theme-color; mode and preset only exist as CSS. Mirror --sidebar:
  // every app page's top edge carries it (the inset frame on desktop, the
  // InsetHeader band on mobile), so the status bar continues that edge.
  document
    .querySelector('meta[name="theme-color"]')!
    .setAttribute(
      "content",
      getComputedStyle(document.documentElement).getPropertyValue("--sidebar").trim(),
    );
  document.cookie = themeDocumentCookie({
    mode: preference.mode,
    resolved,
    preset: preference.preset,
  });
}

export function useThemeSync(preference: ThemePreference) {
  const { mode, preset } = preference;
  useEffect(() => {
    persistTheme({ mode, preset });
    if (mode !== "system") {
      return;
    }
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => persistTheme({ mode: "system", preset });
    const syncOnResume = () => {
      if (
        document.visibilityState === "visible" &&
        media.matches !== document.documentElement.classList.contains("dark")
      ) {
        sync();
      }
    };
    media.addEventListener("change", sync);
    document.addEventListener("visibilitychange", syncOnResume);
    window.addEventListener("pageshow", syncOnResume);
    return () => {
      media.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", syncOnResume);
      window.removeEventListener("pageshow", syncOnResume);
    };
  }, [mode, preset]);
}
