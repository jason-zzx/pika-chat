import { afterEach, assert, expect, it, vi } from "vitest";

import { addLiveGeneration, createLiveGeneration, resetLiveGenerations } from "./generation-registry";
import { createLiveStreamState } from "./generation-stream";
import { requestMcpApproval } from "./mcp-approval";

afterEach(() => {
  vi.useRealTimers();
  resetLiveGenerations();
});

it("expires an unattended call after ten minutes and cleans up independent waits on abort", async () => {
  vi.useFakeTimers();
  const state = createLiveStreamState({ generationId: "g", userId: "u", topicId: "t", assistantMessageId: "a" });
  const live = createLiveGeneration({ state });
  expect(requestMcpApproval("g", {})).toBeUndefined();
  addLiveGeneration(live);
  expect(requestMcpApproval("g", {}, AbortSignal.abort())).toBeUndefined();
  const first = requestMcpApproval("g", { id: 1 });
  assert(first);
  vi.advanceTimersByTime(599_999);
  expect(live.approvals.size).toBe(1);
  const second = requestMcpApproval("g", { id: 1 });
  assert(second);
  vi.advanceTimersByTime(1);
  await expect(first.decision).resolves.toBe("timeout");
  expect([...live.approvals.keys()]).toEqual([second.approvalId]);
  live.controller.abort();
  await expect(second.decision).resolves.toBe("cancelled");
  expect(live.approvals.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
  expect(requestMcpApproval("g", {})).toBeUndefined();
});
