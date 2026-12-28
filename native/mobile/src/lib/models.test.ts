import { describe, expect, it, vi } from "vitest";

vi.mock("../../modules/pika-webview", () => ({
  default: { getLocale: () => null },
}));

import type { AvailableModel } from "./api";
import {
  buildModelListSheetRequest,
  decodeModelPick,
  encodeModelPick,
  resolvedVendorKey,
} from "./models";

const SAMPLE_MODELS: AvailableModel[] = [
  {
    configId: "cfg-1",
    configName: "OpenAI",
    modelId: "gpt-5",
    provenance: "own",
    contextTokens: 1_000_000,
    inputModalities: ["text", "image"],
    outputModalities: ["text"],
    reasoning: true,
    vendorKey: null,
  },
  {
    configId: "cfg-2",
    configName: "Lab",
    modelId: "claude-sonnet-4",
    provenance: "shared",
    contextTokens: 200_000,
    inputModalities: ["text"],
    outputModalities: ["text", "image"],
    reasoning: false,
    vendorKey: "anthropic",
  },
];

describe("models helper", () => {
  it("resolves vendor keys from stored value or model id", () => {
    expect(resolvedVendorKey("anthropic", "custom")).toBe("anthropic");
    expect(resolvedVendorKey(null, "gpt-5")).toBe("openai");
    expect(resolvedVendorKey("unknown", "deepseek-r1")).toBe("deepseek");
    expect(resolvedVendorKey(null, "my-custom-llm")).toBeNull();
  });

  it("builds grouped ListSheet payload and round-trips model pairs", () => {
    const selected = { providerConfigId: "cfg-1", modelId: "gpt-5" };
    const req = buildModelListSheetRequest(SAMPLE_MODELS, {
      title: "Select model",
      selected,
    });

    expect(req.kind).toBe("models");
    expect(req.allowClear).toBe(true);
    expect(req.selectedValue).toBe(encodeModelPick(selected));
    expect(req.groups).toHaveLength(2);
    expect(req.groups[0]?.heading).toBe("OpenAI");
    expect(req.groups[0]?.items[0]).toMatchObject({
      modelId: "gpt-5",
      vendorKey: "openai",
      contextLabel: "1M",
      hasVision: true,
      reasoning: true,
      generatesImages: false,
    });
    expect(req.groups[1]?.heading).toContain("Lab");
    expect(req.groups[1]?.items[0]).toMatchObject({
      vendorKey: "anthropic",
      contextLabel: null,
      hasVision: false,
      generatesImages: true,
    });

    expect(decodeModelPick(req.groups[0]!.items[0]!.value)).toEqual(selected);
    expect(decodeModelPick(null)).toBeNull();
  });
});
