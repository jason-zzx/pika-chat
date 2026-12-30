import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { listTopicMessages } from "@/lib/api/chat";
import { dismissTopOverlay } from "@/lib/overlay-dismiss";
import { renderWithIntl, wrapWithIntl } from "@/test-utils/render-with-intl";

import ChatView from "./ChatView";
import { resetChatPool } from "./chat-pool";

const nav = vi.hoisted(() => ({ pathname: "/assistant/a1/t1", search: "" }));

vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));

// Message list, Streamdown and the code block renderer are real. Only the
// packages with shiki and katex are kept out of the test runtime.
vi.mock("./markdown-plugins", async () => {
  const { default: component } = await import("./ArtifactCodeBlock");
  const plugins = { renderers: [{ component, language: ["html", "skill"] }] };
  return {
    textNeedsMermaid: () => false,
    useStreamdownPlugins: () => plugins,
  };
});

vi.mock("./Composer", () => ({ default: () => null }));
vi.mock("@/components/layout/InsetHeader", () => ({ default: () => null }));
vi.mock("@/components/assistant/use-assistants", () => ({
  useSetAssistantDefaultModel: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/use-assistant-tree", () => ({
  useAssistantTree: () => ({ data: { assistants: [] }, isPending: false }),
}));
vi.mock("@/components/provider/use-available-models", () => ({
  useAvailableModels: () => ({ data: [] }),
}));
vi.mock("@/hooks/use-model-preferences", () => ({
  useModelPreferences: () => ({ data: undefined, isPending: false }),
}));
vi.mock("@/lib/api/chat", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/chat")>()),
  listTopicMessages: vi.fn(),
}));
vi.mock("@/lib/api/topic", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/topic")>()),
  getTopic: vi.fn(async (id: string) => ({ id, title: id })),
}));

