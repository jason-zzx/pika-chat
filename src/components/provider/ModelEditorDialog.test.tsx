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

describe("ModelEditorDialog output modalities", () => {
  beforeEach(() => {
    addMock.mockReset();
    updateMock.mockReset();
  });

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

  it("always sends outputModalities on edit and refreshes them after a catalog reset", async () => {
    updateMock.mockResolvedValue({ ...baseModel, outputModalities: ["text"] });
    renderDialog(baseModel);
    fireEvent.click(screen.getByRole("button", { name: "Reset from catalog" }));
    await waitFor(() =>
      expect(
        within(outputGroup()).getByRole("button", { name: "image" }),
      ).toHaveAttribute("aria-pressed", "false"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateMock).toHaveBeenCalledTimes(2));
    expect(updateMock.mock.calls[1]?.[2]).toMatchObject({
      outputModalities: ["text"],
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
