import { describe, expect, it } from "vitest";

import { buildBridgeScript } from "./bridge-script";

function runScript(role: "chat" | "embed" | "auth", initialDynamicCss = "") {
  const script = buildBridgeScript({
    role,
    serverName: "Home",
    appVersion: "1.3.0",
    connectedSince: 1700000000000,
    initialDynamicCss,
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
  return { script, posted, host, fakeWindow, fakeDocument };
}

describe("buildBridgeScript", () => {
  it("injects base interface and omits P3 optional capabilities across all roles", () => {
    for (const role of ["chat", "embed", "auth"] as const) {
      const { script } = runScript(role);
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
    const { posted, host, fakeWindow, fakeDocument } = runScript(
      "chat",
      ":root,.dark{--background:#ffffff;}",
    );

    expect(posted).toEqual([{ type: "ready" }]);
    expect(fakeDocument.adoptedStyleSheets).toHaveLength(1);
    expect(fakeDocument.adoptedStyleSheets[0]?.css).toBe(
      ":root,.dark{--background:#ffffff;}",
    );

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
    const received: unknown[] = [];
    pikaNative.mobile?.onHostEvent((ev) => received.push(ev));
    expect(received).toEqual([
      { type: "navigate", path: "/assistant/a1/t1" },
      { type: "refresh" },
    ]);

    host.onmessage?.({
      data: JSON.stringify({ type: "applyDynamicTheme", css: "" }),
    });
    expect(fakeDocument.adoptedStyleSheets[0]?.css).toBe("");
  });

  it("supports P2 state reporters, single-flight modal RPC, and live tools sessions", async () => {
    const { posted, host, fakeWindow } = runScript("chat");
    const mobile = (
      fakeWindow.pikaNative as {
        mobile: {
          reportChatState: (s: unknown) => void;
          reportDraftKeys: (k: string[]) => void;
          openListSheet: (p: unknown) => Promise<unknown>;
          openToolsSheet: (
            s: unknown,
            onAction: (a: unknown) => void,
            onClose: () => void,
          ) => { update: (n: unknown) => void; close: () => void };
        };
      }
    ).mobile;

    mobile.reportChatState({
      assistantId: "a1",
      topicId: "t1",
      topicTitle: "Hello",
      isTemporary: false,
    });
    mobile.reportDraftKeys(["topic:t1"]);
    expect(posted[1]).toEqual({
      type: "chatState",
      state: {
        assistantId: "a1",
        topicId: "t1",
        topicTitle: "Hello",
        isTemporary: false,
      },
    });
    expect(posted[2]).toEqual({ type: "draftKeys", keys: ["topic:t1"] });

    // Modal RPC + single-flight drop of concurrent double-tap
    const first = mobile.openListSheet({ kind: "select", title: "T", items: [] });
    const dup = await mobile.openListSheet({ kind: "select", title: "T", items: [] });
    expect(dup).toBeNull();
    const rpcMsg = posted[3] as { type: string; reqId: number };
    expect(rpcMsg.type).toBe("listSheet");
    host.onmessage?.({
      data: JSON.stringify({
        type: "rpcResult",
        reqId: rpcMsg.reqId,
        result: { value: "high" },
      }),
    });
    expect(await first).toEqual({ value: "high" });

    // Live tools session: open -> update -> action -> host close -> onClose
    const actions: unknown[] = [];
    let closed = 0;
    const session = mobile.openToolsSheet(
      { title: "Tools" },
      (a) => actions.push(a),
      () => {
        closed += 1;
      },
    );
    const openMsg = posted[4] as { type: string; sessionId: number };
    expect(openMsg.type).toBe("toolsSheetOpen");

    session.update({ title: "Tools 2" });
    expect(posted[5]).toEqual({
      type: "toolsSheetUpdate",
      sessionId: openMsg.sessionId,
      snapshot: { title: "Tools 2" },
    });

    host.onmessage?.({
      data: JSON.stringify({
        type: "toolsSheetAction",
        sessionId: openMsg.sessionId,
        action: { type: "toggleMemory", enabled: true },
      }),
    });
    expect(actions).toEqual([{ type: "toggleMemory", enabled: true }]);

    host.onmessage?.({
      data: JSON.stringify({
        type: "toolsSheetClosed",
        sessionId: openMsg.sessionId,
      }),
    });
    expect(closed).toBe(1);
  });

  it("omits window.pikaNative.mobile on embed and auth roles", () => {
    for (const role of ["embed", "auth"] as const) {
      const { fakeWindow } = runScript(role);
      const pikaNative = fakeWindow.pikaNative as Record<string, unknown>;
      expect(pikaNative.notify).toBeTypeOf("function");
      expect(pikaNative.navigation).toBeDefined();
      expect(pikaNative.mobile).toBeUndefined();
    }
  });
});
