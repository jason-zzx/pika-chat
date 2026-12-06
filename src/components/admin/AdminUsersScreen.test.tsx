import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl } from "@/test-utils/render-with-intl";

import AdminUsersScreen from "./AdminUsersScreen";

const { listUsers } = vi.hoisted(() => ({ listUsers: vi.fn() }));

vi.mock("@/lib/auth-client", () => ({
  authClient: { admin: { listUsers } },
}));

const actor = { userId: "root", role: "super_admin" } as const;

function page(count: number, total: number, offset = 0) {
  return {
    data: {
      users: Array.from({ length: count }, (_, index) => ({
        id: `u${offset + index}`,
        email: `u${offset + index}@example.com`,
        name: `User ${offset + index}`,
        role: "user",
        createdAt: new Date("2026-12-01T00:00:00.000Z"),
      })),
      total,
    },
    error: null,
  };
}

function renderScreen(demo: boolean) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  renderWithIntl(
    <QueryClientProvider client={client}>
      <AdminUsersScreen actor={actor} demo={demo} />
    </QueryClientProvider>,
  );
  return client;
}

const firstPageQuery = {
  limit: 50,
  offset: 0,
  sortBy: "createdAt",
  sortDirection: "desc",
};

describe("AdminUsersScreen", () => {
  beforeEach(() => {
    listUsers.mockReset();
  });

  it("lists newest first without a guest filter outside demo mode", async () => {
    listUsers.mockResolvedValue(page(2, 2));
    renderScreen(false);

    expect(await screen.findByText("User 0")).toBeInTheDocument();
    expect(listUsers).toHaveBeenCalledWith({ query: firstPageQuery });
    expect(screen.queryByRole("checkbox", { name: "Show guests" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
  });

  it("hides demo guests until they are asked for, starting again from the first page", async () => {
    listUsers.mockImplementation(({ query }: { query: { offset: number } }) =>
      Promise.resolve(page(query.offset === 0 ? 50 : 10, 60, query.offset)),
    );
    renderScreen(true);

    expect(await screen.findByText("1–50 of 60")).toBeInTheDocument();
    expect(listUsers).toHaveBeenLastCalledWith({
      query: {
        ...firstPageQuery,
        filterField: "isAnonymous",
        filterOperator: "ne",
        filterValue: true,
      },
    });
    expect(screen.getByRole("button", { name: "Previous" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("51–60 of 60")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();

    fireEvent.click(screen.getByRole("checkbox", { name: "Show guests" }));
    expect(await screen.findByText("1–50 of 60")).toBeInTheDocument();
    expect(listUsers).toHaveBeenLastCalledWith({ query: firstPageQuery });
  });

  it("steps back when a delete empties the last page", async () => {
    let total = 51;
    listUsers.mockImplementation(({ query }: { query: { offset: number } }) =>
      Promise.resolve(
        page(Math.max(0, Math.min(50, total - query.offset)), total, query.offset),
      ),
    );
    const client = renderScreen(false);

    expect(await screen.findByText("1–50 of 51")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("User 50")).toBeInTheDocument();

    total = 50;
    await client.invalidateQueries({ queryKey: ["admin-users"] });

    expect(await screen.findByText("User 0")).toBeInTheDocument();
    await waitFor(() =>
      expect(listUsers).toHaveBeenLastCalledWith({ query: firstPageQuery }),
    );
  });
});
