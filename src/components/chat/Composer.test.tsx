import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SharedTooltipHost, TooltipProvider } from "@/components/ui/tooltip";

import { AccountUserIdContext } from "@/hooks/use-account-user";
import { listMcpGrants, listMcpServers, setMcpGrants } from "@/lib/api/mcp";
import { listAvailableModels } from "@/lib/api/provider";
import { listSearchProviders } from "@/lib/api/search-provider";
import { listAssistantSkills } from "@/lib/api/skills";
import type { McpServer } from "@/lib/schemas/mcp";
import {
  defaultModelMetadata,
  type AvailableModel,
} from "@/lib/schemas/provider";
import { renderWithIntl } from "@/test-utils/render-with-intl";
import {
  useComposerStore,
  type ComposerImageParams,
  type StagedAttachment,
} from "@/stores/composer-store";

import Composer from "./Composer";
import type { AssistantToolToggle } from "./SearchModePicker";
import type { SkillMenu } from "./SkillPicker";
import type { SlashCommands } from "./use-slash-menu";

vi.mock("@/lib/api/skills", () => ({ listAssistantSkills: vi.fn() }));
vi.mock("@/lib/api/mcp", () => ({
  listMcpServers: vi.fn().mockResolvedValue([]),
  listMcpGrants: vi.fn().mockResolvedValue([]),
  setMcpGrants: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/api/provider", () => ({
  listAvailableModels: vi.fn(),
}));

vi.mock("@/lib/api/search-provider", () => ({
  listSearchProviders: vi.fn().mockResolvedValue({ providers: [] }),
  upsertSearchProvider: vi.fn(),
  deleteSearchProvider: vi.fn(),
  reorderSearchProviders: vi.fn(),
}));

const llama: AvailableModel = {
  configId: "cfg",
  configName: "my-keys",
  modelId: "local-llama",
  provenance: "own",
  ownerName: null,
  ...defaultModelMetadata(),
};

function renderComposer(options?: SlashCommands & {
  inFlight?: boolean;
  locked?: boolean;
  canSend?: boolean;
  draft?: string;
  locale?: "en" | "zh-CN";
  models?: AvailableModel[];
  model?: { configId: string; modelId: string };
  showAssistantPicker?: boolean;
  reasoningEffort?: string | null;
  chatMap?: boolean;
  attachments?: StagedAttachment[];
  imageParams?: ComposerImageParams;
  memory?: AssistantToolToggle;
  knowledge?: AssistantToolToggle;
  skills?: SkillMenu;
  mcp?: { assistantId: string };
}) {
  vi.mocked(listAvailableModels).mockResolvedValue(options?.models ?? []);
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const onSend = vi.fn();
  const onStop = vi.fn();
  const onReasoningEffortChange = vi.fn();
  const onOpenChatMap = vi.fn();
  const onNewTopic = options?.onNewTopic ?? vi.fn();
  const onAddFiles = vi.fn();
  const onRemoveAttachment = vi.fn();
  const onRetryAttachment = vi.fn();
  const onImageParamsChange = vi.fn();
  useComposerStore.setState({
    drafts: { "topic:test": options?.draft ?? "hello" },
  });
  renderWithIntl(
    <QueryClientProvider client={client}>
      <TooltipProvider delay={0}>
        <AccountUserIdContext.Provider value={options?.skills || options?.mcp ? "member" : null}>
          <Composer
            draftKey="topic:test"
            model={options?.model ?? { configId: "cfg", modelId: "local-llama" }}
            onModelChange={() => undefined}
            onAssistantChange={() => undefined}
            showAssistantPicker={options?.showAssistantPicker ?? false}
            memory={options?.memory}
            knowledge={options?.knowledge}
            skills={options?.skills}
            mcp={options?.mcp}
            inFlight={options?.inFlight ?? false}
            locked={options?.locked ?? false}
            canSend={options?.canSend ?? true}
            onSend={onSend}
            onStop={onStop}
            reasoningEffort={options?.reasoningEffort ?? null}
            onReasoningEffortChange={onReasoningEffortChange}
            onOpenChatMap={options?.chatMap === false ? undefined : onOpenChatMap}
            onNewTopic={onNewTopic}
            onCompress={options?.onCompress}
            compressDisabled={options?.compressDisabled}
            compressHint={options?.compressHint}
            attachments={options?.attachments}
            onAddFiles={onAddFiles}
            onRemoveAttachment={onRemoveAttachment}
            onRetryAttachment={onRetryAttachment}
            imageParams={options?.imageParams}
            onImageParamsChange={onImageParamsChange}
          />
        </AccountUserIdContext.Provider>
        <SharedTooltipHost />
      </TooltipProvider>
    </QueryClientProvider>,
    { locale: options?.locale },
  );
  return {
    onSend,
    onNewTopic,
    onStop,
    onReasoningEffortChange,
    onOpenChatMap,
    onAddFiles,
    onRemoveAttachment,
    onRetryAttachment,
    onImageParamsChange,
  };
}

function stagedAttachment(
  overrides: Partial<StagedAttachment> = {},
): StagedAttachment {
  const filename = overrides.filename ?? "notes.txt";
  const mediaType = overrides.mediaType ?? "text/plain";
  return {
    id: "att-1",
    file: new File(["contents"], filename, { type: mediaType }),
    filename,
    mediaType,
    sizeBytes: 2048,
    status: "ready",
    ...overrides,
  };
}

function typePrefix(input: HTMLElement, prefix: string, rest = "") {
  let typed = "";
  for (const data of prefix) {
    typed += data;
    fireEvent.input(input, {
      inputType: "insertText", data,
      target: { value: typed + rest, selectionStart: typed.length, selectionEnd: typed.length },
    });
  }
}

const originalMatchMedia = window.matchMedia;

