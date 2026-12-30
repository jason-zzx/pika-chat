import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { CitationSource } from "@/lib/citation-sources";
import { renderWithIntl } from "@/test-utils/render-with-intl";

import { ArtifactPreviewContext } from "./artifact-preview-context";
import Markdown from "./Markdown";
import { SkillDraftContext } from "./skill-draft-context";

// Streamdown, its remark pipeline and the renderer registration are real; only
// the packages that pull in shiki and katex are replaced by inert plugins.
vi.mock("@streamdown/code", () => ({
  code: {
    name: "shiki",
    type: "code-highlighter",
    getSupportedLanguages: () => [],
    getThemes: () => ["github-light", "github-dark"],
    supportsLanguage: () => false,
    highlight: () => null,
  },
}));
vi.mock("@streamdown/math", () => ({
  createMathPlugin: () => ({
    name: "katex",
    type: "math",
    remarkPlugin: () => undefined,
    rehypePlugin: () => undefined,
  }),
}));
vi.mock("@streamdown/cjk", () => ({
  cjk: {
    name: "cjk",
    type: "cjk",
    remarkPlugins: [],
    remarkPluginsBefore: [],
    remarkPluginsAfter: [],
  },
}));

const CITATIONS: CitationSource[] = [
  { num: 1, title: "Docs", url: "https://docs.example/", provider: "exa" },
];

/** Renders `text` after a finished block, whose button tells that the plugins
 * are loaded, and returns the buttons of `text` itself. */
async function renderMarkdown(text: string, open = vi.fn(), cited = false) {
  const view = renderWithIntl(
    <ArtifactPreviewContext value={open}>
      <Markdown
        text={`\`\`\`html\nready\n\`\`\`\n\n${text}`}
        citations={cited ? CITATIONS : undefined}
      />
    </ArtifactPreviewContext>,
  );
  const buttons = await screen.findAllByRole("button", { name: "Preview" });
  return { ...view, open, previews: buttons.slice(1) };
}

describe("ArtifactCodeBlock", () => {
  it("hands the kind and the code of the pressed block to the preview", async () => {
    const { open, previews } = await renderMarkdown(
      "```HTML\n<p>one</p>\n```\n\n```xml\n<svg></svg>\n```\n\n```js\n1\n```\n\n```xml\n<note/>\n```",
    );
    expect(previews).toHaveLength(2);

    previews.forEach((button) => fireEvent.click(button));
    expect(open.mock.calls).toEqual([
      [{ kind: "html", code: "<p>one</p>\n" }, previews[0]],
      [{ kind: "svg", code: "<svg></svg>\n" }, previews[1]],
    ]);
  });

  it.each([
    ["at the top level", "```html\n<p>cut"],
    ["in a list", "- item\n\n  ```html\n  <p>cut"],
    ["in a quote", "> ```html\n> <p>cut"],
    ["with half a closing fence", "```html\n<p>cut</p>\n``"],
  ])("offers no preview for an unclosed block %s", async (_, text) => {
    for (const cited of [false, true]) {
      const { container, previews, unmount } = await renderMarkdown(
        text,
        undefined,
        cited,
      );
      expect(container.textContent).toContain("<p>cut");
      expect(previews).toHaveLength(0);
      unmount();
    }
  });

  it.each([
    ["in a list", "- item\n\n  ```html\n  <p>done</p>\n  ```"],
    ["in a quote", "> ```html\n> <p>done</p>\n> ```"],
  ])("offers a preview for a closed block %s", async (_, text) => {
    expect((await renderMarkdown(text)).previews).toHaveLength(1);
  });

  it("keeps finished blocks usable while a later one is written", async () => {
    await renderMarkdown("```html\n<p>cut");
    for (const name of ["Copy code", "Download file"]) {
      const buttons = screen.getAllByRole("button", { name });
      expect(buttons).toHaveLength(2);
      buttons.forEach((button) => expect(button).toBeEnabled());
    }
  });

  it("offers to save only a closed skill, with the code blocks inside it", async () => {
    const entry = "---\nname: weekly\n---\n```md\n# Report\n```\n";
    const open = vi.fn();
    const blocks = `\`\`\`\`SKILL\n${entry}\`\`\`\`\n\n\`\`\`\`skill\n---\nname: cut`;
    renderWithIntl(
      <>
        <SkillDraftContext value={open}>
          <Markdown text={blocks} />
        </SkillDraftContext>
        <Markdown text={blocks} />
      </>,
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Save as skill" }),
    );
    expect(open).toHaveBeenCalledExactlyOnceWith(entry);
  });

  it("offers no preview without a provider", async () => {
    const text = "```html\n<p>one</p>\n```";
    renderWithIntl(
      <>
        <ArtifactPreviewContext value={vi.fn()}>
          <Markdown text={text} />
        </ArtifactPreviewContext>
        <Markdown text={text} />
      </>,
    );
    expect(
      await screen.findAllByRole("button", { name: "Preview" }),
    ).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Copy code" })).toHaveLength(2);
  });
});
