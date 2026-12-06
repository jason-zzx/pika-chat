import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test-utils/render-with-intl";

import {
  deleteSearchProvider,
  listSearchProviders,
  reorderSearchProviders,
  upsertSearchProvider,
} from "@/lib/api/search-provider";
import type { SearchProviderSetting } from "@/lib/schemas/search-provider";

import SearchProvidersScreen from "./SearchProvidersScreen";

vi.mock("@/lib/api/search-provider", () => ({
  listSearchProviders: vi.fn(),
  upsertSearchProvider: vi.fn(),
  deleteSearchProvider: vi.fn(),
  reorderSearchProviders: vi.fn(),
}));

function setting(
  provider: SearchProviderSetting["provider"],
  position: number,
): SearchProviderSetting {
  return {
    provider,
    baseUrl: null,
    apiKeyLastFour: "1234",
    position,
    updatedAt: new Date().toISOString(),
  };
}

function renderScreen(locale?: "en" | "zh-CN") {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  renderWithIntl(
    <QueryClientProvider client={client}>
      <SearchProvidersScreen />
    </QueryClientProvider>,
    locale === undefined ? {} : { locale },
  );
}

async function cardOf(name: string): Promise<HTMLElement> {
  const label = await screen.findByText(name);
  // Cards are <li> items; the visual surface is the SettingsCard inside.
  const card = label.closest("li");
  expect(card).not.toBeNull();
  if (card === null) {
    throw new Error(`no card for ${name}`);
  }
  return card;
}

function openDialog() {
  const dialog = screen.getByRole("dialog");
  expect(dialog).toBeInTheDocument();
  return dialog;
}

beforeEach(() => {
  vi.mocked(listSearchProviders).mockReset();
  vi.mocked(upsertSearchProvider).mockReset().mockResolvedValue(setting("tavily", 0));
  vi.mocked(deleteSearchProvider).mockReset().mockResolvedValue(undefined);
  vi.mocked(reorderSearchProviders)
    .mockReset()
    .mockResolvedValue({ providers: [] });
});