describe("Composer", () => {
  beforeEach(() => {
    useComposerStore.getState().setSearchMode("off");
    vi.mocked(listSearchProviders).mockResolvedValue({ providers: [] });
    vi.mocked(listMcpServers).mockResolvedValue([]);
    vi.mocked(listMcpGrants).mockResolvedValue([]);
    vi.mocked(setMcpGrants).mockClear();
    vi.mocked(listAssistantSkills).mockReset();
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    delete window.pikaNative;
  });

  it("sends with the in-box control and Enter on desktop, and ignores Shift+Enter or IME composition Enter", () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: false });
    const { onSend } = renderComposer();

    const textarea = screen.getByRole("textbox", { name: "Message" });

    fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true });
    expect(onSend).not.toHaveBeenCalled();

    fireEvent.keyDown(textarea, { key: "Enter", isComposing: true });
    expect(onSend).not.toHaveBeenCalled();

    // Safari's IME-confirming Enter: not composing, but keyCode 229.
    fireEvent.keyDown(textarea, { key: "Enter", keyCode: 229 });
    expect(onSend).not.toHaveBeenCalled();

    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSend).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenCalledTimes(2);
  });

  it("leaves Enter as a newline on mobile browsers and submits only via the Send button", () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true });
    const { onSend } = renderComposer();

    const textarea = screen.getByRole("textbox", { name: "Message" });

    // fireEvent.keyDown returns true when preventDefault() was NOT called.
    const notPrevented = fireEvent.keyDown(textarea, { key: "Enter" });
    expect(notPrevented).toBe(true);
    expect(onSend).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("keeps Enter-to-send in the desktop shell and Enter-newline in the Android mobile shell", () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true });
    window.pikaNative = {
      serverName: "Work",
      notify: vi.fn(),
      showServerMenu: vi.fn(),
      openServers: vi.fn(),
      desktop: {
        platform: "linux",
        getSettings: vi.fn(),
        setCloseAction: vi.fn(),
        setHotkey: vi.fn(),
        getStorageUsage: vi.fn(),
        clearStorage: vi.fn(),
        openLocalDataFolder: vi.fn(),
        checkForUpdates: vi.fn(),
        openDevTools: vi.fn(),
        openDesktopLog: vi.fn(),
        setDeveloperMode: vi.fn(),
      },
    };
    const { onSend } = renderComposer();
    const textarea = screen.getByRole("textbox", { name: "Message" });
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSend).toHaveBeenCalledTimes(1);

    // Switch to Android native shell (no `desktop` capability) even with a fine pointer.
    window.matchMedia = vi.fn().mockReturnValue({ matches: false });
    window.pikaNative = {
      serverName: "Work",
      notify: vi.fn(),
      showServerMenu: vi.fn(),
      openServers: vi.fn(),
    };
    expect(fireEvent.keyDown(textarea, { key: "Enter" })).toBe(true);
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it("replaces send with stop while a turn is in flight", () => {
    const { onStop } = renderComposer({ inFlight: true, canSend: false });

    expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("keeps the composer editable while a turn is in flight but not locked", async () => {
    const { onSend } = renderComposer({
      inFlight: true,
      canSend: true,
      models: [llama],
    });

    const textarea = screen.getByRole("textbox", { name: "Message" });
    expect(textarea).toBeEnabled();
    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "local-llama" })).toBeEnabled(),
    );
    expect(screen.getByRole("button", { name: "Attach files" })).toBeEnabled();
    expect(
      screen.getByRole("button", { name: "Tools" }),
    ).toBeEnabled();
    fireEvent.keyDown(textarea, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
  });

  it("disables the composer controls while it is locked", async () => {
    renderComposer({
      inFlight: true,
      locked: true,
      canSend: false,
      models: [llama],
    });

    expect(screen.getByRole("textbox", { name: "Message" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Attach files" })).toBeDisabled();
    expect(
      screen.getByRole("button", { name: "Tools" }),
    ).toBeDisabled();
    // The trigger is named after the model only once the list has loaded, so
    // this is the lock, not the pending model query, keeping it disabled.
    expect(
      await screen.findByRole("button", { name: "local-llama" }),
    ).toBeDisabled();
  });

  it("keeps the model picker on the send row inside the composer box", () => {
    renderComposer();

    const send = screen.getByRole("button", { name: "Send" });
    const box = send.closest(".rounded-2xl");
    expect(box).toBeInstanceOf(HTMLElement);
    if (!(box instanceof HTMLElement)) {
      return;
    }
    expect(
      within(box).getByRole("button", { name: "Select a model" }),
    ).toBeInTheDocument();
  });

  it("matches the composer shell fill while a turn is in flight", () => {
    renderComposer({ inFlight: true, locked: true, canSend: false });

    const textarea = screen.getByRole("textbox", { name: "Message" });
    expect(textarea).toHaveClass("disabled:bg-transparent");
    expect(textarea).toHaveClass("dark:disabled:bg-transparent");
    const stop = screen.getByRole("button", { name: "Stop" });
    const box = stop.closest(".rounded-2xl");
    expect(box).toBeInstanceOf(HTMLElement);
    if (!(box instanceof HTMLElement)) {
      return;
    }
    expect(
      within(box).getByRole("button", { name: "Select a model" }),
    ).toBeInTheDocument();
  });

  it("does not draw a split line above the composer box", () => {
    renderComposer();
    const send = screen.getByRole("button", { name: "Send" });
    const form = send.closest("form");
    expect(form).toBeInstanceOf(HTMLFormElement);
    if (!(form instanceof HTMLFormElement)) {
      return;
    }
    expect(form.className).not.toMatch(/border-t/);
  });

  it.each([false, true])("keeps memory independent of web search without providers (temporary: %s)", async (temporary) => {
    const onChange = vi.fn();
    const { onSend } = renderComposer({ memory: { enabled: true, temporary, onChange } });
    fireEvent.click(screen.getByRole("button", { name: "Tools" }));
    const toggle = await screen.findByRole("switch", { name: "Memory" });
    expect(toggle).toHaveAttribute("aria-checked", String(!temporary));
    fireEvent.click(toggle);
    if (temporary) {
      expect(onChange).not.toHaveBeenCalled();
      expect(screen.getByText("Unavailable in temporary chats.")).toBeInTheDocument();
    } else {
      expect(onChange.mock.calls[0]?.[0]).toBe(false);
      // A server save hasn't been acknowledged yet. Do not flip optimistically.
      expect(toggle).toHaveAttribute("aria-checked", "true");
    }
    expect(onSend).not.toHaveBeenCalled();
    expect(useComposerStore.getState().searchMode).toBe("off");
  });

  it.each([false, true])("allows knowledge alone, including in an otherwise private temporary chat (%s)", async (temporary) => {
    const onChange = vi.fn();
    const { onSend } = renderComposer({
      memory: { enabled: false, temporary }, knowledge: { enabled: false, temporary, onChange },
    });
    fireEvent.click(screen.getByRole("button", { name: "Tools" }));
    const toggle = await screen.findByRole("switch", { name: "Knowledge base" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("switch", { name: "Memory" })).toHaveAttribute("aria-disabled", "true");
    if (temporary) expect(screen.getByText("Allow access only in this temporary chat.")).toBeVisible();
    fireEvent.click(toggle);
    expect(onChange.mock.calls[0]?.[0]).toBe(true);
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(onSend).not.toHaveBeenCalled();
    expect(useComposerStore.getState().searchMode).toBe("off");
  });

  it.each([false, true])("lights Tools for knowledge granted to a temporary chat, not for the defaults (%s)", (temporary) => {
    renderComposer({ memory: { enabled: true, temporary }, knowledge: { enabled: true, temporary } });
    expect(screen.getByRole("button", { name: "Tools" }).classList.contains("border-primary/40")).toBe(temporary);
  });

  it("keeps only automatic switches in Tools, independently of the removable one-turn choice", async () => {
    const onSelect = vi.fn();
    const onToggle = vi.fn();
    const selected = { id: "x", name: "Weekly" };
    vi.mocked(listAssistantSkills).mockResolvedValue([
      { ...selected, enabled: true, description: "For updates" },
      { id: "y", enabled: false, name: "Review", description: "For reviews" },
    ]);
    const { onSend } = renderComposer({ draft: "x", skills: { assistantId: "a1", onSelect, onToggle, selected } });
    const input = screen.getByRole("textbox", { name: "Message" });
    fireEvent.keyDown(input, { key: "Backspace" });
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.keyDown(input, { key: "Backspace", repeat: true });
    fireEvent.keyDown(input, { key: "Backspace", isComposing: true });
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Backspace" });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith();
    onSelect.mockClear();
    const clear = screen.getByRole("button", { name: "Clear Weekly and use auto" });
    const trigger = screen.getByRole("button", { name: "Tools" });
    await vi.waitFor(() => expect(trigger).toHaveClass("border-primary/40"));
    fireEvent.click(trigger);
    const openSkills = await screen.findByRole("button", { name: /^Skills/ });
    expect(openSkills).toHaveTextContent("1 enabled");
    fireEvent.click(openSkills);
    const review = await screen.findByRole("switch", { name: "Allow automatic use of Review" });
    expect(listAssistantSkills).toHaveBeenCalledWith("a1", expect.any(AbortSignal));
    expect(screen.getByText("For reviews")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Choose automatically|Use Weekly|Use Review/ })).toBeNull();
    fireEvent.click(screen.getByText("Weekly"));
    fireEvent.click(review);
    expect(onToggle).toHaveBeenCalledWith({ skillId: "y", enabled: true });
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(clear);
    expect(onSelect).toHaveBeenLastCalledWith();
    expect(onSend).not.toHaveBeenCalled();
  });

  it("opens for a leading trigger but not a restored draft, pasted command, path or deletion", () => {
    const { onSend, onNewTopic } = renderComposer({ draft: "/new" });
    const input = screen.getByRole("textbox", { name: "Message" });
    expect(input).toHaveAttribute("placeholder", "Type a message, or press / to open the menu");
    expect(screen.queryByRole("listbox")).toBeNull();
    for (const value of ["km/h", "请/翻译", " /", "\n/", "line\n、", "//", "/、", "/new ", "/etc/nginx"]) {
      typePrefix(input, value);
      expect(screen.queryByRole("listbox")).toBeNull();
    }
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toHaveValue("/etc/nginx");
    fireEvent.paste(input, { clipboardData: { files: [] } });
    fireEvent.input(input, { inputType: "insertFromPaste", target: { value: "/new" } });
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toHaveValue("/new");
    fireEvent.input(input, { inputType: "deleteContentBackward", target: { value: "/" } });
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.paste(input, { clipboardData: { files: [] } });
    fireEvent.input(input, { inputType: "insertFromPaste", target: { value: "/" } });
    expect(screen.getByRole("listbox")).toBeVisible();
    fireEvent.keyDown(input, { key: "Escape" });
    typePrefix(input, "、new");
    expect(screen.getByRole("listbox")).toBeVisible();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toHaveValue("、new");
    expect(onSend).toHaveBeenCalledTimes(3);
    expect(onNewTopic).not.toHaveBeenCalled();
  });

  it("restores matches after undoing or correcting a typo but sends unmatched text normally", () => {
    const onCompress = vi.fn();
    const { onSend } = renderComposer({ draft: "", onCompress });
    const input = screen.getByRole("textbox", { name: "Message" });
    typePrefix(input, "/cx");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input).not.toHaveAttribute("aria-controls");
    fireEvent.input(input, { inputType: "historyUndo", target: { value: "/c" } });
    expect(screen.getByRole("option")).toHaveTextContent("/compact");
    fireEvent.input(input, { inputType: "historyRedo", target: { value: "/cx" } });
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.input(input, { inputType: "deleteContentBackward", target: { value: "/c" } });
    expect(screen.getByRole("option")).toHaveTextContent("/compact");
    fireEvent.input(input, { inputType: "insertText", target: { value: "/compact" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onCompress).toHaveBeenCalledOnce();
    expect(input).toHaveValue("");
    expect(onSend).not.toHaveBeenCalled();
    typePrefix(input, "/cx");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSend).toHaveBeenCalledOnce();
    expect(input).toHaveValue("/cx");

    typePrefix(input, "/cx");
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.input(input, { inputType: "deleteContentBackward", target: { value: "/c" } });
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("orders enabled skills first, navigates by keyboard and allows tapping a disabled-for-auto replacement", async () => {
    const onSelect = vi.fn();
    const onToggle = vi.fn();
    const rest = "Original / message\nwith a second line";
    vi.mocked(listAssistantSkills).mockResolvedValue([
      { id: "y", name: "Review", enabled: false, description: "Check the report" },
      { id: "x", name: "Weekly", enabled: true, description: "For updates" },
    ]);
    const { onSend, onNewTopic } = renderComposer({ draft: rest, skills: { assistantId: "a1", onSelect, onToggle } });
    const input = screen.getByRole("textbox", { name: "Message" });
    input.focus();
    typePrefix(input, "/", rest);
    const commands = screen.getByRole("group", { name: "Commands" });
    expect(within(commands).getByRole("option")).toHaveTextContent("/new");
    const group = await screen.findByRole("group", { name: "Skills" });
    const [first, second, builtIn] = within(group).getAllByRole("option");
    expect(first).toHaveTextContent("Weekly");
    expect(second).toHaveTextContent("Review");
    expect(builtIn).toHaveTextContent("skill-creator");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    // Scrolling the active row into view can move a different row under a stationary mouse.
    fireEvent.mouseEnter(within(commands).getByRole("option"));
    expect(builtIn).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(first).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelect).toHaveBeenLastCalledWith({ id: "x", name: "Weekly" });
    expect(input).toHaveValue(rest);
    expect(screen.queryByRole("listbox")).toBeNull();

    typePrefix(input, "、vIe", rest);
    expect(screen.queryByRole("status")).toBeNull(); // Cached skills are refreshing.
    const review = screen.getByRole("option", { name: /Review/ });
    expect(review).toBeEnabled();
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(fireEvent.pointerDown(review, { pointerType: "touch" })).toBe(false);
    expect(fireEvent.mouseDown(review)).toBe(false);
    fireEvent.click(review);
    expect(input).toHaveFocus();
    expect(input).toHaveValue(rest);
    expect(onSelect).toHaveBeenLastCalledWith({ id: "y", name: "Review" });
    typePrefix(input, "/skill-c", rest);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelect).toHaveBeenLastCalledWith({ id: "builtin:skill-creator", name: "skill-creator" });
    typePrefix(input, "/updates", rest); // Description is not a match.
    await vi.waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(onToggle).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    expect(onNewTopic).not.toHaveBeenCalled();
  });

  it("filters live during IME input, leaves candidate keys alone and requires a fresh Enter to send", async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof listAssistantSkills>>>();
    vi.mocked(listAssistantSkills).mockReturnValue(pending.promise);
    const onSelect = vi.fn();
    const { onSend, onNewTopic } = renderComposer({ draft: "", locale: "zh-CN", skills: { assistantId: "a1", onSelect } });
    const input = screen.getByPlaceholderText("输入消息，按 / 打开菜单");
    typePrefix(input, "/翻译");
    expect(screen.getByRole("status")).toHaveTextContent("正在加载…");
    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
    expect(input).toHaveValue("/翻译");
    pending.resolve([
      { id: "x", name: "翻译中文", enabled: false, description: "中文" },
      { id: "y", name: "翻译英文", enabled: false, description: "英文" },
    ]);
    await screen.findByRole("group", { name: "技能" });
    fireEvent.compositionStart(input);
    for (const key of ["ArrowDown", "Enter", "Escape"]) {
      expect(fireEvent.keyDown(input, { key, isComposing: true })).toBe(true);
    }
    expect(screen.getByRole("option", { selected: true })).toHaveTextContent("翻译中文");
    fireEvent.input(input, { target: { value: "/翻译ying" }, inputType: "insertCompositionText", isComposing: true });
    expect(screen.queryByRole("listbox")).toBeNull();
    fireEvent.input(input, { target: { value: "/翻译英" }, inputType: "insertCompositionText", isComposing: true });
    expect(screen.getByRole("option")).toHaveTextContent("翻译英文");
    fireEvent.compositionEnd(input, { data: "英" });
    fireEvent.input(input, { inputType: "insertFromComposition", target: { value: "/翻译英文" } });
    expect(screen.getByRole("option")).toHaveTextContent("翻译英文");
    expect(fireEvent.keyDown(input, { key: "Enter", keyCode: 229 })).toBe(true);
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ id: "y", name: "翻译英文" });
    expect(input).toHaveValue("");
    expect(fireEvent.keyDown(input, { key: "Enter", repeat: true })).toBe(false);
    expect(onNewTopic).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSend).toHaveBeenCalledOnce();
  });

  it.each([
    { caret: 1, rest: "" },
    { caret: 1, rest: "请处理这段文字" },
    { caret: 3, rest: "请处理这段文字" },
    { caret: 6, rest: "请处理这段文字" },
  ])("keeps the query with the IME caret at $caret in /fj yi before '$rest'", async ({ caret, rest }) => {
    vi.mocked(listAssistantSkills).mockResolvedValue([
      { id: "y", name: "翻译", enabled: false, description: "Translate" },
    ]);
    const onSelect = vi.fn();
    const { onSend } = renderComposer({ draft: rest, skills: { assistantId: "a1", onSelect } });
    const input = screen.getByRole("textbox", { name: "Message" });
    typePrefix(input, "/", rest);
    fireEvent.compositionStart(input);
    for (const prefix of ["/f", "/fj", "/fj y", "/fj yi"]) {
      const position = Math.min(caret, prefix.length);
      fireEvent.input(input, {
        target: { value: prefix + rest, selectionStart: position, selectionEnd: position },
        inputType: "insertCompositionText", isComposing: true,
      });
    }
    fireEvent.input(input, {
      target: { value: "/翻译" + rest, selectionStart: 3, selectionEnd: 3 },
      inputType: "insertCompositionText", isComposing: true,
    });
    fireEvent.compositionEnd(input, { data: "翻译" });
    fireEvent.click(await screen.findByRole("option", { name: "翻译" }));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ id: "y", name: "翻译" });
    expect(input).toHaveValue(rest);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("keeps a query through IME spaces and sends after a tap even without compositionend", async () => {
    const pending = Promise.withResolvers<Awaited<ReturnType<typeof listAssistantSkills>>>();
    vi.mocked(listAssistantSkills).mockReturnValue(pending.promise);
    const onSelect = vi.fn();
    const { onSend } = renderComposer({ draft: "", skills: { assistantId: "a1", onSelect } });
    const input = screen.getByRole("textbox", { name: "Message" });
    typePrefix(input, "/");
    fireEvent.compositionStart(input);
    fireEvent.input(input, { target: { value: "/fan" }, inputType: "insertCompositionText", isComposing: true });
    pending.resolve([{ id: "y", name: "翻译", enabled: false, description: "Translate" }]);
    await vi.waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    fireEvent.input(input, { target: { value: "/fan yi" }, inputType: "insertCompositionText", isComposing: true });
    expect(input).toHaveValue("/fan yi");
    fireEvent.input(input, { target: { value: "/翻译" }, inputType: "insertCompositionText", isComposing: true });
    fireEvent.click(screen.getByRole("option", { name: "翻译" }));
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({ id: "y", name: "翻译" });
    expect(input).toHaveValue("");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSend).toHaveBeenCalledOnce();
  });

  it("sends the replacement text instead of running /new when IME input replaces the trigger", () => {
    const { onSend, onNewTopic } = renderComposer({ draft: "" });
    const input = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
    typePrefix(input, "/");
    expect(screen.getByRole("option")).toHaveTextContent("/new");
    input.select();
    fireEvent.compositionStart(input);
    fireEvent.input(input, { target: { value: "你" }, inputType: "insertCompositionText", isComposing: true });
    fireEvent.compositionEnd(input, { data: "你" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onNewTopic).not.toHaveBeenCalled();
    expect(onSend).toHaveBeenCalledOnce();
    expect(input).toHaveValue("你");
  });

  it("closes the menu when IME input moves into the text after the query", async () => {
    const rest = "Review notes";
    // A stale tail length would treat the initial R as the query and keep Review selectable.
    vi.mocked(listAssistantSkills).mockResolvedValue([
      { id: "y", name: "Review", enabled: false, description: "Check the report" },
    ]);
    renderComposer({ draft: rest, skills: { assistantId: "a1", onSelect: vi.fn() } });
    const input = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
    typePrefix(input, "/", rest);
    expect(await screen.findByRole("option", { name: "Review" })).toBeVisible();
    input.setSelectionRange(input.value.length, input.value.length);
    fireEvent.compositionStart(input);
    fireEvent.input(input, { target: { value: "/Review notesn" }, inputType: "insertCompositionText", isComposing: true });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(input).toHaveValue("/Review notesn");
  });

  it("removes /new from the old draft before navigating, with no compression command on an empty topic", () => {
    const onNewTopic = vi.fn(() => useComposerStore.getState().drafts["topic:test"]);
    const { onSend } = renderComposer({ draft: "", onNewTopic });
    const input = screen.getByRole("textbox", { name: "Message" });
    typePrefix(input, "/");
    expect(screen.getByRole("option")).toHaveTextContent("/new");
    fireEvent.input(input, { inputType: "insertText", target: { value: "/new" } });
    expect(onNewTopic).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onNewTopic).toHaveLastReturnedWith("");
    expect(localStorage.getItem("pika.draft:topic:test")).toBeNull();
    expect(input).toHaveValue("");
    expect(onSend).not.toHaveBeenCalled();
    expect(listAssistantSkills).not.toHaveBeenCalled();
  });

  it("replaces the toolbar button with /compact and removes just the prefix before opening confirmation", () => {
    const onCompress = vi.fn(() => useComposerStore.getState().drafts["topic:test"]);
    const { onSend } = renderComposer({ draft: "keep this", onCompress });
    const input = screen.getByRole("textbox", { name: "Message" });
    expect(screen.queryByRole("button", { name: "Compress context" })).toBeNull();
    typePrefix(input, "、compact", "keep this");
    expect(onCompress).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("option", { name: "/compact", description: "Compress context" }));
    expect(onCompress).toHaveLastReturnedWith("keep this");
    expect(input).toHaveValue("keep this");
    expect(onSend).not.toHaveBeenCalled();
  });

  it.each([undefined, "This assistant uses a fixed number of recent messages instead of a summary."])(
    "does not send or execute when only disabled /compact matches (hint: %s)", (compressHint) => {
      const onCompress = vi.fn();
      const { onNewTopic, onSend } = renderComposer({ draft: "", onCompress, compressDisabled: true, compressHint });
      const input = screen.getByRole("textbox", { name: "Message" });
      typePrefix(input, "/compact");
      const command = screen.getByRole("option");
      expect(command).toBeDisabled();
      expect(command).toHaveTextContent(compressHint ?? "Compress context");
      fireEvent.click(command);
      expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
      expect(input).toHaveValue("/compact");
      expect(onCompress).not.toHaveBeenCalled();
      expect(onNewTopic).not.toHaveBeenCalled();
      expect(onSend).not.toHaveBeenCalled();
    },
  );

  it("drills into MCP servers and tools, filters 35 tools without submitting, toggles concrete names and handles stale revisions", async () => {
    const tools = Array.from({ length: 35 }, (_, n) => ({
      name: `tool_${n}`,
      description: n === 10 ? "Special lookup" : undefined,
      readOnly: n === 0 ? true : undefined,
      excludedFormats: [],
    }));
    const server: McpServer = {
      id: "github",
      name: "GitHub",
      url: "https://example.test/mcp",
      configured: true,
      revision: 2,
      oauthStatus: "reauthorize",
      tools,
    };
    let grantRevision = 2;
    vi.mocked(listMcpServers).mockResolvedValue([server]);
    vi.mocked(listMcpGrants).mockImplementation(async () => [
      { serverId: "github", revision: grantRevision, names: ["tool_0"] },
    ]);
    const { onSend } = renderComposer({ mcp: { assistantId: "a1" } });

    const trigger = await screen.findByRole("button", { name: "Tools" });
    await vi.waitFor(() => expect(trigger).toHaveClass("border-primary/40", "text-primary"));
    expect(trigger.querySelector(".bg-destructive")).not.toBeNull();
    fireEvent.pointerEnter(trigger, { pointerType: "mouse" });
    fireEvent.mouseEnter(trigger);
    expect(
      await screen.findByText("Tools", {
        selector: "[data-slot=tooltip-content]",
      }),
    ).toBeInTheDocument();
    fireEvent.mouseLeave(trigger);

    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("button", { name: /^MCP tools/ }));
    fireEvent.click(await screen.findByRole("button", { name: /GitHub/ }));

    expect(await screen.findByRole("link", { name: "Reauthorize in settings" })).toHaveAttribute(
      "href",
      "/settings/extensions?tab=mcp",
    );
    expect(screen.getByText("1 of 35 enabled")).toBeInTheDocument();

    const search = screen.getByRole("searchbox", { name: "Filter tools…" });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onSend).not.toHaveBeenCalled();
    fireEvent.change(search, { target: { value: "lookup" } });
    expect(screen.getByRole("switch", { name: "tool_10" })).toBeInTheDocument();
    expect(screen.queryByRole("switch", { name: "tool_0" })).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "tool_10" }));
    await vi.waitFor(() =>
      expect(vi.mocked(setMcpGrants).mock.calls.at(-1)?.[0]).toEqual({
        assistantId: "a1",
        serverId: "github",
        revision: 2,
        names: ["tool_0", "tool_10"],
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Read-only" }));
    await vi.waitFor(() =>
      expect(vi.mocked(setMcpGrants).mock.calls.at(-1)?.[0]).toEqual({
        assistantId: "a1",
        serverId: "github",
        revision: 2,
        names: ["tool_0"],
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "All" }));
    await vi.waitFor(() =>
      expect(vi.mocked(setMcpGrants).mock.calls.at(-1)?.[0]).toEqual({
        assistantId: "a1",
        serverId: "github",
        revision: 2,
        names: tools.map((tool) => tool.name),
      }),
    );

    // Simulate a stale grant revision returned by the post-save refetch and verify retry refetches both endpoints.
    grantRevision = 1;
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await vi.waitFor(() =>
      expect(vi.mocked(setMcpGrants).mock.calls.at(-1)?.[0]).toEqual({
        assistantId: "a1",
        serverId: "github",
        revision: 2,
        names: [],
      }),
    );
    await vi.waitFor(() => expect(screen.getByRole("alert")).toBeInTheDocument());
    vi.mocked(listMcpServers).mockClear();
    vi.mocked(listMcpGrants).mockClear();
    grantRevision = 2;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await vi.waitFor(() => expect(listMcpServers).toHaveBeenCalled());
    await vi.waitFor(() => expect(listMcpGrants).toHaveBeenCalled());
  });

  it("offers three search modes in the web search sub-view and links to settings when the tool mode has no providers", async () => {
    renderComposer();

    fireEvent.click(screen.getByRole("button", { name: "Tools" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Web search/ }));

    expect(
      await screen.findByRole("button", { name: /^Off/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Model built-in/ }),
    ).toBeEnabled();
    // No providers configured (mocked above): the tool mode dead-ends into a
    // settings link instead of silently failing at send time.
    expect(
      screen.getByRole("button", { name: /^Search tool/ }),
    ).toBeDisabled();
    expect(screen.getByRole("link", { name: "Add one in settings" })).toHaveAttribute(
      "href",
      "/settings/search",
    );
  });

  it("highlights the tools trigger when web search is enabled and keeps it neutral when off", async () => {
    vi.mocked(listSearchProviders).mockResolvedValue({
      providers: [
        {
          provider: "tavily",
          baseUrl: null,
          apiKeyLastFour: "1234",
          position: 0,
          updatedAt: new Date().toISOString(),
        },
      ],
    });
    renderComposer();

    const attach = screen.getByRole("button", { name: "Attach files" });
    const expectTrigger = async (mode: "Off" | "Model built-in" | "Search tool") => {
      const trigger = screen.getByRole("button", { name: "Tools" });
      fireEvent.pointerEnter(trigger, { pointerType: "mouse" });
      fireEvent.mouseEnter(trigger);
      expect(
        await screen.findByText("Tools", {
          selector: "[data-slot=tooltip-content]",
        }),
      ).toBeInTheDocument();
      fireEvent.mouseLeave(trigger);
      expect(trigger).toHaveAttribute("aria-expanded", "false");
      expect(trigger.textContent).toBe("");
      const icon = trigger.querySelector("svg");
      if (mode === "Off") {
        expect(trigger).toHaveClass(attach.className);
        expect(trigger).not.toHaveClass("border-primary/40");
        expect(icon).toHaveClass("lucide-wrench");
        expect(icon).not.toHaveClass("text-icon");
      } else {
        expect(trigger).toHaveClass("border-primary/40", "text-primary");
        expect(icon).toHaveClass("lucide-wrench");
      }
      expect(icon).toHaveAttribute("aria-hidden", "true");
      return trigger;
    };

    const trigger = await expectTrigger("Off");
    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("button", { name: /^Web search/ }));

    await vi.waitFor(() =>
      expect(
        screen.getByRole("button", { name: /^Search tool/ }),
      ).toBeEnabled(),
    );

    fireEvent.click(screen.getByRole("button", { name: /^Model built-in/ }));
    expect(useComposerStore.getState().searchMode).toBe("builtin");
    await expectTrigger("Model built-in");

    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("button", { name: /^Web search/ }));
    expect(
      await screen.findByRole("button", { name: /^Model built-in/ }),
    ).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: /^Search tool/ }));
    expect(useComposerStore.getState().searchMode).toBe("tool");
    await expectTrigger("Search tool");

    fireEvent.click(trigger);
    fireEvent.click(await screen.findByRole("button", { name: /^Web search/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^Off/ }));
    expect(useComposerStore.getState().searchMode).toBe("off");
    await expectTrigger("Off");
  });

  it("does not show expand for a short draft", () => {
    renderComposer();
    expect(
      screen.queryByRole("button", { name: "Expand composer" }),
    ).not.toBeInTheDocument();
  });

  it("hides reasoning effort when the selected model does not reason", async () => {
    renderComposer({
      models: [
        {
          configId: "cfg",
          configName: "my-keys",
          modelId: "local-llama",
          provenance: "own",
          ownerName: null,
          ...defaultModelMetadata(),
        },
      ],
    });
    await vi.waitFor(() =>
      expect(
        screen.getByRole("button", { name: "local-llama" }),
      ).toBeEnabled(),
    );
    expect(
      screen.queryByRole("combobox", { name: "Reasoning effort" }),
    ).not.toBeInTheDocument();
  });

  it("offers Auto and model effort options, preserving keyboard selection without submitting", async () => {
    const { onReasoningEffortChange, onSend } = renderComposer({
      models: [
        {
          configId: "cfg",
          configName: "my-keys",
          modelId: "local-llama",
          provenance: "own",
          ownerName: null,
          ...defaultModelMetadata({
            reasoning: true,
            reasoningOptions: ["low", "high"],
          }),
        },
      ],
    });
    const effort = await screen.findByRole("combobox", {
      name: "Reasoning effort",
    });
    fireEvent.focus(effort);
    expect(
      await screen.findByText("Auto", { selector: "[data-slot=tooltip-content]" }),
    ).toBeInTheDocument();
    fireEvent.keyDown(effort, { key: "ArrowDown" });
    const auto = await screen.findByRole("option", { name: "Auto" });
    const low = screen.getByRole("option", { name: "low" });
    expect(screen.getByRole("option", { name: "high" })).toBeInTheDocument();
    await vi.waitFor(() => expect(auto).toHaveFocus());
    fireEvent.keyDown(auto, { key: "ArrowDown" });
    await vi.waitFor(() => expect(low).toHaveFocus());
    fireEvent.keyDown(low, { key: "Enter" });
    expect(onReasoningEffortChange).toHaveBeenCalledWith("low");
    expect(onSend).not.toHaveBeenCalled();
    expect(effort).toHaveAttribute("aria-expanded", "false");
  });

  it("opens the chat map from a labelled non-submitting button", () => {
    const { onOpenChatMap, onSend } = renderComposer();

    const map = screen.getByRole("button", { name: "Chat map" });
    // Composer root is a <form>: a default-type button would submit the draft.
    expect(map).toHaveAttribute("type", "button");
    fireEvent.click(map);
    expect(onOpenChatMap).toHaveBeenCalledTimes(1);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("keeps the chat map button on the send row, left of send", () => {
    renderComposer();

    const map = screen.getByRole("button", { name: "Chat map" });
    const send = screen.getByRole("button", { name: "Send" });
    expect(send.parentElement).toContainElement(map);
    expect(
      map.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("omits the chat map button when onOpenChatMap is not provided", () => {
    renderComposer({ chatMap: false });
    expect(
      screen.queryByRole("button", { name: "Chat map" }),
    ).not.toBeInTheDocument();
  });

  it("places expand at the top-right of the textarea without occupying the send row", () => {
    const scroll = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollHeight",
    );
    const client = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "clientHeight",
    );
    Object.defineProperty(HTMLElement.prototype, "scrollHeight", {
      configurable: true,
      get() {
        return 200;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      get() {
        return 48;
      },
    });

    try {
      renderComposer({ draft: "line\n".repeat(12) });

      const expand = screen.getByRole("button", { name: "Expand composer" });
      const send = screen.getByRole("button", { name: "Send" });
      const textarea = screen.getByRole("textbox", { name: "Message" });
      expect(send.parentElement).not.toContainElement(expand);
      expect(textarea.parentElement).toContainElement(expand);
      expect(textarea.className).toContain("pr-12");

      const box = send.closest(".rounded-2xl");
      expect(box).toBeInstanceOf(HTMLElement);
      if (!(box instanceof HTMLElement)) {
        return;
      }
      expect(box.firstElementChild?.firstElementChild).toBe(textarea);

      fireEvent.click(expand);
      expect(
        screen.getByRole("button", { name: "Collapse composer" }),
      ).toBeInTheDocument();
    } finally {
      if (scroll) {
        Object.defineProperty(HTMLElement.prototype, "scrollHeight", scroll);
      }
      if (client) {
        Object.defineProperty(HTMLElement.prototype, "clientHeight", client);
      }
    }
  });

  it("keeps the left toolbar non-wrapping and horizontally scrollable when all pickers render", async () => {
    renderComposer({
      showAssistantPicker: true,
      models: [
        {
          configId: "cfg",
          configName: "my-keys",
          modelId: "local-llama",
          provenance: "own",
          ownerName: null,
          ...defaultModelMetadata({
            reasoning: true,
            reasoningOptions: ["low", "high"],
          }),
        },
      ],
    });

    const reasoning = await screen.findByRole("combobox", {
      name: "Reasoning effort",
    });
    const leftToolbar = reasoning.parentElement;
    expect(leftToolbar).toBeInstanceOf(HTMLElement);
    expect(leftToolbar?.className).toContain("flex-nowrap");
    expect(leftToolbar?.className).toContain("overflow-x-auto");
    expect(leftToolbar?.className).not.toContain("flex-wrap");
    expect(leftToolbar).toContainElement(
      screen.getByRole("combobox", { name: "Assistant" }),
    );
    expect(leftToolbar).toContainElement(
      screen.getByRole("button", { name: "local-llama" }),
    );
    expect(leftToolbar).toContainElement(
      screen.getByRole("button", { name: "Attach files" }),
    );
    expect(leftToolbar).toContainElement(
      screen.getByRole("button", { name: "Tools" }),
    );
  });
});

describe("Composer image mode", () => {
  function imageModel(overrides: Partial<AvailableModel> = {}): AvailableModel {
    return {
      configId: "cfg",
      configName: "my-keys",
      modelId: "gpt-image-1",
      provenance: "own",
      ownerName: null,
      ...defaultModelMetadata({
        outputModalities: ["image"],
        // Deliberately reasoning-capable: image mode must hide it anyway.
        reasoning: true,
        reasoningOptions: ["low", "high"],
      }),
      ...overrides,
    };
  }

  it("hides attachments, search, and reasoning, and shows the image settings entry", async () => {
    // dall-e-3 has no imageInput capability: attachments stay hidden.
    const { onAddFiles } = renderComposer({
      model: { configId: "cfg", modelId: "dall-e-3" },
      models: [imageModel({ modelId: "dall-e-3" })],
      attachments: [stagedAttachment()],
      reasoningEffort: "low",
    });
    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "dall-e-3" })).toBeEnabled(),
    );

    expect(
      screen.getByRole("button", { name: "Image settings" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Attach files" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Tools" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "Reasoning effort" }),
    ).not.toBeInTheDocument();
    // Staged chips are hidden, not dropped: switching back restores them.
    expect(screen.queryByText("notes.txt")).not.toBeInTheDocument();

    const textarea = screen.getByRole("textbox", { name: "Message" });
    typePrefix(textarea, "/");
    expect(screen.getByRole("option", { name: /\/new/ })).toBeEnabled();
    expect(screen.queryByRole("group", { name: "Skills" })).toBeNull();

    // Paste no longer stages files in image mode.
    fireEvent.paste(textarea, {
      clipboardData: { files: [new File(["x"], "pasted.png", { type: "image/png" })] },
    });
    expect(onAddFiles).not.toHaveBeenCalled();
  });

  it("keeps image-only attachments for a model with reference-image input", async () => {
    renderComposer({
      model: { configId: "cfg", modelId: "gpt-image-1" },
      models: [imageModel()],
      attachments: [
        stagedAttachment({ filename: "ref.png", mediaType: "image/png" }),
      ],
    });
    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "gpt-image-1" })).toBeEnabled(),
    );

    // Attach control and staged chips stay available; the picker is
    // restricted to images.
    expect(
      screen.getByRole("button", { name: "Attach files" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "ref.png" })).toBeInTheDocument();
    const input = document.querySelector("input[type=file]");
    expect(input?.getAttribute("accept")).toBe("image/*");
    // Search and reasoning stay hidden in image mode.
    expect(
      screen.queryByRole("button", { name: "Tools" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "Reasoning effort" }),
    ).not.toBeInTheDocument();
  });

  it("caps the attach control at min(per-message cap, imageInputMax)", async () => {
    // gemini-3-pro-image accepts at most 3 reference images.
    const ready = Array.from({ length: 3 }, (_, index) =>
      stagedAttachment({
        id: `ref-${index}`,
        filename: `ref-${index}.png`,
        mediaType: "image/png",
      }),
    );
    renderComposer({
      model: { configId: "cfg", modelId: "gemini-3-pro-image" },
      models: [imageModel({ modelId: "gemini-3-pro-image" })],
      attachments: ready,
    });
    await vi.waitFor(() =>
      expect(
        screen.getByRole("button", { name: "gemini-3-pro-image" }),
      ).toBeEnabled(),
    );

    expect(
      screen.getByRole("button", { name: "Attach files" }),
    ).toBeDisabled();
    // At the cap, not over it: no over-cap explanation.
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("explains chips kept across a switch to a lower-cap image model", async () => {
    renderComposer({
      model: { configId: "cfg", modelId: "gemini-3-pro-image" },
      models: [imageModel({ modelId: "gemini-3-pro-image" })],
      attachments: Array.from({ length: 4 }, (_, index) =>
        stagedAttachment({
          id: `ref-${index}`,
          filename: `ref-${index}.png`,
          mediaType: "image/png",
        }),
      ),
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You can attach at most 3 files to one message",
    );
  });

  it("keeps the regular controls and no image settings for a chat model", async () => {
    renderComposer({
      models: [
        {
          configId: "cfg",
          configName: "my-keys",
          modelId: "local-llama",
          provenance: "own",
          ownerName: null,
          ...defaultModelMetadata(),
        },
      ],
      attachments: [stagedAttachment()],
    });
    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "local-llama" })).toBeEnabled(),
    );

    expect(
      screen.queryByRole("button", { name: "Image settings" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Attach files" }),
    ).toBeInTheDocument();
    expect(screen.getByText("notes.txt")).toBeInTheDocument();
  });

  it("offers size, count, and quality controls per the capability table", async () => {
    const { onImageParamsChange } = renderComposer({
      model: { configId: "cfg", modelId: "gpt-image-1" },
      models: [imageModel()],
      imageParams: {},
    });
    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "gpt-image-1" })).toBeEnabled(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Image settings" }));

    // gpt-image: three size tiers, nMax 10, four quality tiers, no custom
    // size (not freeform), no Gemini resolution tiers.
    expect(
      await screen.findByRole("button", { name: "1024x1024" }),
    ).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByRole("button", { name: "1536x1024" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Count")).toBeInTheDocument();
    expect(screen.getByText("Quality")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "high" })).toBeInTheDocument();
    expect(screen.queryByLabelText("Custom size")).not.toBeInTheDocument();
    expect(screen.queryByText("Resolution")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "1536x1024" }));
    expect(onImageParamsChange).toHaveBeenCalledWith({ size: "1536x1024" });

    // Count stepper: starts at 1, minus disabled, plus increments.
    const decrease = screen.getByRole("button", { name: "Decrease count" });
    expect(decrease).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Increase count" }));
    expect(onImageParamsChange).toHaveBeenCalledWith({ n: 2 });

    fireEvent.click(screen.getByRole("button", { name: "high" }));
    expect(onImageParamsChange).toHaveBeenCalledWith({ quality: "high" });
  });

  it("shows Gemini resolution tiers for aspect-ratio models", async () => {
    renderComposer({
      model: { configId: "cfg", modelId: "gemini-3-pro-image" },
      models: [imageModel({ modelId: "gemini-3-pro-image" })],
      imageParams: { imageSize: "2K" },
    });
    await vi.waitFor(() =>
      expect(
        screen.getByRole("button", { name: "gemini-3-pro-image" }),
      ).toBeEnabled(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Image settings" }));

    expect(await screen.findByText("Resolution")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "2K" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "16:9" })).toBeInTheDocument();
    expect(screen.queryByText("Quality")).not.toBeInTheDocument();
  });

  it("accepts a valid custom size for freeform models and flags an invalid one", async () => {
    const { onImageParamsChange } = renderComposer({
      model: { configId: "cfg", modelId: "seedream-4" },
      models: [imageModel({ modelId: "seedream-4" })],
      imageParams: {},
    });
    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "seedream-4" })).toBeEnabled(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Image settings" }));
    const custom = await screen.findByLabelText("Custom size");

    fireEvent.change(custom, { target: { value: "abc" } });
    expect(
      screen.getByText("Use the format WxH, e.g. 1024x768"),
    ).toBeInTheDocument();
    expect(onImageParamsChange).not.toHaveBeenCalled();

    fireEvent.change(custom, { target: { value: "500x500" } });
    expect(onImageParamsChange).toHaveBeenCalledWith({ size: "500x500" });
    expect(
      screen.queryByText("Use the format WxH, e.g. 1024x768"),
    ).not.toBeInTheDocument();
  });

  it("flags a custom size violating a constrained freeform model's limits", async () => {
    const { onImageParamsChange } = renderComposer({
      model: { configId: "cfg", modelId: "gpt-image-2" },
      models: [imageModel({ modelId: "gpt-image-2" })],
      imageParams: {},
    });
    await vi.waitFor(() =>
      expect(screen.getByRole("button", { name: "gpt-image-2" })).toBeEnabled(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Image settings" }));
    const custom = await screen.findByLabelText("Custom size");

    // Well-formed WxH but 1537 is not divisible by 16: flagged, never sent.
    fireEvent.change(custom, { target: { value: "1537x864" } });
    expect(
      screen.getByText("Use the format WxH, e.g. 1024x768"),
    ).toBeInTheDocument();
    expect(onImageParamsChange).not.toHaveBeenCalled();

    fireEvent.change(custom, { target: { value: "1536x864" } });
    expect(onImageParamsChange).toHaveBeenCalledWith({ size: "1536x864" });
    expect(
      screen.queryByText("Use the format WxH, e.g. 1024x768"),
    ).not.toBeInTheDocument();
  });
});

