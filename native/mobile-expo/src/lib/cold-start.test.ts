import { describe, expect, it } from "vitest";

import {
  isAuthPath,
  resolveColdStartPath,
  RESUME_TOPIC_TTL_MS,
} from "./cold-start";

describe("cold-start resolution", () => {
  const now = 1_700_000_000_000;

  it("resumes last active non-temporary topic within 30 minutes on the same server", () => {
    expect(
      resolveColdStartPath({
        serverId: "s1",
        resumeTopic: {
          serverId: "s1",
          assistantId: "a1",
          topicId: "t1",
          backgroundedAt: now - RESUME_TOPIC_TTL_MS,
        },
        lastAssistantId: "a2",
        now,
      }),
    ).toBe("/assistant/a1/t1");
  });

  it("falls back to lastAssistantId once 30 minutes elapse or server differs", () => {
    expect(
      resolveColdStartPath({
        serverId: "s1",
        resumeTopic: {
          serverId: "s1",
          assistantId: "a1",
          topicId: "t1",
          backgroundedAt: now - RESUME_TOPIC_TTL_MS - 1,
        },
        lastAssistantId: "a2",
        now,
      }),
    ).toBe("/assistant/a2");

    expect(
      resolveColdStartPath({
        serverId: "s2",
        resumeTopic: {
          serverId: "s1",
          assistantId: "a1",
          topicId: "t1",
          backgroundedAt: now - 1000,
        },
        lastAssistantId: "a9",
        now,
      }),
    ).toBe("/assistant/a9");
  });

  it("falls back to / when neither resume topic nor last assistant exists", () => {
    expect(
      resolveColdStartPath({
        serverId: "s1",
        resumeTopic: null,
        lastAssistantId: null,
        now,
      }),
    ).toBe("/");
  });

  it("identifies auth routes accurately", () => {
    expect(isAuthPath("/sign-in")).toBe(true);
    expect(isAuthPath("/sign-in?admin=1")).toBe(true);
    expect(isAuthPath("/sign-up")).toBe(true);
    expect(isAuthPath("/setup")).toBe(true);
    expect(isAuthPath("/two-factor/verify")).toBe(true);
    expect(isAuthPath("/assistant/a1")).toBe(false);
    expect(isAuthPath("/settings/general")).toBe(false);
  });
});