describe("ChatView artifact preview", () => {
  beforeEach(() => {
    nav.pathname = "/assistant/a1/t1";
    nav.search = "";
    resetChatPool();
    window.localStorage.clear();
    // jsdom implements neither; the search-result jump needs both.
    Element.prototype.scrollTo = vi.fn();
    window.matchMedia = vi.fn().mockReturnValue({ matches: false });
    vi.mocked(listTopicMessages).mockResolvedValue({
      messages: [
        {
          id: "m1",
          role: "assistant",
          parts: [
            {
              type: "text",
              text: "```html\n<p>one</p>\n```\n\n```html\n<p>two</p>\n```\n\n```skill\n---\nname: weekly\ndescription: For reports\n---\nList progress\n```",
            },
          ],
          metadata: { createdAt: new Date().toISOString(), groupId: "g1" },
        },
      ],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Renders topic t1; `show` renders the view again for another address. */
  async function renderTopic() {
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const app = (topicId: string) => (
      <QueryClientProvider client={client}>
        <ChatView assistantId="a1" topicId={topicId} />
      </QueryClientProvider>
    );
    const view = renderWithIntl(app("t1"));
    const [one, two] = await screen.findAllByRole("button", {
      name: "Preview",
    });
    if (!one || !two) {
      throw new Error("Both code blocks should offer a preview");
    }
    return {
      one,
      two,
      show(topicId: string, search = "") {
        nav.pathname = `/assistant/a1/${topicId}`;
        nav.search = search;
        view.rerender(wrapWithIntl(app(topicId)));
      },
    };
  }

  const frame = () => screen.queryByTitle<HTMLIFrameElement>("HTML preview");
  const panel = () => screen.getByRole("region", { name: "HTML preview" });
  // jsdom has no AnimationEvent, which makes React listen for the prefixed name.
  const endAnimation = (element: HTMLElement) =>
    fireEvent(element, new Event("webkitAnimationEnd", { bubbles: true }));

  it("runs the code in a sandbox only after the button is pressed", async () => {
    const { one } = await renderTopic();
    expect(document.querySelector("iframe")).toBeNull();

    fireEvent.click(one);
    expect(frame()).toHaveAttribute("sandbox", "allow-scripts allow-forms");
    expect(frame()?.srcdoc).toContain("<p>one</p>");
    expect(panel()).toHaveFocus();
  });

  it("starts over when the same block is pressed again or refreshed, and is replaced by another", async () => {
    const { one, two } = await renderTopic();
    fireEvent.click(one);
    const first = frame();

    fireEvent.click(one);
    const second = frame();
    expect(second).not.toBe(first);
    expect(second?.srcdoc).toBe(first?.srcdoc);

    fireEvent.click(screen.getByRole("button", { name: "Run again" }));
    expect(frame()).not.toBe(second);

    fireEvent.click(two);
    expect(frame()?.srcdoc).toContain("<p>two</p>");
  });

  it("slides out on Back, which hands the focus back to the button at once", async () => {
    const { one } = await renderTopic();
    fireEvent.click(one);
    endAnimation(panel());
    expect(frame()).not.toBeNull();

    expect(dismissTopOverlay()).toBe(true);
    expect(one).toHaveFocus();
    expect(panel()).toHaveAttribute("inert");
    // The next Back belongs to the page again.
    expect(dismissTopOverlay()).toBe(false);

    expect(frame()).not.toBeNull();
    endAnimation(panel());
    expect(frame()).toBeNull();
  });

  it("stays when a preview is opened while the last one slides out", async () => {
    const { one, two } = await renderTopic();
    fireEvent.click(one);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(two);
    expect(panel()).toHaveFocus();
    expect(panel()).not.toHaveAttribute("inert");

    endAnimation(panel());
    expect(frame()?.srcdoc).toContain("<p>two</p>");
    expect(dismissTopOverlay()).toBe(true);
  });

  it("is resized with the arrow keys within its limits and remembers the width", async () => {
    // jsdom has no layout: half of a chat area that is 1000px wide.
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1000);
    const onScreen = vi
      .spyOn(HTMLElement.prototype, "offsetWidth", "get")
      .mockReturnValue(500);
    const { one } = await renderTopic();
    const separator = () =>
      screen.getByRole("separator", { name: "Preview width" });
    fireEvent.click(one);
    const running = frame();
    expect(separator()).toHaveAttribute("aria-valuenow", "50");

    fireEvent.keyDown(separator(), { key: "ArrowRight" });
    expect(separator()).toHaveAttribute("aria-valuenow", "47");
    onScreen.mockReturnValue(600);
    fireEvent.keyDown(separator(), { key: "ArrowLeft" });
    expect(separator()).toHaveAttribute("aria-valuenow", "62");
    expect(frame()).toBe(running);

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    endAnimation(panel());
    fireEvent.click(one);
    expect(separator()).toHaveAttribute("aria-valuenow", "62");
  });

  it("keeps its width when Escape closes it in the middle of a drag", async () => {
    // jsdom has no pointer capture.
    Element.prototype.hasPointerCapture = () => true;
    const { one } = await renderTopic();
    fireEvent.click(one);
    fireEvent.keyDown(panel(), { key: "Escape" });
    fireEvent.pointerMove(screen.getByRole("separator"));
    expect(localStorage.getItem("pika.artifactPreviewWidth")).toBeNull();
  });

  it("opens the skill editor with the fields of a skill block", async () => {
    await renderTopic();
    fireEvent.click(screen.getByRole("button", { name: "Save as skill" }));
    expect(await screen.findByRole("textbox", { name: "Name" })).toHaveValue(
      "weekly",
    );
    expect(screen.getByDisplayValue("For reports")).toBeVisible();
    expect(screen.getByDisplayValue("List progress")).toBeVisible();
  });

  it("closes at once when the topic changes or a search result is opened", async () => {
    const { one, show } = await renderTopic();
    fireEvent.click(one);
    show("t1", "?m=g1");
    expect(frame()).toBeNull();

    // Taking the parameter out of the address needs a round trip.
    fireEvent.click(one);
    expect(frame()).not.toBeNull();
    show("t2");
    expect(frame()).toBeNull();
  });
});
