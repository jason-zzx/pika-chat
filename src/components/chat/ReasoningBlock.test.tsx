import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderWithIntl, wrapWithIntl } from "@/test-utils/render-with-intl";

import ReasoningBlock from "./ReasoningBlock";

const IDS = { messageId: "m1", blockIndex: 0 };
const SCROLL_HEIGHT = 1000;
const CLIENT_HEIGHT = 200;

// jsdom has no layout, so give the scroll container deterministic metrics
// and a scrollTop that actually records assignments.
function mockScrollMetrics(el: HTMLElement) {
  let scrollTop = 0;
  Object.defineProperty(el, "scrollHeight", {
    value: SCROLL_HEIGHT,
    configurable: true,
  });
  Object.defineProperty(el, "clientHeight", {
    value: CLIENT_HEIGHT,
    configurable: true,
  });
  Object.defineProperty(el, "scrollTop", {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value;
    },
  });
}

describe("ReasoningBlock auto-follow", () => {
  it("pins the scroll view to the bottom while streaming", () => {
    const { rerender } = renderWithIntl(
      <ReasoningBlock {...IDS} text="step one" streaming ended={false} />,
    );
    const container = screen.getByText("step one");
    mockScrollMetrics(container);

    rerender(
      wrapWithIntl(
        <ReasoningBlock {...IDS} text="step one step two" streaming ended={false} />,
      ),
    );

    expect(container.scrollTop).toBe(SCROLL_HEIGHT);
  });

  it("stops following when the user scrolls up and resumes at the bottom", () => {
    const { rerender } = renderWithIntl(
      <ReasoningBlock {...IDS} text="step one" streaming ended={false} />,
    );
    const container = screen.getByText("step one");
    mockScrollMetrics(container);

    rerender(
      wrapWithIntl(
        <ReasoningBlock {...IDS} text="step one step two" streaming ended={false} />,
      ),
    );
    expect(container.scrollTop).toBe(SCROLL_HEIGHT);

    // The user scrolls up to read; new text must not yank them back down.
    container.scrollTop = 400;
    fireEvent.scroll(container);
    rerender(
      wrapWithIntl(
        <ReasoningBlock
          {...IDS}
          text="step one step two step three"
          streaming
          ended={false}
        />,
      ),
    );
    expect(container.scrollTop).toBe(400);

    // Scrolling back to the bottom resumes following on the next text.
    container.scrollTop = SCROLL_HEIGHT - CLIENT_HEIGHT;
    fireEvent.scroll(container);
    rerender(
      wrapWithIntl(
        <ReasoningBlock
          {...IDS}
          text="step one step two step three step four"
          streaming
          ended={false}
        />,
      ),
    );
    expect(container.scrollTop).toBe(SCROLL_HEIGHT);
  });

  it("re-pins to the latest output when the block is reopened mid-stream", () => {
    const { rerender } = renderWithIntl(
      <ReasoningBlock {...IDS} text="step one" streaming ended={false} />,
    );
    const container = screen.getByText("step one");
    mockScrollMetrics(container);
    const toggle = screen.getByRole("button", { name: "Thinking" });

    container.scrollTop = 400;
    fireEvent.scroll(container);
    fireEvent.click(toggle);
    rerender(
      wrapWithIntl(
        <ReasoningBlock {...IDS} text="step one step two" streaming ended={false} />,
      ),
    );
    expect(container.scrollTop).toBe(400);

    fireEvent.click(toggle);
    expect(container.scrollTop).toBe(SCROLL_HEIGHT);
  });

  it("does not pin when the block is not streaming", () => {
    renderWithIntl(
      <ReasoningBlock
        {...IDS}
        text="finished thought"
        streaming={false}
        ended={true}
      />,
    );
    const toggle = screen.getByRole("button", { name: "Thought" });
    fireEvent.click(toggle);
    const container = screen.getByText("finished thought");
    mockScrollMetrics(container);

    fireEvent.click(toggle);
    fireEvent.click(toggle);

    expect(container.scrollTop).toBe(0);
  });
});

describe("ReasoningBlock live timer", () => {
  afterEach(() => vi.useRealTimers());

  it("continues from the original start after a mid-phase remount and resets once the phase ends", () => {
    vi.useFakeTimers();
    const ids = { messageId: "timer-msg", blockIndex: 1 };
    const first = renderWithIntl(
      <ReasoningBlock {...ids} text="t" streaming ended={false} />,
    );
    act(() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(screen.getByText(/3\.0s/)).toBeInTheDocument();
    first.unmount();

    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    renderWithIntl(<ReasoningBlock {...ids} text="t" streaming ended={false} />);
    expect(screen.getByText(/5\.0s/)).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(screen.getByText(/6\.0s/)).toBeInTheDocument();
  });

  it("starts a fresh timer for a phase that ended and a new one under the same key", () => {
    vi.useFakeTimers();
    const ids = { messageId: "timer-msg-2", blockIndex: 0 };
    const view = renderWithIntl(
      <ReasoningBlock {...ids} text="t" streaming ended={false} />,
    );
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    view.rerender(
      wrapWithIntl(<ReasoningBlock {...ids} text="t" streaming ended />),
    );
    view.unmount();

    renderWithIntl(<ReasoningBlock {...ids} text="t" streaming ended={false} />);
    expect(screen.getByText(/0\.0s/)).toBeInTheDocument();
  });
});
