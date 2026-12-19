import type { ModelMessage, ToolResultPart } from "ai";
import { expect, it } from "vitest";

import { privateDefinitions } from "@/lib/ai/private-tools";
import { extensionBudget } from "./tool-budget";

it("charges a discovered definition once and reconciles each net addition instead of re-billing earlier messages", () => {
  const budget = extensionBudget(10_000);
  const initial: ModelMessage[] = [{ role: "user", content: "precharged" }];
  budget.prepare(initial);
  const before = budget.remaining;
  const schema = { description: "definition", parameters: { type: "object" } };
  expect(budget.reserveDefinition("alias", schema)).toBe(true);
  const after = budget.remaining;
  expect(after).toBeLessThan(before);
  expect(budget.reserveDefinition("alias", schema)).toBe(true);
  expect(budget.remaining).toBe(after);
  const value = { body: "X".repeat(1000) };
  expect(budget.spend(value)).toBe(true);
  const delta: ModelMessage[] = [
    { role: "assistant", content: [
      { type: "text", text: "intermediate" },
      { type: "tool-call", toolCallId: "id", toolName: "alias", input: { repo: "example" } },
    ] },
    { role: "tool", content: [
      { type: "tool-result", toolCallId: "id", toolName: "alias", output: { type: "json", value } },
    ] },
  ];
  const step = budget.prepare([...initial, ...delta]);
  expect(step.forceAnswer).toBe(false);
  expect(budget.remaining).toBe(after - JSON.stringify(delta).length);
  budget.prepare([...step.messages, ...delta]);
  expect(budget.remaining).toBe(after - 2 * JSON.stringify(delta).length);
});

it("charges the initial instructions and definitions together or not at all", async () => {
  const budget = extensionBudget(4_000);
  const before = budget.remaining;
  const tools = { searchHistory: privateDefinitions.searchHistory };
  expect(await budget.includeInitial(100, {
    ...tools, readHistory: { ...privateDefinitions.readHistory, description: "x".repeat(before) },
  })).toBe(false);
  expect(budget.remaining).toBe(before);
  expect(await budget.includeInitial(100, tools)).toBe(true);
  const after = budget.remaining;
  expect(after).toBeLessThan(before - 100);
  expect(budget.reserveDefinition("searchHistory", {})).toBe(true);
  expect(budget.remaining).toBe(after);
});

it("declines oversized reservations without spending the balance or blocking smaller calls", () => {
  const budget = extensionBudget(2000);
  budget.prepare([]);
  const before = budget.remaining;
  const oversized = "x".repeat(2000);
  expect(budget.reserveDefinition("alias", oversized)).toBe(false);
  expect(budget.spend(oversized)).toBe(false);
  expect(budget.remaining).toBe(before);
  expect(budget.prepare([]).forceAnswer).toBe(false);
  expect(budget.reserveDefinition("alias", {})).toBe(true);
  expect(budget.remaining).toBeLessThan(before);
  expect(budget.spend({ status: "success" })).toBe(true);
});

it("forces an answer when settlement leaves exactly the status reserve", () => {
  const added: ModelMessage[] = [{ role: "assistant", content: "intermediate" }];
  const budget = extensionBudget(1024 + JSON.stringify(added).length);
  budget.prepare([]);
  expect(budget.prepare(added).forceAnswer).toBe(true);
});

it("forces an answer on an overflowing step even if omitting the result restores headroom", () => {
  const budget = extensionBudget(2000);
  budget.prepare([]);
  const call = { toolName: "loadSkill", toolCallId: "load" };
  const step = budget.prepare([
    { role: "assistant", content: [{ type: "tool-call", ...call, input: {} }] },
    { role: "tool", content: [{ type: "tool-result", ...call, output: { type: "text", value: "x".repeat(2000) } }] },
  ]);
  expect(step.forceAnswer).toBe(true);
  expect(budget.remaining).toBeGreaterThan(0);
  expect(budget.prepare(step.messages).forceAnswer).toBe(false);
});

it("keeps signed thinking, complete arguments and the write receipt pair even when the remaining step alone exceeds the estimate", () => {
  const budget = extensionBudget(2000);
  const initial: ModelMessage[] = [{ role: "user", content: "precharged" }];
  budget.prepare(initial);
  const write = { toolName: "changeMemory", toolCallId: "write" };
  const read = { toolName: "readSkillResource", toolCallId: "read" };
  const assistant: ModelMessage = {
    role: "assistant", providerOptions: { other: { keep: true } }, content: [
      { type: "reasoning", text: "thinking", providerOptions: { anthropic: { signature: "signed" } } },
      { type: "text", text: "intermediate" },
      { type: "tool-call", ...write, input: { action: "add", content: "x".repeat(400) } },
      { type: "tool-call", ...read, input: { path: "y".repeat(3000) } },
    ],
  };
  const receipt: ToolResultPart = { type: "tool-result", ...write,
    output: privateDefinitions.changeMemory.toModelOutput({ output: { status: "changed" } }) };
  const resource: ToolResultPart = { type: "tool-result", ...read, providerOptions: { other: { id: "source" } },
    output: { type: "text", value: "z".repeat(5000), providerOptions: { other: { id: "content" } } } };
  const results: ModelMessage = { role: "tool", content: [receipt, resource], providerOptions: { other: { keep: true } } };
  const step = budget.prepare(structuredClone([...initial, assistant, results]));
  expect(step.forceAnswer).toBe(true);
  expect(budget.remaining).toBe(0);
  expect(step.messages).toEqual([...initial, assistant, { ...results, content: [receipt, {
    ...resource, output: { ...resource.output, value: '{"status":"budget","truncated":true}' },
  }] }]);
});
