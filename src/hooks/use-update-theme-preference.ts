"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { create } from "zustand";

import { persistTheme } from "@/components/layout/use-theme-sync";
import { toast } from "@/components/ui/toast";
import { updateThemePreference } from "@/lib/api/account";
import { apiErrorMessageFromUnknown } from "@/lib/api/error-message";
import type { ThemePreference } from "@/lib/theme";

type ThemeStore = {
  preference: ThemePreference | null;
  confirmed: ThemePreference | null;
  writing: boolean;
};

export const useThemeStore = create<ThemeStore>(() => ({
  preference: null,
  confirmed: null,
  writing: false,
}));

const same = (a: ThemePreference, b: ThemePreference) =>
  a.mode === b.mode && a.preset === b.preset;

/**
 * Shared theme preference mutation. Every control (sidebar, settings mode,
 * preset) reads one module-level optimistic preference, so a click always
 * builds on the latest value. Writes are serialized and only the newest value
 * is sent; a failure reverts to the last server-confirmed value only when
 * nothing newer is pending. router.refresh() runs once the queue drains and
 * the server prop is ignored while a write is in flight.
 */
export function useUpdateThemePreference(initialPreference: ThemePreference) {
  const router = useRouter();
  const tErrors = useTranslations("Errors");
  const preference =
    useThemeStore((state) => state.preference) ?? initialPreference;
  const syncedProp = useRef<ThemePreference | null>(null);

  useEffect(() => {
    const store = useThemeStore.getState();
    const propChanged =
      syncedProp.current !== null &&
      !same(syncedProp.current, initialPreference);
    syncedProp.current = initialPreference;
    if (store.writing || (store.preference !== null && !propChanged)) {
      return;
    }
    useThemeStore.setState({
      preference: initialPreference,
      confirmed: initialPreference,
    });
  }, [initialPreference]);

  async function drain() {
    useThemeStore.setState({ writing: true });
    let wrote = false;
    for (;;) {
      const { preference: target, confirmed } = useThemeStore.getState();
      if (!target || !confirmed || same(target, confirmed)) {
        break;
      }
      try {
        await updateThemePreference({
          themeMode: target.mode,
          themePreset: target.preset,
        });
        useThemeStore.setState({ confirmed: target });
        wrote = true;
      } catch (error) {
        if (!same(useThemeStore.getState().preference ?? target, target)) {
          continue;
        }
        useThemeStore.setState({ preference: confirmed });
        persistTheme(confirmed);
        toast.add({
          type: "error",
          title: apiErrorMessageFromUnknown(
            error,
            tErrors,
            "actions.updateTheme",
          ),
        });
      }
    }
    useThemeStore.setState({ writing: false });
    if (wrote) {
      router.refresh();
    }
  }

  function updatePreference(next: ThemePreference) {
    const store = useThemeStore.getState();
    if (same(next, store.preference ?? initialPreference)) {
      return;
    }
    useThemeStore.setState({ preference: next });
    persistTheme(next);
    if (!store.writing) {
      void drain();
    }
  }

  return { preference, updatePreference };
}
