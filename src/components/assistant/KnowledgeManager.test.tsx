import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { SidebarProvider } from "@/components/ui/sidebar";
import { AccountUserIdContext } from "@/hooks/use-account-user";
import { DEFAULT_FILE_LIMITS, getFileLimits, uploadChatFile, uploadChatFileDirect } from "@/lib/api/files";
import { addKnowledge, listKnowledge, removeKnowledge } from "@/lib/api/knowledge";
import type { UploadedFile } from "@/lib/schemas/file";
import type { KnowledgeDocument } from "@/lib/schemas/knowledge";
import { renderWithIntl } from "@/test-utils/render-with-intl";
import KnowledgeManager from "./KnowledgeManager";

vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/lib/api/knowledge", async (original) => ({
  ...await original<typeof import("@/lib/api/knowledge")>(), listKnowledge: vi.fn(), addKnowledge: vi.fn(), removeKnowledge: vi.fn(),
}));
vi.mock("@/lib/api/files", async (original) => ({
  ...await original<typeof import("@/lib/api/files")>(), getFileLimits: vi.fn(), uploadChatFile: vi.fn(), uploadChatFileDirect: vi.fn(),
}));
beforeEach(() => vi.resetAllMocks());

async function openManager(directUpload = false) {
  vi.mocked(getFileLimits).mockResolvedValue({ ...DEFAULT_FILE_LIMITS, directUpload });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  renderWithIntl(
    <QueryClientProvider client={client}>
      <AccountUserIdContext value="u">
        <SidebarProvider><KnowledgeManager assistantId="a" /></SidebarProvider>
      </AccountUserIdContext>
    </QueryClientProvider>,
  );
  expect(listKnowledge).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Knowledge base" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Upload a document" })).toBeEnabled());
  return screen.getByLabelText("Upload a document", { selector: "input" });
}

const doc: KnowledgeDocument = {
  id: "document", filename: "terms.pdf", createdAt: new Date(), sizeBytes: 3, coverage: "blankPages",
};
const file = new File(["PDF"], doc.filename, { type: "application/pdf" });
const uploaded: UploadedFile = {
  id: "file", url: "/api/files/file", filename: file.name, sizeBytes: file.size, mediaType: file.type,
  extraction: { status: "ok", truncated: false },
};

it.each([false, true])("uses the existing upload path, shows partial coverage and confirms removal (direct: %s)", async (direct) => {
  vi.mocked(listKnowledge).mockResolvedValueOnce([]).mockResolvedValueOnce([doc]).mockResolvedValue([]);
  const upload = Promise.withResolvers<UploadedFile>();
  const parse = Promise.withResolvers<KnowledgeDocument>();
  vi.mocked(direct ? uploadChatFileDirect : uploadChatFile).mockReturnValueOnce(upload.promise);
  vi.mocked(addKnowledge).mockReturnValueOnce(parse.promise);
  const input = await openManager(direct);
  expect(await screen.findByText(/No documents yet/)).toBeVisible();
  fireEvent.change(input, { target: { files: [file] } });
  expect(await screen.findByText("Uploading…")).toBeVisible();
  expect(direct ? uploadChatFileDirect : uploadChatFile).toHaveBeenCalledWith(file);
  expect(direct ? uploadChatFile : uploadChatFileDirect).not.toHaveBeenCalled();
  upload.resolve(uploaded);
  expect(await screen.findByText("Extracting text…")).toBeVisible();
  expect(addKnowledge).toHaveBeenCalledWith("a", { fileId: "file" });
  parse.resolve(doc);
  expect(await screen.findByText(/some pages have no extractable text/)).toBeVisible();
  expect(screen.getByRole("link", { name: "Open original" })).toHaveAttribute("href", "/api/assistants/a/knowledge/document/file");
  fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
  const dialog = await screen.findByRole("dialog", { name: "Remove terms.pdf?" });
  expect(removeKnowledge).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
  expect(await screen.findByText(/Storage is reclaimed/)).toBeVisible();
  expect(removeKnowledge).toHaveBeenCalledWith("a", doc.id);
  expect(screen.getByText(/No documents yet/)).toBeVisible();
});

it("does not show an old empty list when the first load is still pending at upload completion", async () => {
  const first = Promise.withResolvers<KnowledgeDocument[]>();
  vi.mocked(listKnowledge).mockReturnValueOnce(first.promise).mockResolvedValue([doc]);
  vi.mocked(uploadChatFile).mockResolvedValue(uploaded);
  vi.mocked(addKnowledge).mockResolvedValue(doc);
  const input = await openManager();
  fireEvent.change(input, { target: { files: [file] } });
  await waitFor(() => expect(addKnowledge).toHaveBeenCalledOnce());
  first.resolve([]);
  expect(await screen.findByText("Added to knowledge base")).toBeVisible();
  expect(screen.getByText(doc.filename)).toBeVisible();
  expect(screen.queryByText(/No documents yet/)).not.toBeInTheDocument();
});

it("rejects unsupported files locally and refreshes the list on rejection without uploading again", async () => {
  vi.mocked(listKnowledge).mockResolvedValue([]);
  vi.mocked(uploadChatFile).mockResolvedValue(uploaded);
  vi.mocked(addKnowledge).mockRejectedValue({ error: { messageKey: "knowledge.tooLong" } });
  const input = await openManager();
  fireEvent.change(input, { target: { files: [new File(["x"], "photo.png", { type: "image/png" })] } });
  expect(await screen.findByText(/Only text documents/)).toBeVisible();
  expect(uploadChatFile).not.toHaveBeenCalled();
  const calls = vi.mocked(listKnowledge).mock.calls.length;
  fireEvent.change(input, { target: { files: [file] } });
  expect(await screen.findByText(/Split it into smaller files/)).toBeVisible();
  expect(uploadChatFile).toHaveBeenCalledOnce();
  expect(listKnowledge).toHaveBeenCalledTimes(calls + 1);
});
