import { fireEvent, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import type { ExtensionPart } from "@/lib/schemas/extension-tools";
import { renderWithIntl, wrapWithIntl } from "@/test-utils/render-with-intl";
import en from "../../../messages/en.json";
import zh from "../../../messages/zh-CN.json";
import ExtensionToolCall from "./ExtensionToolCall";

const input = { serviceName: "Project", toolName: "Issue" };
const call = { type: "tool-mcpCall", toolCallId: "call", input } as const;

it.each(["en", "zh-CN"] as const)("opens and closes private plain-text previews by tap (%s)", (locale) => {
  const part: ExtensionPart = { ...call, state: "output-available", output: {
    status: "success", durationMs: 31,
    arguments: { text: "<a href='https://invalid'>payload</a>", truncated: true },
    result: { text: "Issue #31", truncated: false },
  } };
  renderWithIntl(<ExtensionToolCall part={part} streaming={false} />, { locale });
  const button = screen.getByRole("button", { name: /Project · Issue/ });
  expect(button).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByText("Issue #31")).toBeNull();
  // The full row is a native button: a tap's synthesized click needs no hover.
  fireEvent.pointerDown(button, { pointerType: "touch" });
  fireEvent.pointerUp(button, { pointerType: "touch" });
  fireEvent.click(button);
  expect(button).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText(/31 (ms|毫秒)/)).toBeVisible();
  expect(screen.getByText(/Arguments sent · Preview truncated|实际发送的参数 · 预览已截断/)).toBeVisible();
  expect(screen.getByText("Issue #31")).toBeVisible();
  expect(screen.getByText(/<a href=/)).toBeVisible();
  expect(screen.queryByRole("link")).toBeNull();
  fireEvent.click(button);
  expect(button).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByText("Issue #31")).toBeNull();
});

it.each(["en", "zh-CN"] as const)("shows MCP diagnostics only on expansion, prioritizing unconfirmed writes (%s)", (locale) => {
  const t = (locale === "en" ? en : zh).Chat.Extension;
  const show = (output: object) => <ExtensionToolCall streaming={false} part={{ ...call, state: "output-available",
    output: { status: "failed", durationMs: 42, ...output } }} />;
  const { rerender } = renderWithIntl(show({ reason: "request", httpStatus: 400, rpcCode: -32020 }), { locale });
  expect(screen.queryByText(/HTTP 400/)).toBeNull();
  fireEvent.click(screen.getByRole("button"));
  expect(screen.getByText(`${t.request} · HTTP 400 · RPC -32020`)).toBeVisible();
  for (const [httpStatus, hint] of [[401, t.authentication], [403, t.permission], [429, t.rateLimit], [503, t.serverError]] as const) {
    rerender(wrapWithIntl(show({ reason: "request", httpStatus }), { locale }));
    expect(screen.getByText(hint)).toBeVisible();
  }
  rerender(wrapWithIntl(show({ status: "unknown", reason: "request", httpStatus: 503 }), { locale }));
  expect(screen.getByText(t.verify)).toBeVisible();
  expect(screen.getByText("HTTP 503")).toBeVisible();
  expect(screen.queryByText(t.serverError)).toBeNull();
  for (const reason of ["connection", "request", "tool-error", "reauthorize"] as const) {
    rerender(wrapWithIntl(show({ reason }), { locale }));
    expect(screen.getByText(t[reason])).toBeVisible();
    const link = screen.queryByRole("link", { name: t.openSettings });
    if (reason === "reauthorize") {
      expect(link).toHaveAttribute("href", "/settings/extensions?tab=mcp");
    } else {
      expect(link).toBeNull();
    }
  }
  fireEvent.click(screen.getByRole("button"));
  expect(screen.getByRole("button")).toHaveTextContent(t.authorizationRequired);
  expect(screen.queryByText(t.reauthorize)).toBeNull();
  fireEvent.click(screen.getByRole("button"));
  rerender(wrapWithIntl(show({}), { locale }));
  expect(screen.getByText(/42 (ms|毫秒)/)).toBeVisible();
  expect(screen.queryByText(t["tool-error"])).toBeNull();
});

it("stops showing progress after interruption and distinguishes unconfirmed, failed and never dispatched calls", () => {
  const part: ExtensionPart = { ...call, state: "input-available" };
  const { rerender } = renderWithIntl(<ExtensionToolCall part={part} streaming />);
  expect(screen.getByRole("button", { name: /In progress/ })).toHaveAttribute("aria-expanded", "true");
  rerender(wrapWithIntl(<ExtensionToolCall part={part} streaming={false} />));
  expect(screen.getByRole("button", { name: /Interrupted/ })).toHaveAttribute("aria-expanded", "false");
  rerender(wrapWithIntl(<ExtensionToolCall streaming={false} part={{ ...call, state: "output-available", output: {
    status: "unknown", durationMs: 51,
  } }} />));
  fireEvent.click(screen.getByRole("button", { name: /Outcome unknown/ }));
  expect(screen.getByText(/Check the external service/)).toBeVisible();
  expect(screen.queryByText("Result")).toBeNull();
  rerender(wrapWithIntl(<ExtensionToolCall streaming={false} part={{ ...call, state: "output-error", errorText: "not-executed" }} />));
  expect(screen.getByRole("button", { name: /Not executed/ })).toBeVisible();
  rerender(wrapWithIntl(<ExtensionToolCall streaming={false} part={{ ...call, state: "output-error", errorText: "RAW-error" }} />));
  expect(screen.getByRole("button", { name: /Failed/ })).toBeVisible();
  expect(screen.queryByText("RAW-error")).toBeNull();
});

it("shows only the confirmed skill, relative path or hit count", () => {
  renderWithIntl(<>
    <ExtensionToolCall streaming={false} part={{ type: "tool-loadSkill", toolCallId: "skill", state: "output-available",
      input: {}, output: { name: "Weekly", status: "success", body: "PRIVATE-body" } }} />
    <ExtensionToolCall streaming={false} part={{ type: "tool-readSkillResource", toolCallId: "resource", state: "output-available",
      input: {}, output: { name: "Weekly", path: "assets/report.txt", status: "success", model: "PRIVATE-model" } }} />
    <ExtensionToolCall streaming={false} part={{ type: "tool-searchMcpTools", toolCallId: "search", state: "output-available",
      input: {}, output: { count: 2, status: "success", alias: "PRIVATE-alias" } }} />
  </>);
  for (const button of screen.getAllByRole("button")) fireEvent.click(button);
  expect(screen.getByRole("button", { name: /Load skill.*Weekly/ })).toBeVisible();
  expect(screen.getByText("assets/report.txt")).toBeVisible();
  expect(screen.getByText("2 matching tools")).toBeVisible();
  expect(screen.queryByText(/PRIVATE-/)).toBeNull();
});