describe("SearchProvidersScreen", () => {
  it("shows every provider: configured ones in fallback order, the rest as add entries", async () => {
    vi.mocked(listSearchProviders).mockResolvedValue({
      providers: [setting("exa", 0), setting("tavily", 1)],
    });
    renderScreen();

    expect(await screen.findByText("Exa")).toBeInTheDocument();
    expect(screen.getByText("Tavily")).toBeInTheDocument();
    expect(screen.getByText("Firecrawl")).toBeInTheDocument();
    expect(screen.getByText("Brave Search")).toBeInTheDocument();

    // Configured providers mask the stored key in the edit dialog input.
    fireEvent.click(
      within(await cardOf("Exa")).getByRole("button", { name: "Edit" }),
    );
    expect(within(openDialog()).getByLabelText("API key")).toHaveAttribute(
      "placeholder",
      "····1234",
    );
  });

  it("keeps Add disabled until a key is entered, then submits key and base URL", async () => {
    vi.mocked(listSearchProviders).mockResolvedValue({ providers: [] });
    renderScreen();

    expect(
      await screen.findByText("No search providers yet"),
    ).toBeInTheDocument();

    const card = await cardOf("Tavily");
    fireEvent.click(within(card).getByRole("button", { name: "Add" }));

    const dialog = openDialog();
    const addButton = within(dialog).getByRole("button", { name: "Add" });
    expect(addButton).toBeDisabled();

    fireEvent.change(within(dialog).getByLabelText("API key"), {
      target: { value: "  tvly-secret  " },
    });
    expect(addButton).toBeEnabled();
    fireEvent.click(addButton);

    await waitFor(() => {
      expect(upsertSearchProvider).toHaveBeenCalledWith("tavily", {
        apiKey: "tvly-secret",
        baseUrl: null,
      });
    });
  });

  it("omits the API key on save when the masked field is left empty", async () => {
    vi.mocked(listSearchProviders).mockResolvedValue({
      providers: [setting("tavily", 0)],
    });
    renderScreen();

    const card = await cardOf("Tavily");
    fireEvent.click(within(card).getByRole("button", { name: "Edit" }));

    const dialog = openDialog();
    fireEvent.change(within(dialog).getByLabelText("Base URL (optional)"), {
      target: { value: "https://proxy.example.com" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(upsertSearchProvider).toHaveBeenCalledWith("tavily", {
        baseUrl: "https://proxy.example.com",
      });
    });
  });

  it("starts every reopen fresh, so a cancelled key edit is never saved", async () => {
    vi.mocked(listSearchProviders).mockResolvedValue({
      providers: [{ ...setting("tavily", 0), baseUrl: "https://stored.example.com" }],
    });
    renderScreen();

    const card = await cardOf("Tavily");
    fireEvent.click(within(card).getByRole("button", { name: "Edit" }));
    const first = openDialog();
    fireEvent.change(within(first).getByLabelText("API key"), {
      target: { value: "typo-key" },
    });
    fireEvent.change(within(first).getByLabelText("Base URL (optional)"), {
      target: { value: "https://typo.example.com" },
    });
    fireEvent.click(within(first).getByRole("button", { name: "Close" }));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });

    fireEvent.click(within(card).getByRole("button", { name: "Edit" }));
    const second = openDialog();
    expect(within(second).getByLabelText("API key")).toHaveValue("");
    expect(within(second).getByLabelText("Base URL (optional)")).toHaveValue(
      "https://stored.example.com",
    );
    fireEvent.click(within(second).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(upsertSearchProvider).toHaveBeenCalledWith("tavily", {
        baseUrl: "https://stored.example.com",
      });
    });
  });

  it("reorders with up/down buttons and persists the new order", async () => {
    vi.mocked(listSearchProviders).mockResolvedValue({
      providers: [setting("tavily", 0), setting("exa", 1)],
    });
    renderScreen();

    const moveDown = await screen.findByRole("button", {
      name: "Move Tavily down",
    });
    expect(
      screen.getByRole("button", { name: "Move Tavily up" }),
    ).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Move Exa down" }),
    ).toBeDisabled();

    fireEvent.click(moveDown);
    await waitFor(() => {
      expect(reorderSearchProviders).toHaveBeenCalledWith({
        providers: ["exa", "tavily"],
      });
    });
  });

  it("re-enables the move buttons on the order the server returned", async () => {
    vi.mocked(listSearchProviders).mockResolvedValue({
      providers: [setting("tavily", 0), setting("exa", 1)],
    });
    vi.mocked(reorderSearchProviders).mockResolvedValue({
      providers: [setting("exa", 0), setting("tavily", 1)],
    });
    renderScreen();

    fireEvent.click(
      await screen.findByRole("button", { name: "Move Tavily down" }),
    );

    // A second click must compute from the new order, without waiting for a
    // list refetch.
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Move Tavily up" }),
      ).toBeEnabled();
    });
    expect(screen.getByRole("button", { name: "Move Tavily down" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Move Tavily up" }));
    await waitFor(() => {
      expect(reorderSearchProviders).toHaveBeenLastCalledWith({
        providers: ["tavily", "exa"],
      });
    });
    expect(listSearchProviders).toHaveBeenCalledTimes(1);
  });

  it("confirms before deleting a configured provider", async () => {
    vi.mocked(listSearchProviders).mockResolvedValue({
      providers: [setting("tavily", 0)],
    });
    renderScreen();

    fireEvent.click(
      await screen.findByRole("button", { name: "Delete" }),
    );
    const dialog = await screen.findByRole("alertdialog");
    expect(deleteSearchProvider).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(deleteSearchProvider).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Delete",
      }),
    );
    await waitFor(() => {
      expect(deleteSearchProvider).toHaveBeenCalledWith("tavily");
    });
  });

  it("surfaces a load failure by resolving its message key", async () => {
    vi.mocked(listSearchProviders).mockRejectedValue({
      error: { code: "INTERNAL", messageKey: "unexpected" },
    });
    renderScreen();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "An unexpected error occurred",
    );
  });

  it("resolves the server message in the active locale", async () => {
    vi.mocked(listSearchProviders).mockRejectedValue({
      error: { code: "NOT_FOUND", messageKey: "searchProvider.notConfigured" },
    });
    renderScreen("zh-CN");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "未配置搜索服务商",
    );
  });

  it("falls back to the localized generic message for an unknown key", async () => {
    vi.mocked(listSearchProviders).mockRejectedValue({
      error: { code: "INTERNAL", messageKey: "not.a.real.key" },
    });
    renderScreen();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Something went wrong. Please try again.",
    );
  });

  it("falls back to the action message when the envelope is absent", async () => {
    vi.mocked(listSearchProviders).mockRejectedValue(new Error("network down"));
    renderScreen();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to load search providers",
    );
  });
});
