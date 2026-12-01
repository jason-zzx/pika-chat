import { beforeAll, describe, expect, it } from "vitest";

import { serializeExportHtml } from "./export-html";

describe("serializeExportHtml", () => {
  beforeAll(() => {
    // jsdom has no FontFaceSet.
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: { ready: Promise.resolve() },
    });
  });

  it("absolutizes root-relative URLs, flattens buttons, and escapes the title", async () => {
    const container = document.createElement("div");
    container.innerHTML = [
      '<a href="/api/files/f1">report.pdf</a>',
      '<audio src="/api/files/a1"></audio>',
      '<a href="https://example.com/x">external</a>',
      '<button><img src="data:image/png;base64,AA=="></button>',
      "<button>  </button>",
      '<button class="chip">[1]</button>',
    ].join("");

    const html = await serializeExportHtml(container, "T & <x>");
    const doc = new DOMParser().parseFromString(html, "text/html");
    const origin = window.location.origin;

    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(doc.title).toBe("T & <x>");
    expect(html).toContain("<title>T &amp; &lt;x&gt;</title>");
    expect(doc.querySelector("a")?.getAttribute("href")).toBe(
      `${origin}/api/files/f1`,
    );
    expect(doc.querySelector("audio")?.getAttribute("src")).toBe(
      `${origin}/api/files/a1`,
    );
    expect(
      doc.querySelector("a[href^='https://example.com']")?.getAttribute("href"),
    ).toBe("https://example.com/x");
    expect(doc.querySelectorAll("button")).toHaveLength(0);
    expect(doc.querySelector("img")?.getAttribute("src")).toMatch(/^data:/);
    expect(doc.querySelector("span.chip")?.textContent).toBe("[1]");
  });
});
