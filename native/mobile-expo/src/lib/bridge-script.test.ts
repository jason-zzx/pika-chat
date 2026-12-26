import { describe, expect, it } from "vitest";

import { buildBridgeScript } from "./bridge-script";

describe("buildBridgeScript", () => {
  it("injects base interface and omits P3 optional capabilities across all roles", () => {
    for (const role of ["chat", "embed", "auth"] as const) {
      const script = buildBridgeScript({
        role,
        serverName: "Home",
        appVersion: "1.3.0",
        connectedSince: 1700000000000,
        initialDynamicCss: "",
      });
      expect(script).toContain('post({ type: "ready" })');
      expect(script).not.toContain("setGenerating");
      expect(script).not.toContain("setTemporaryTopic");
      expect(script).not.toContain("shareLink");
      expect(script).not.toContain("shareFile");
      expect(script).not.toContain("saveFile");
      expect(script).not.toContain("mcpOAuth");
    }
  });

  it("queues host events arriving before onHostEvent subscription and replays them in order", () => {
    const script = buildBridgeScript({
      role: "chat",
      serverName: "Home",
      appVersion: "1.3.0",
      connectedSince: 1700000000000,
      initialDynamicCss: ":root,.dark{--background:#ffffff;}",
    });

    const posted: unknown[] = [];
    const host: {
      postMessage: (raw: string) => void;
      onmessage: ((ev: { data: string }) => void) | null;
    } = {
      postMessage: (raw) => posted.push(JSON.parse(raw)),
      onmessage: null,
    };

    const sheets: Array<{ css: string; replaceSync: (s: string) => void }> = [];
    class FakeCSSStyleSheet {
      css = "";
      replaceSync(s: string) {
        this.css = s;
      }
    }

    const fakeWindow: Record<string, unknown> = {
      getSelection: () => ({ isCollapsed: true }),
    };
    const fakeDocument = {
      adoptedStyleSheets: sheets,
      addEventListener: () => {},
    };

    const runner = new Function(
      "window",
      "document",
      "pikaNativeHost",
      "CSSStyleSheet",
      "Element",
      "getComputedStyle",
      script,
    );
    runner(
      fakeWindow,
      fakeDocument,
      host,
      FakeCSSStyleSheet,
      class {},
      () => ({ overflowX: "visible", touchAction: "auto" }),
    );

    // Ready handshake sent immediately and initial dynamic sheet installed.
    expect(posted).toEqual([{ type: "ready" }]);
    expect(fakeDocument.adoptedStyleSheets).toHaveLength(1);
    expect(fakeDocument.adoptedStyleSheets[0]?.css).toBe(
      ":root,.dark{--background:#ffffff;}",
    );

    // Emit host events BEFORE React subscribes
    host.onmessage?.({
      data: JSON.stringify({
        type: "hostEvent",
        event: { type: "navigate", path: "/assistant/a1/t1" },
      }),
    });
    host.onmessage?.({
      data: JSON.stringify({
        type: "hostEvent",
        event: { type: "refresh" },
      }),
    });

    const pikaNative = fakeWindow.pikaNative as {
      mobile?: {
        onHostEvent: (fn: (ev: unknown) => void) => () => void;
      };
    };
    expect(pikaNative.mobile).toBeDefined();

    const received: unknown[] = [];
    pikaNative.mobile?.onHostEvent((ev) => received.push(ev));
    expect(received).toEqual([
      { type: "navigate", path: "/assistant/a1/t1" },
      { type: "refresh" },
    ]);

    // applyDynamicTheme updates the adopted sheet in place
    host.onmessage?.({
      data: JSON.stringify({ type: "applyDynamicTheme", css: "" }),
    });
    expect(fakeDocument.adoptedStyleSheets[0]?.css).toBe("");
  });

  it("omits window.pikaNative.mobile on embed and auth roles", () => {
    for (const role of ["embed", "auth"] as const) {
      const script = buildBridgeScript({
        role,
        serverName: "Home",
        appVersion: "1.3.0",
        connectedSince: 1,
        initialDynamicCss: "",
      });
      const fakeWindow: Record<string, unknown> = {};
      const runner = new Function(
        "window",
        "document",
        "pikaNativeHost",
        script,
      );
      runner(fakeWindow, {}, { postMessage: () => {}, onmessage: null });
      const pikaNative = fakeWindow.pikaNative as Record<string, unknown>;
      expect(pikaNative.notify).toBeTypeOf("function");
      expect(pikaNative.navigation).toBeDefined();
      expect(pikaNative.mobile).toBeUndefined();
    }
  });
});
