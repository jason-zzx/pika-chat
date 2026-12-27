import { describe, expect, it } from "vitest";

import {
  getEmbedInvalidation,
  resolveWorkspaceOverlayForHref,
} from "./embed-invalidation";

describe("embed-invalidation", () => {
  it("routes native settings paths natively and falls back to embed otherwise", () => {
    expect(resolveWorkspaceOverlayForHref("/settings")).toEqual({
      kind: "settings-root",
    });
    expect(resolveWorkspaceOverlayForHref("/settings/general?foo=1")).toEqual({
      kind: "settings-general",
    });
    expect(
      resolveWorkspaceOverlayForHref("/settings/extensions?tab=mcp"),
    ).toEqual({ kind: "embed", href: "/settings/extensions?tab=mcp" });
  });

  it("maps embed settings paths to chat domains and native queries", () => {
    expect(getEmbedInvalidation("/settings/providers/cfg-1")).toEqual({
      chatDomains: ["models"],
      nativeQueries: ["available-models", "model-preferences"],
    });
    expect(getEmbedInvalidation("/settings/extensions?tab=mcp")).toEqual({
      chatDomains: ["mcp", "skills"],
      nativeQueries: [],
    });
    expect(getEmbedInvalidation("/settings/users")).toBeUndefined();
  });
});
