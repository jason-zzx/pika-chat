import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { addProviderModel, updateProviderModel } from "@/lib/api/provider";
import type { ProviderModel } from "@/lib/schemas/provider";
import { renderWithIntl } from "@/test-utils/render-with-intl";

import { ModelCapabilityIcons } from "./model-capabilities";
import ModelEditorDialog from "./ModelEditorDialog";

vi.mock("@/lib/api/provider", () => ({
  addProviderModel: vi.fn(),
  updateProviderModel: vi.fn(),
}));

const addMock = vi.mocked(addProviderModel);
const updateMock = vi.mocked(updateProviderModel);

const baseModel: ProviderModel = {
  id: "pm-1",
  modelId: "gemini-2.5-flash-image",
  contextTokens: 32000,
  outputTokens: 8000,
  inputModalities: ["text"],
  outputModalities: ["text", "image"],
  reasoning: false,
  reasoningOptions: [],
  vendorKey: null,
  metadataSource: "catalog",
};

function renderDialog(model?: ProviderModel) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return renderWithIntl(
    <QueryClientProvider client={client}>
      <ModelEditorDialog
        open
        onOpenChange={vi.fn()}
        configId="cfg-1"
        model={model}
      />
    </QueryClientProvider>,
  );
}

const outputGroup = () => screen.getByRole("group", { name: "Output modalities" });

beforeEach(() => {
  addMock.mockReset();
  updateMock.mockReset();
});

describe("ModelEditorDialog output modalities", () => {

  it("rejects an empty output selection without submitting", async () => {
    renderDialog(baseModel);
    const group = within(outputGroup());
    fireEvent.click(group.getByRole("button", { name: "text" }));
    fireEvent.click(group.getByRole("button", { name: "image" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("Choose at least one output modality."),
    ).toBeInTheDocument();
    expect(updateMock).not.toHaveBeenCalled();
  });

  it("omits outputModalities on create until the user touches them", async () => {
    addMock.mockResolvedValue(baseModel);
    renderDialog();
    fireEvent.change(screen.getByLabelText("Model ID"), {
      target: { value: "custom-model" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(addMock).toHaveBeenCalledTimes(1));
    expect(addMock.mock.calls[0]?.[1]).toEqual({ modelId: "custom-model" });
  });

  it("sends the chosen outputs on create once touched", async () => {
    addMock.mockResolvedValue(baseModel);
    renderDialog();
    fireEvent.change(screen.getByLabelText("Model ID"), {
      target: { value: "custom-image" },
    });
    const group = within(outputGroup());
    fireEvent.click(group.getByRole("button", { name: "image" }));
    fireEvent.click(group.getByRole("button", { name: "text" }));
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(addMock).toHaveBeenCalledTimes(1));
    expect(addMock.mock.calls[0]?.[1]).toMatchObject({
      outputModalities: ["image"],
    });
  });

  it("refreshes fields after a catalog reset and sends them on save", async () => {
    updateMock.mockResolvedValue({
      ...baseModel,
      outputModalities: ["text"],
      outputTokens: 16384,
    });
    renderDialog(baseModel);
    fireEvent.click(screen.getByRole("button", { name: "Reset from catalog" }));
    await waitFor(() => {
      expect(
        within(outputGroup()).getByRole("button", { name: "image" }),
      ).toHaveAttribute("aria-pressed", "false");
      expect(screen.getByLabelText("Max output tokens")).toHaveValue("16384");
    });

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(2));
    expect(updateMock.mock.calls[1]?.[2]).toMatchObject({
      outputModalities: ["text"],
      outputTokens: 16384,
    });
  });
});

describe.each([
  {
    label: "Context tokens",
    field: "contextTokens" as const,
    error:
      "Context size must be a positive number of tokens, e.g. 128000, 128k or 1m.",
  },
  {
    label: "Max output tokens",
    field: "outputTokens" as const,
    error:
      "Max output must be a positive number of tokens, e.g. 8192, 8k or 1m.",
  },
])("ModelEditorDialog $label", ({ label, field, error }) => {
  it.each(["1e6", "0", "0k", "12.5", "1.2345k", "k", "128kb", ""])(
    "rejects %j without submitting",
    async (value) => {
      renderDialog(baseModel);
      fireEvent.change(screen.getByLabelText(label), {
        target: { value },
      });
      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      expect(await screen.findByText(error)).toBeInTheDocument();
      expect(updateMock).not.toHaveBeenCalled();
    },
  );

  it.each([
    [" 16384 ", 16384],
    ["128,000", 128_000],
    ["128，000", 128_000],
    ["1 048 576", 1_048_576],
    ["128k", 128_000],
    ["128K", 128_000],
    ["1.1k", 1100],
    ["1.5M", 1_500_000],
  ])("saves %j as %i", async (raw, parsed) => {
    updateMock.mockResolvedValue(baseModel);
    renderDialog(baseModel);
    fireEvent.change(screen.getByLabelText(label), {
      target: { value: raw },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(1));
    expect(updateMock.mock.calls[0]?.[2]).toMatchObject({
      contextTokens: baseModel.contextTokens,
      outputTokens: baseModel.outputTokens,
      [field]: parsed,
    });
  });

  it("sends the field on create once touched", async () => {
    addMock.mockResolvedValue(baseModel);
    renderDialog();
    fireEvent.change(screen.getByLabelText("Model ID"), {
      target: { value: "custom-model" },
    });
    fireEvent.change(screen.getByLabelText(label), {
      target: { value: "200k" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(addMock).toHaveBeenCalledTimes(1));
    expect(addMock.mock.calls[0]?.[1]).toEqual({
      modelId: "custom-model",
      [field]: 200_000,
    });
  });
});

describe("ModelCapabilityIcons", () => {
  it("shows the image-output icon only for image-only models", () => {
    const { rerender } = renderWithIntl(
      <ModelCapabilityIcons model={{ ...baseModel, outputModalities: ["image"] }} />,
    );
    expect(screen.getByLabelText("image output")).toBeInTheDocument();
    rerender(<ModelCapabilityIcons model={baseModel} />);
    expect(screen.queryByLabelText("image output")).toBeNull();
  });
});
