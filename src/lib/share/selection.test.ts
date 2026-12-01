import { describe, expect, it } from "vitest";

import type { ChatUIMessage } from "@/lib/schemas/chat";

import { initialShareSelection } from "./selection";

function msg(id: string, role: "user" | "assistant", text = id): ChatUIMessage {
  return { id, role, parts: [{ type: "text", text }] };
}

// AC1a: answer 2 and question 4 were deleted.
const topic = [
  msg("q1", "user"),
  msg("a1", "assistant"),
  msg("q2", "user"),
  msg("q3", "user"),
  msg("a3", "assistant"),
  msg("a4", "assistant"),
];

describe("initialShareSelection", () => {
  it.each([
    ["q1", ["q1", "a1"]],
    ["q2", ["q2"]],
    ["a4", ["a4"]],
    ["a3", ["q3", "a3"]],
    ["a1", ["q1", "a1"]],
    ["q3", ["q3", "a3"]],
  ])("from %s selects %j", (key, expected) => {
    expect([...initialShareSelection(topic, key)].sort()).toEqual(
      [...expected].sort(),
    );
  });

  it("selects only the question at the end of the topic", () => {
    expect([...initialShareSelection([msg("q", "user")], "q")]).toEqual(["q"]);
  });

  it("skips a partner with nothing displayable", () => {
    const failed: ChatUIMessage = {
      id: "a",
      role: "assistant",
      parts: [{ type: "reasoning", text: "x" }],
      metadata: { outcome: "failed" },
    };
    expect([...initialShareSelection([msg("q", "user"), failed], "q")]).toEqual(
      ["q"],
    );
    expect([...initialShareSelection([failed, msg("q", "user")], "q")]).toEqual(
      ["q"],
    );
  });

  it("uses version-group keys", () => {
    const grouped: ChatUIMessage = {
      ...msg("a-v2", "assistant"),
      metadata: { groupId: "g" },
    };
    expect([
      ...initialShareSelection([msg("q", "user"), grouped], "q"),
    ].sort()).toEqual(["g", "q"]);
  });
});
