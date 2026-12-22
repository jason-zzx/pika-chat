import { fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import type { ExtensionPart } from "@/lib/schemas/extension-tools";
import { renderWithIntl, wrapWithIntl } from "@/test-utils/render-with-intl";
import en from "../../../messages/en.json";
import zh from "../../../messages/zh-CN.json";
import ExtensionToolCall from "./ExtensionToolCall";

afterEach(() => {
  vi.unstubAllGlobals();
});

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
  rerender(wrapWithIntl(<ExtensionToolCall streaming={false} part={{ ...call, state: "output-available", output: {
    status: "not-executed", reason: "rejected",
  } }} />));
  expect(screen.getByText(/Rejected · Not executed/)).not.toHaveClass("text-destructive");
  expect(screen.queryByText(en.Chat.Extension.verify)).toBeNull();
  rerender(wrapWithIntl(<ExtensionToolCall streaming={false} part={{ ...call, state: "output-error", errorText: "not-executed" }} />));
  expect(screen.getByRole("button", { name: /Not executed/ })).toBeVisible();
  rerender(wrapWithIntl(<ExtensionToolCall streaming={false} part={{ ...call, state: "output-error", errorText: "RAW-error" }} />));
  expect(screen.getByText(/Failed/)).toHaveClass("text-destructive");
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

const waiting: ExtensionPart = { ...call, state: "output-available", output: {
  status: "awaiting-approval", generationId: "g", approvalId: "approval",
} };
const url = "/api/chat/generations/g/approvals/approval";

it.each(["en", "zh-CN"] as const)("shows the full private arguments before a one-time decision, never rendering them as markup (%s)", async (locale) => {
  const t = (locale === "en" ? en : zh).Chat.Extension;
  const detail = Promise.withResolvers<Response>();
  const request = vi.fn().mockReturnValueOnce(detail.promise).mockResolvedValueOnce(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", request);
  const { rerender } = renderWithIntl(<ExtensionToolCall part={waiting} streaming />, { locale });
  expect(screen.getByRole("button", { name: /Project · Issue/ })).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText(t.loadingArguments)).toBeVisible();
  expect(screen.queryByRole("button", { name: t.approve })).toBeNull();
  expect(request).toHaveBeenCalledWith(url, { cache: "no-store", signal: expect.any(AbortSignal) });
  const args = { title: "汉".repeat(3_000) + "<a href='https://invalid'>PRIVATE-tail</a>", list: [0, false, null] };
  detail.resolve(Response.json({ arguments: args }));
  expect((await screen.findByLabelText(t.approvalArguments)).textContent).toBe(JSON.stringify(args, null, 2));
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByText(t.approvalHint)).toBeVisible();
  const decision = locale === "en" ? "approve" : "reject";
  const button = screen.getByRole("button", { name: t[decision] });
  fireEvent.pointerDown(button, { pointerType: "touch" });
  fireEvent.pointerUp(button, { pointerType: "touch" });
  fireEvent.click(button);
  expect(await screen.findByText(t.decisionSent)).toBeVisible();
  expect(request).toHaveBeenLastCalledWith(url, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision }),
  });
  expect(request).toHaveBeenCalledTimes(2);
  expect(screen.queryByText(/PRIVATE-tail/)).toBeNull();
  expect(screen.queryByRole("button", { name: t.approve })).toBeNull();
  const output = decision === "approve" ? { status: "executing" } : { status: "not-executed", reason: "rejected" };
  rerender(wrapWithIntl(<ExtensionToolCall part={{ ...call, state: "output-available", output }} streaming />, { locale }));
  expect(screen.getByRole("button")).toHaveTextContent(decision === "approve" ? t.executing : t.rejected);
  expect(screen.queryByText(t.decisionSent)).toBeNull();
});

it("does not enable approval after a failed GET, retry a lost decision, or offer expired requests", async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(Response.json({ truncated: true }))
    .mockResolvedValueOnce(Response.json({ arguments: { name: "abc" } }))
    .mockRejectedValueOnce(new TypeError("lost response"))
    .mockResolvedValueOnce(Response.json({ error: { code: "NOT_FOUND", messageKey: "mcp.approvalUnavailable" } }, { status: 404 }));
  vi.stubGlobal("fetch", request);
  renderWithIntl(<ExtensionToolCall part={waiting} streaming />);
  const t = en.Chat.Extension;
  expect(await screen.findByRole("alert")).toHaveTextContent(en.Errors.mcp.approvalFailed);
  expect(screen.queryByRole("button", { name: t.approve })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: t.retryApproval }));
  fireEvent.click(await screen.findByRole("button", { name: t.approve }));
  expect(await screen.findByRole("alert")).toHaveTextContent(en.Errors.mcp.approvalFailed);
  expect(screen.queryByText(/abc/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: t.retryApproval }));
  expect(await screen.findByText(en.Errors.mcp.approvalUnavailable)).toBeVisible();
  expect(screen.queryByRole("button", { name: t.approve })).toBeNull();
  expect(screen.queryByRole("button", { name: t.retryApproval })).toBeNull();
  expect(request.mock.calls.map(([, options]) => options.method ?? "GET")).toEqual(["GET", "GET", "POST", "GET"]);
});

it("drops full arguments on collapse, the server's timeout result and interruption", async () => {
  const request = vi.fn(async () => Response.json({ arguments: { value: "PRIVATE-arguments" } }));
  vi.stubGlobal("fetch", request);
  const { rerender } = renderWithIntl(<ExtensionToolCall part={waiting} streaming />);
  const toggle = screen.getByRole("button", { name: /Project · Issue/ });
  expect(await screen.findByText(/PRIVATE-arguments/)).toBeVisible();
  fireEvent.click(toggle);
  expect(screen.queryByText(/PRIVATE-arguments/)).toBeNull();
  fireEvent.click(toggle);
  expect(await screen.findByText(/PRIVATE-arguments/)).toBeVisible();
  rerender(wrapWithIntl(<ExtensionToolCall streaming part={{ ...call, state: "output-available", output: {
    status: "not-executed", reason: "timeout",
  } }} />));
  expect(screen.getByRole("button")).toHaveTextContent(en.Chat.Extension.timeout);
  expect(screen.queryByText(/PRIVATE-arguments/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Allow once" })).toBeNull();
  for (const part of [waiting, { ...call, state: "output-available" as const, output: { status: "executing" } }]) {
    rerender(wrapWithIntl(<ExtensionToolCall part={part} streaming={false} />));
    const interrupted = screen.getByRole("button", { name: /Interrupted/ });
    if (interrupted.getAttribute("aria-expanded") === "false") fireEvent.click(interrupted);
    expect(screen.getByText(en.Chat.Extension.verify)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Allow once" })).toBeNull();
  }
  expect(request).toHaveBeenCalledTimes(2);
});
