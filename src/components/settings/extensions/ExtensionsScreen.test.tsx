import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { AccountUserIdContext } from "@/hooks/use-account-user";
import { renderWithIntl } from "@/test-utils/render-with-intl";
import ExtensionsScreen from "./ExtensionsScreen";

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

it("renders initial tab with live counts and syncs the URL when switching tabs", async () => {
  window.history.replaceState(null, "", "/settings/extensions?tab=skills");
  const replaceSpy = vi.spyOn(window.history, "replaceState");
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url === "/api/skills") {
      return Response.json([{ id: "s1", name: "Weekly", description: "Reports", revision: 1 }]);
    }
    if (url === "/api/mcp-servers") {
      return Response.json([
        { id: "m1", name: "GitHub", url: "https://example.test/mcp", configured: true, revision: 1, oauthStatus: "reauthorize", tools: [] },
        { id: "m2", name: "Docs", url: "https://docs.test/mcp", configured: false, revision: 1, tools: [] },
      ]);
    }
    throw new Error(`Unexpected ${url}`);
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  renderWithIntl(
    <QueryClientProvider client={client}>
      <AccountUserIdContext.Provider value="member">
        <ExtensionsScreen initialTab="skills" redirectUri="https://pika.test/callback" />
      </AccountUserIdContext.Provider>
    </QueryClientProvider>,
  );

  const skillsTab = screen.getByRole("tab", { name: /Skills/ });
  const mcpTab = screen.getByRole("tab", { name: /MCP servers/ });
  expect(skillsTab).toHaveAttribute("aria-selected", "true");
  expect(mcpTab).toHaveAttribute("aria-selected", "false");
  expect(await screen.findByRole("button", { name: /Weekly/ })).toBeInTheDocument();
  expect(skillsTab).toHaveTextContent("1");
  expect(mcpTab).toHaveTextContent("2");

  fireEvent.click(mcpTab);
  expect(mcpTab).toHaveAttribute("aria-selected", "true");
  expect(await screen.findByRole("button", { name: /GitHub/ })).toBeInTheDocument();
  expect(replaceSpy).toHaveBeenCalledWith(null, "", "/settings/extensions?tab=mcp");
});
