import { expect, it } from "vitest";

import { mcpCallCardSchema, TOOL_PREVIEW_BYTES } from "@/lib/schemas/extension-tools";
import { toolPreview } from "./tool-preview";

it.each(["a".repeat(2048), "汉".repeat(682) + "ab", "🐈".repeat(512)])("keeps exactly 2 KiB and truncates on code point boundaries", (text) => {
  expect(toolPreview(text)).toEqual({ text, truncated: false });
  expect(toolPreview(`${text}猫`)).toEqual({ text, truncated: true });
  const prefix = "x".repeat(2047);
  expect(toolPreview(`${prefix}🐈`)).toEqual({ text: prefix, truncated: true });
});

it("retains short fields after long text, bounds wide results and leaves absent previews absent", () => {
  const preview = toolPreview({ body: "正文".repeat(3000), title: "Issue 31", details: { id: 31, closed: false } });
  expect(preview?.truncated).toBe(true);
  expect(JSON.parse(preview?.text ?? "")).toMatchObject({ title: "Issue 31", details: { id: 31, closed: false } });
  const wide = toolPreview(Array.from({ length: 1000 }, (_, i) => ({ id: i, text: "🐈" })));
  expect(wide?.truncated).toBe(true);
  expect(Buffer.byteLength(wide?.text ?? "")).toBeLessThanOrEqual(TOOL_PREVIEW_BYTES);
  expect(wide?.text).not.toContain("�");
  expect(toolPreview(undefined)).toBeUndefined();
  const output = { status: "unknown", durationMs: 42, arguments: preview };
  expect(mcpCallCardSchema.parse(output)).toEqual(output);
  expect(mcpCallCardSchema.safeParse({ ...output, result: { text: "汉".repeat(683), truncated: false } }).success).toBe(false);
  expect(mcpCallCardSchema.parse({ ...output, status: "not-executed" })).toEqual({ status: "not-executed" });
});
