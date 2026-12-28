import { describe, expect, it } from "vitest";

import { computeMemoryBudget } from "./memory-budget";

describe("memory-budget", () => {
  it("reports 0 usage for empty list and <1% for tiny entries", () => {
    expect(computeMemoryBudget([])).toEqual({
      percent: 0,
      percentLabel: "0",
      isFull: false,
    });
    expect(computeMemoryBudget([{ content: "hi" }])).toMatchObject({
      percentLabel: "<1",
      isFull: false,
    });
  });

  it("marks full when appending another entry exceeds 4000 serialized chars", () => {
    const entries = Array.from({ length: 8 }, () => ({
      content: "a".repeat(491),
    }));
    const budget = computeMemoryBudget(entries);
    expect(budget.percent).toBeLessThan(100);
    expect(budget.isFull).toBe(true);
  });
});
