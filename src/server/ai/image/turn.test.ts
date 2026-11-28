import { describe, expect, it } from "vitest";

import { imagePromptFromParts } from "@/server/ai/image/turn";

const quote = {
  type: "data-quote" as const,
  data: { messageKey: "m1", text: "a red fox", offset: 0 },
};

describe("imagePromptFromParts", () => {
  it("puts the quote before the user text, separated by a blank line", () => {
    expect(
      imagePromptFromParts([quote, { type: "text", text: "in watercolor" }]),
    ).toBe("a red fox\n\nin watercolor");
  });

  it("uses the quote alone when the message has no text", () => {
    expect(imagePromptFromParts([quote])).toBe("a red fox");
  });

  it("uses the text alone when there is no quote", () => {
    expect(imagePromptFromParts([{ type: "text", text: "a cat" }])).toBe(
      "a cat",
    );
  });
});