describe("Composer attachments", () => {
  it("renders a chip with name and size and removes it from a labelled button", () => {
    const { onRemoveAttachment } = renderComposer({
      attachments: [stagedAttachment()],
    });

    expect(screen.getByText("notes.txt")).toBeInTheDocument();
    expect(screen.getByText("2.0 KB")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Remove notes.txt" }));
    expect(onRemoveAttachment).toHaveBeenCalledWith("att-1");
  });

  it("shows an upload spinner while the file is in flight", () => {
    renderComposer({
      attachments: [stagedAttachment({ status: "uploading" })],
    });

    expect(screen.getByText("Uploading…")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Retry upload" }),
    ).not.toBeInTheDocument();
  });

  it("explains an over-cap chip list, e.g. chips restored after a failed send", () => {
    renderComposer({
      attachments: Array.from({ length: 6 }, (_, index) =>
        stagedAttachment({ id: `att-${index}`, filename: `f-${index}.txt` }),
      ),
    });

    expect(screen.getByRole("alert")).toHaveTextContent(
      "You can attach at most 5 files to one message",
    );
  });

  it("surfaces a failed upload with a visible message and a retry action", () => {
    const { onRetryAttachment } = renderComposer({
      attachments: [
        stagedAttachment({
          status: "error",
          error: {
            error: {
              code: "VALIDATION_FAILED",
              messageKey: "file.tooLarge",
              params: { limit: "20 MB" },
            },
          },
        }),
      ],
    });

    expect(
      screen.getByText("File is larger than the 20 MB limit"),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry upload" }));
    expect(onRetryAttachment).toHaveBeenCalledWith("att-1");
  });

  it("shows visible warnings for an empty or truncated extraction (no hover)", () => {
    renderComposer({
      attachments: [
        stagedAttachment({
          filename: "scan.pdf",
          mediaType: "application/pdf",
          extraction: { status: "empty", truncated: true },
        }),
      ],
    });

    expect(screen.getByText("No extractable text")).toBeInTheDocument();
    expect(
      screen.getByText("Long file — content will be truncated"),
    ).toBeInTheDocument();
  });

  it("exposes a tap-reachable attach control wired to a whitelist file input", () => {
    renderComposer();

    const attach = screen.getByRole("button", { name: "Attach files" });
    expect(attach).toHaveAttribute("type", "button");
    const input = document.querySelector("input[type=file]");
    expect(input).not.toBeNull();
    expect(input).toHaveAttribute("multiple");
    expect(input?.getAttribute("accept")).toContain("image/png");
    expect(input?.getAttribute("accept")).toContain(".md");
  });

  it("adds pasted files", () => {
    const { onAddFiles } = renderComposer();
    const textarea = screen.getByRole("textbox", { name: "Message" });
    const file = new File(["x"], "pasted.png", { type: "image/png" });

    fireEvent.paste(textarea, { clipboardData: { files: [file] } });

    expect(onAddFiles).toHaveBeenCalledWith([file]);
  });

  it("renders the attach control after the model picker, styled like the outline pickers", () => {
    renderComposer();

    const modelPicker = screen.getByRole("button", { name: "Select a model" });
    const attach = screen.getByRole("button", { name: "Attach files" });
    expect(
      modelPicker.compareDocumentPosition(attach) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // outline variant + transparent background matches the Select-based
    // pickers on the muted composer container.
    expect(attach.className).toContain("bg-transparent");
    expect(attach.className).toContain("border");
  });

  it("keeps the attach control enabled when rejected chips fill the list", () => {
    // Only uploadable entries occupy a slot: five rejected chips must not
    // disable the picker, or the user has to clear them before retrying.
    const rejected = Array.from({ length: 5 }, (_, index) =>
      stagedAttachment({
        id: `bad-${index}`,
        filename: `bad-${index}.bin`,
        mediaType: "application/octet-stream",
        status: "error",
        error: {
          error: {
            code: "VALIDATION_FAILED",
            messageKey: "file.unsupportedType",
          },
        },
      }),
    );
    renderComposer({ attachments: rejected });

    expect(screen.getByRole("button", { name: "Attach files" })).toBeEnabled();
  });

  it("disables the attach control once uploadable attachments reach the cap", () => {
    const ready = Array.from({ length: 5 }, (_, index) =>
      stagedAttachment({ id: `ok-${index}`, filename: `ok-${index}.txt` }),
    );
    renderComposer({ attachments: ready });

    expect(
      screen.getByRole("button", { name: "Attach files" }),
    ).toBeDisabled();
  });

  it("gives every icon-only control both an accessible name and a tooltip", () => {
    renderComposer({ onCompress: vi.fn() });

    const form = screen.getByRole("button", { name: "Send" }).closest("form");
    expect(form).toBeInstanceOf(HTMLElement);
    if (!(form instanceof HTMLElement)) {
      return;
    }
    const iconButtons = within(form)
      .getAllByRole("button")
      .filter((button) => (button.textContent ?? "").trim().length === 0);
    expect(iconButtons.length).toBeGreaterThan(0);
    for (const button of iconButtons) {
      expect(button.getAttribute("aria-label")).toBeTruthy();
      expect(button).not.toHaveAttribute("title");
      expect(button).toHaveAttribute("data-slot", "tooltip-trigger");
    }
  });

  it("gives the attachment chip retry button a tooltip and keeps remove free of title", async () => {
    renderComposer({
      attachments: [
        stagedAttachment({
          status: "error",
          error: {
            error: {
              code: "VALIDATION_FAILED",
              messageKey: "file.tooLarge",
              params: { limit: "20 MB" },
            },
          },
        }),
      ],
    });

    const retry = screen.getByRole("button", { name: "Retry upload" });
    fireEvent.focus(retry);
    expect(
      await screen.findByText("Retry upload", {
        selector: "[data-slot=tooltip-content]",
      }),
    ).toBeInTheDocument();
    const remove = screen.getByRole("button", { name: "Remove notes.txt" });
    expect(remove).not.toHaveAttribute("title");
    expect(remove).not.toHaveAttribute("data-slot", "tooltip-trigger");
  });

  it("focuses the message input when clicking the blank space inside the action bar", () => {
    renderComposer({ onCompress: vi.fn() });

    const textarea = screen.getByRole("textbox", { name: "Message" });
    const sendButton = screen.getByRole("button", { name: "Send" });
    const actionBar = sendButton.parentElement?.parentElement;
    const blankOverlay = actionBar?.firstElementChild;
    expect(blankOverlay).toBeInstanceOf(HTMLButtonElement);
    if (!(blankOverlay instanceof HTMLButtonElement)) {
      return;
    }

    expect(textarea).not.toHaveFocus();
    fireEvent.click(blankOverlay);
    expect(textarea).toHaveFocus();
  });

  it("does not focus the message input when clicking blank toolbar space while locked", () => {
    renderComposer({ inFlight: true, locked: true });

    const textarea = screen.getByRole("textbox", { name: "Message" });
    const stopButton = screen.getByRole("button", { name: "Stop" });
    const actionBar = stopButton.parentElement?.parentElement;
    const blankOverlay = actionBar?.firstElementChild;
    if (!(blankOverlay instanceof HTMLButtonElement)) {
      throw new Error("Expected toolbar blank overlay button");
    }

    expect(blankOverlay).toBeDisabled();
    fireEvent.click(blankOverlay);
    expect(textarea).not.toHaveFocus();
  });
});

