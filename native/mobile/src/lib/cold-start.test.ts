import { describe, expect, it } from "vitest";

import {
  assistantIdOfPath,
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
        notificationTarget: null,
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
        notificationTarget: null,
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
        notificationTarget: null,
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
        notificationTarget: null,
        resumeTopic: null,
        lastAssistantId: null,
        now,
      }),
    ).toBe("/");
  });

  it("opens a tapped notification of this server before anything else", () => {
    const input = {
      serverId: "s1",
      notificationTarget: { serverId: "s1", path: "/assistant/a3/t3" },
      explicitPath: "/assistant/a4",
      resumeTopic: {
        serverId: "s1",
        assistantId: "a1",
        topicId: "t1",
        backgroundedAt: now - 1000,
      },
      lastAssistantId: "a2",
      now,
    };
    expect(resolveColdStartPath(input)).toBe("/assistant/a3/t3");
    expect(
      resolveColdStartPath({
        ...input,
        notificationTarget: { serverId: "s2", path: "/assistant/a3/t3" },
      }),
    ).toBe("/assistant/a4");
    expect(
      resolveColdStartPath({
        ...input,
        notificationTarget: null,
        explicitPath: "/",
      }),
    ).toBe("/assistant/a1/t1");
  });

  it("reads the assistant of a chat path", () => {
    expect(assistantIdOfPath("/assistant/a1/t1?m=g1")).toBe("a1");
    expect(assistantIdOfPath("/assistant/a1")).toBe("a1");
    expect(assistantIdOfPath("/")).toBeNull();
    expect(assistantIdOfPath("/settings/files")).toBeNull();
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
