import type { ChatUIMessage } from "@/lib/schemas/chat";

const SETTLE_QUIET_MS = 300;
const SETTLE_CAP_MS = 10_000;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/** Replaces each image part's URL with a data URI. `?relay=1` keeps the bytes
 * flowing through the app under S3 direct access, where the bucket's CORS
 * would block a cross-origin fetch. Non-image attachments keep a URL that
 * `serializeExportHtml` later makes absolute. */
export function inlineImages(
  messages: ChatUIMessage[],
): Promise<ChatUIMessage[]> {
  return Promise.all(
    messages.map(async (message) => ({
      ...message,
      parts: await Promise.all(
        message.parts.map(async (part) => {
          if (part.type !== "file" || !part.mediaType.startsWith("image/")) {
            return part;
          }
          const response = await fetch(`${part.url}?relay=1`);
          if (!response.ok) {
            throw new Error(`image fetch failed: ${response.status}`);
          }
          return { ...part, url: await blobToDataUrl(await response.blob()) };
        }),
      ),
    })),
  );
}

/** Resolves once the render has been quiet for a moment and every Mermaid
 * block holds its rendered SVG (`svg#mermaid-…`). Mermaid renders after a
 * viewport check and a deferral with no DOM changes in between, so quiet
 * alone resolves too early; the SVG insertion is a mutation that re-arms the
 * check. A diagram that fails to render waits for the cap. */
export function settle(container: HTMLElement): Promise<void> {
  return new Promise((resolve) => {
    let quiet = window.setTimeout(check, SETTLE_QUIET_MS);
    const cap = window.setTimeout(done, SETTLE_CAP_MS);
    const observer = new MutationObserver(() => {
      window.clearTimeout(quiet);
      quiet = window.setTimeout(check, SETTLE_QUIET_MS);
    });
    observer.observe(container, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    function check() {
      const pending = Array.from(
        container.querySelectorAll("[data-streamdown='mermaid-block']"),
      ).some((block) => !block.querySelector("svg[id^='mermaid-']"));
      if (!pending) {
        done();
      }
    }
    function done() {
      observer.disconnect();
      window.clearTimeout(quiet);
      window.clearTimeout(cap);
      resolve();
    }
  });
}

function absolutizeCssUrls(css: string, base: string): string {
  return css.replace(
    /url\(\s*(['"]?)([^'")]+)\1\s*\)/g,
    (match, quote: string, url: string) =>
      url.startsWith("data:") || url.startsWith("#")
        ? match
        : `url(${quote}${new URL(url, base).href}${quote})`,
  );
}

function collectStyles(): string {
  const chunks: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      // Cross-origin sheets refuse rule access.
      continue;
    }
    const css = Array.from(rules, (rule) => rule.cssText).join("\n");
    chunks.push(absolutizeCssUrls(css, sheet.href ?? document.baseURI));
  }
  return chunks.join("\n");
}

/** Serializes the rendered transcript into one self-contained document that
 * carries the live theme (root/body attributes + same-origin stylesheets). */
export async function serializeExportHtml(
  container: HTMLElement,
  title: string,
): Promise<string> {
  await document.fonts.ready;
  await settle(container);
  const doc = document.implementation.createHTMLDocument(title);
  for (const [source, target] of [
    [document.documentElement, doc.documentElement],
    [document.body, doc.body],
  ] as const) {
    for (const name of source.getAttributeNames()) {
      target.setAttribute(name, source.getAttribute(name) ?? "");
    }
  }
  const charset = doc.createElement("meta");
  charset.setAttribute("charset", "utf-8");
  const viewport = doc.createElement("meta");
  viewport.name = "viewport";
  viewport.content = "width=device-width, initial-scale=1";
  const style = doc.createElement("style");
  style.textContent = collectStyles();
  doc.head.append(charset, viewport, style);
  doc.body.innerHTML = container.innerHTML;
  // Image thumbnails unwrap to the image, icon-only controls (copy, download,
  // collapse overlays) go, and text-bearing ones (citation chips, quote
  // cards, tool headers) stay as styled text.
  for (const button of Array.from(doc.body.querySelectorAll("button"))) {
    if (button.querySelector("img")) {
      button.replaceWith(...Array.from(button.childNodes));
    } else if (button.textContent.trim() === "") {
      button.remove();
    } else {
      const span = document.createElement("span");
      span.className = button.className;
      span.append(...Array.from(button.childNodes));
      button.replaceWith(span);
    }
  }
  // Without scripts a collapsed block (tool sources) could never open.
  for (const block of Array.from(doc.body.querySelectorAll<HTMLElement>("[inert]"))) {
    block.removeAttribute("inert");
    block.removeAttribute("aria-hidden");
    block.style.gridTemplateRows = "1fr";
  }
  // `doc` is an about:blank document, so `element.href` / `.src` would not
  // resolve root-relative URLs; resolve them against the live origin.
  for (const element of Array.from(
    doc.body.querySelectorAll(
      "a[href^='/'], img[src^='/'], audio[src^='/'], video[src^='/']",
    ),
  )) {
    const name = element.hasAttribute("href") ? "href" : "src";
    element.setAttribute(
      name,
      new URL(element.getAttribute(name) ?? "", window.location.origin).href,
    );
  }
  return `<!doctype html>\n${doc.documentElement.outerHTML}`;
}

export function exportFilename(title: string, extension: string): string {
  const base = title.replace(/[\\/:*?"<>|\r\n]/g, "_").trim().slice(0, 100);
  return `${base || "conversation"}.${extension}`;
}
