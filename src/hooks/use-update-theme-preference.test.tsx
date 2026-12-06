import { act, renderHook, waitFor } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ThemePreference } from "@/lib/theme";

import enMessages from "../../messages/en.json";

import {
  useThemeStore,
  useUpdateThemePreference,
} from "./use-update-theme-preference";

const { refresh, update, toastAdd } = vi.hoisted(() => ({
  refresh: vi.fn(),
  update: vi.fn(),
  toastAdd: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("@/lib/api/account", () => ({ updateThemePreference: update }));
vi.mock("@/components/ui/toast", () => ({ toast: { add: toastAdd } }));

const wrapper = ({ children }: { children: ReactNode }) => (
  <NextIntlClientProvider locale="en" messages={enMessages}>
    {children}
  </NextIntlClientProvider>
);
const initial: ThemePreference = { mode: "light", preset: "default" };

describe("useUpdateThemePreference", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useThemeStore.setState({ preference: null, confirmed: null, writing: false });
  });

  it("shares state across instances and sends only the latest value", async () => {
    let release = () => {};
    update.mockImplementationOnce(
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    update.mockResolvedValue(undefined);
    const a = renderHook(() => useUpdateThemePreference(initial), { wrapper });
    const b = renderHook(() => useUpdateThemePreference(initial), { wrapper });

    act(() => a.result.current.updatePreference({ ...initial, mode: "dark" }));
    expect(b.result.current.preference.mode).toBe("dark");
    act(() =>
      b.result.current.updatePreference({
        ...b.result.current.preference,
        preset: "ocean",
      }),
    );
    await act(async () => release());

    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(update).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenLastCalledWith({
      themeMode: "dark",
      themePreset: "ocean",
    });
  });

  it("keeps a newer pending value when an older write fails", async () => {
    let fail = () => {};
    update.mockImplementationOnce(
      () =>
        new Promise<void>((_, reject) => {
          fail = () => reject(new Error("actions.updateTheme"));
        }),
    );
    update.mockResolvedValue(undefined);
    const hook = renderHook(() => useUpdateThemePreference(initial), {
      wrapper,
    });

    act(() =>
      hook.result.current.updatePreference({ ...initial, mode: "dark" }),
    );
    act(() =>
      hook.result.current.updatePreference({ ...initial, preset: "ocean" }),
    );
    await act(async () => fail());

    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(toastAdd).not.toHaveBeenCalled();
    expect(update).toHaveBeenLastCalledWith({
      themeMode: "light",
      themePreset: "ocean",
    });
    expect(hook.result.current.preference).toEqual({
      ...initial,
      preset: "ocean",
    });
  });

  it("ignores the server prop while a write is pending, then follows it", async () => {
    let release = () => {};
    update.mockImplementationOnce(
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    const hook = renderHook(
      ({ server }: { server: ThemePreference }) =>
        useUpdateThemePreference(server),
      { wrapper, initialProps: { server: initial } },
    );

    act(() =>
      hook.result.current.updatePreference({ ...initial, mode: "dark" }),
    );
    // A refresh started before the click still carries the old value.
    hook.rerender({ server: { ...initial } });
    expect(hook.result.current.preference.mode).toBe("dark");

    await act(async () => release());
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    hook.rerender({ server: { mode: "dark", preset: "ocean" } });
    expect(hook.result.current.preference).toEqual({
      mode: "dark",
      preset: "ocean",
    });
  });

  it("reverts to the confirmed value on failure", async () => {
    update.mockRejectedValue(new Error("actions.updateTheme"));
    const hook = renderHook(() => useUpdateThemePreference(initial), {
      wrapper,
    });

    act(() =>
      hook.result.current.updatePreference({ ...initial, mode: "dark" }),
    );

    await waitFor(() => expect(toastAdd).toHaveBeenCalled());
    await waitFor(() => expect(hook.result.current.preference).toEqual(initial));
    expect(refresh).not.toHaveBeenCalled();
  });
});
