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
    error: "Context size must be a positive number of tokens.",
    raw: " 128000 ",
    parsed: 128000,
  },
  {
    label: "Max output tokens",
    field: "outputTokens" as const,
    error: "Max output must be a positive number of tokens.",
    raw: " 16384 ",
    parsed: 16384,
  },
])("ModelEditorDialog $label", ({ label, field, error, raw, parsed }) => {
  it.each(["128k", "128,000", "1e6", "0", "12.5", ""])(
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

  it("saves a plain integer, ignoring surrounding whitespace", async () => {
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
      target: { value: String(parsed) },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(addMock).toHaveBeenCalledTimes(1));
    expect(addMock.mock.calls[0]?.[1]).toEqual({
      modelId: "custom-model",
      [field]: parsed,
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
