import { describe, expect, it, vi } from "vitest";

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
  const listeners = new Map<string, (ev: unknown) => void>();
  const host: {
    postMessage: (raw: string | ArrayBuffer) => void;
    onmessage: ((ev: { data: string }) => void) | null;
  } = {
    postMessage: (raw) =>
      posted.push(typeof raw === "string" ? JSON.parse(raw) : raw),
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
    addEventListener: (type: string, listener: (ev: unknown) => void) => {
      listeners.set(type, listener);
    },
  };
  const runner = new Function(
    "window",
    "document",
    "pikaNativeHost",
    "CSSStyleSheet",
    "Element",
    "getComputedStyle",
    "location",
    script,
  );
  runner(
    fakeWindow,
    fakeDocument,
    host,
    FakeCSSStyleSheet,
    FakeElement,
    () => ({ overflowX: "visible", touchAction: "auto" }),
    { origin: "https://chat.example" },
  );
  return {
    posted,
    host,
    listeners,
    pikaNative: fakeWindow.pikaNative as Partial<NonNullable<Window["pikaNative"]>>,
    fakeWindow,
    fakeDocument,
  };
}

/** A link whose `closest("a[download]")` finds itself. */
class FakeElement {
  href: string;
  protocol: string;
  origin: string;
  pathname: string;
  constructor(
    href: string,
    readonly download = "",
  ) {
    const url = new URL(href);
    this.href = href;
    this.protocol = url.protocol;
    this.origin = url.origin;
    this.pathname = url.pathname;
  }
  closest() {
    return this;
  }
}

describe("buildBridgeScript", () => {
  it("injects each capability only into the roles that use it", () => {
    const optional = [
      "setGenerating",
      "setTemporaryTopic",
      "shareLink",
      "shareFile",
      "saveFile",
      "mcpOAuth",
      "mobile",
    ];
    const injected = (role: "chat" | "embed" | "auth") => {
      const { posted, pikaNative } = runScript(role);
      expect(posted).toEqual([{ type: "ready" }]);
      expect(pikaNative.notify).toBeTypeOf("function");
      expect(pikaNative.navigation).toBeDefined();
      return optional.filter((name) => name in pikaNative);
    };
    expect(injected("chat")).toEqual([
      "setGenerating",
      "setTemporaryTopic",
      "shareLink",
      "shareFile",
      "saveFile",
      "mobile",
    ]);
    expect(injected("embed")).toEqual([
      "shareLink",
      "shareFile",
      "saveFile",
      "mcpOAuth",
    ]);
    expect(injected("auth")).toEqual([]);
  });

  it("posts chat state and sends a file as a header followed by its bytes", () => {
    const { posted, pikaNative } = runScript("chat");
    pikaNative.setGenerating?.(true);
    pikaNative.setTemporaryTopic?.("t1");
    pikaNative.setTemporaryTopic?.(null);
    const data = new ArrayBuffer(4);
    pikaNative.saveFile?.({ name: "a.zip", type: "application/zip", data });
    expect(posted.slice(1)).toEqual([
      { type: "setGenerating", active: true },
      { type: "setTemporaryTopic", topicId: "t1" },
      { type: "setTemporaryTopic", topicId: null },
      { type: "file", action: "save", name: "a.zip" },
      data,
    ]);
    expect(posted.at(-1)).toBe(data);
  });

  it("settles each MCP OAuth call with the reply of the same call", async () => {
    const { posted, host, pikaNative } = runScript("embed");
    const oauth = pikaNative.mcpOAuth!;
    const reply = (call: number, result: unknown, failed: boolean) =>
      host.onmessage?.({
        data: JSON.stringify({ type: "mcpOAuthResult", call, result, failed }),
      });

    const prepared = oauth.prepare();
    expect(posted.at(-1)).toEqual({ call: 1, type: "mcpOAuthPrepare" });
    reply(1, { kind: "android" }, false);
    expect(await prepared).toEqual({ kind: "android" });

    const input = { authorizationUrl: "https://idp.example/a", requestId: "r" };
    const cancelled = oauth.open(input);
    const failed = oauth.open(input);
    expect(posted.at(-1)).toEqual({ call: 3, type: "mcpOAuthOpen", ...input });
    reply(3, null, true);
    reply(2, null, false);
    await expect(failed).rejects.toThrow();
    expect(await cancelled).toBeNull();
  });

  /** Clicks a download link and returns whether the script took it over. */
  function click(
    { listeners }: ReturnType<typeof runScript>,
    link: FakeElement,
  ) {
    let prevented = false;
    listeners.get("click")?.({
      target: link,
      preventDefault: () => {
        prevented = true;
      },
    });
    return prevented;
  }

  it("takes over download links to files of the server in embed pages only", () => {
    const file = new FakeElement("https://chat.example/api/files/f1");
    expect(click(runScript("chat"), file)).toBe(false);

    const embed = runScript("embed");
    expect(click(embed, file)).toBe(true);
    expect(embed.posted.slice(1)).toEqual([
      { type: "download", url: "https://chat.example/api/files/f1" },
    ]);
    for (const href of [
      "https://chat.example/api/files/f1/other",
      "https://other.example/api/files/f1",
    ]) {
      expect(click(embed, new FakeElement(href))).toBe(false);
    }
    expect(embed.posted).toHaveLength(2);
  });

  it("saves blobs that the page offers as a download", async () => {
    const url = URL.createObjectURL(new Blob(["fn main() {}"]));
    const link = new FakeElement(url, "file.rs");
    expect(click(runScript("auth"), link)).toBe(false);

    const chat = runScript("chat");
    expect(click(chat, link)).toBe(true);
    await vi.waitFor(() => expect(chat.posted).toHaveLength(3));
    expect(chat.posted[1]).toEqual({
      type: "file",
      action: "save",
      name: "file.rs",
    });
    expect(new TextDecoder().decode(chat.posted[2] as ArrayBuffer)).toBe(
      "fn main() {}",
    );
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
});
