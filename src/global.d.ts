import type { locales } from "@/i18n/locales";
import type { McpOAuthStart } from "@/lib/schemas/mcp";

import messages from "../messages/en.json";

declare module "next-intl" {
  interface AppConfig {
    Locale: (typeof locales)[number];
    Messages: typeof messages;
  }
}

declare global {
  type DesktopCloseAction = "tray" | "quit";
  type DesktopStorageCategory = "webCache" | "logsAndTemp";

  interface DesktopStorageUsage {
    /** Absent in shells without a local mode, as is `openLocalDataFolder`. */
    localDataBytes?: number;
    webCacheBytes: number;
    logsAndTempBytes: number;
  }

  interface DesktopSettings {
    closeAction: DesktopCloseAction;
    hotkey: string | null;
    /** Absent in older desktop shells (treated as enabled). */
    notificationsEnabled?: boolean;
    developerMode: boolean;
  }

  interface PikaNativeDesktop {
    platform: "win32" | "linux" | "darwin";
    getSettings(): Promise<DesktopSettings>;
    setCloseAction(action: DesktopCloseAction): Promise<void>;
    /** Absent in older desktop shells. */
    setNotificationsEnabled?(enabled: boolean): Promise<void>;
    setHotkey(accelerator: string | null): Promise<{ ok: boolean }>;
    getStorageUsage(): Promise<DesktopStorageUsage>;
    clearStorage(category: DesktopStorageCategory): Promise<DesktopStorageUsage>;
    openLocalDataFolder?(): Promise<void>;
    checkForUpdates(): Promise<void>;
    openDevTools(): Promise<void>;
    openDesktopLog(): Promise<void>;
    setDeveloperMode(enabled: boolean): Promise<void>;
  }

  interface PikaNativeNavigation {
    setCanGoBack(canGoBack: boolean): void;
    onBack(listener: () => void): () => void;
  }

  interface PikaNativeMcpOAuth {
    prepare(): Promise<NonNullable<McpOAuthStart["returnMode"]>>;
    /** Resolves on return to the initiating view, not on browser launch. Null on cancellation or timeout. */
    open(input: { authorizationUrl: string; requestId: string }): Promise<{ ticket: string; requestId: string } | null>;
    /** Release the prepared return channel, including any pending open. Idempotent. */
    cancel(): void;
  }

  interface PikaNativeFile {
    name: string;
    type: string;
    data: ArrayBuffer;
  }

  type MobileInvalidateDomain =
    | "assistants"
    | "topics"
    | "models"
    | "preferences"
    | "memories"
    | "knowledge"
    | "mcp"
    | "skills"
    | "search"
    | "files";

  interface MobileSearchHitQueue {
    topicId: string;
    hits: string[];
    current: string;
  }

  type MobileHostEvent =
    | {
        type: "navigate";
        path: string;
        searchHitQueue?: MobileSearchHitQueue;
      }
    | { type: "invalidate"; domains: MobileInvalidateDomain[] }
    | { type: "refresh" };

  interface MobileChatState {
    assistantId: string | null;
    topicId: string | null;
    topicTitle: string | null;
    isTemporary: boolean;
  }

  interface MobileModelListItem {
    value: string;
    modelId: string;
    vendorKey: string | null;
    contextLabel: string | null;
    hasVision: boolean;
    reasoning: boolean;
    generatesImages: boolean;
  }

  type MobileListSheetRequest =
    | {
        kind: "models";
        title: string;
        searchPlaceholder: string;
        allowClear: boolean;
        clearLabel?: string;
        selectedValue: string | null;
        emptyLabel: string;
        noMatchLabel: string;
        groups: {
          configId: string;
          heading: string;
          items: MobileModelListItem[];
        }[];
      }
    | {
        kind: "select";
        title: string;
        selectedValue: string | null;
        items: {
          value: string;
          label: string;
          checked?: boolean;
        }[];
      }
    | {
        kind: "chat-map";
        title: string;
        items: {
          value: string;
          role: "user" | "assistant";
          preview: string;
          empty: boolean;
        }[];
      };

  interface MobileToolsSnapshot {
    title: string;
    memory?: {
      label: string;
      hint: string;
      enabled: boolean;
      disabled: boolean;
    };
    knowledge?: {
      label: string;
      hint: string;
      enabled: boolean;
      disabled: boolean;
    };
    webSearch: {
      label: string;
      valueLabel: string;
      mode: "off" | "builtin" | "tool";
      toolAvailable: boolean;
      settingsHref?: string;
      settingsLabel?: string;
      noProvidersHint: string;
      addProviderLabel: string;
      options: {
        value: "off" | "builtin" | "tool";
        label: string;
        description: string;
        disabled: boolean;
      }[];
    };
    skills?: {
      label: string;
      valueLabel: string;
      hint: string;
      manageHref: string;
      manageLabel: string;
      loading: boolean;
      error?: string;
      retryLabel: string;
      emptyLabel: string;
      toggleDisabled: boolean;
      items: {
        id: string;
        name: string;
        description: string;
        enabled: boolean;
      }[];
    };
    mcp?: {
      label: string;
      valueLabel: string;
      needsReauth: boolean;
      manageHref: string;
      manageLabel: string;
      loading: boolean;
      error?: string;
      retryLabel: string;
      emptyLabel: string;
      addLabel: string;
      reauthorizeHint: string;
      reauthorizeActionLabel: string;
      searchPlaceholder: string;
      readOnlyShortLabel: string;
      allShortLabel: string;
      noneShortLabel: string;
      autoRunHint: string;
      noReadOnlyHint: string;
      noMatchLabel: string;
      saving: boolean;
      saveError?: string;
      servers: {
        id: string;
        name: string;
        needsReauth: boolean;
        subtitle: string;
        grantsPending: boolean;
        grantsError?: string;
        selectedLabel: string;
        tools: {
          name: string;
          description?: string;
          accessLabel: string;
          readOnly: boolean | null;
          excludedNote?: string;
          enabled: boolean;
        }[];
      }[];
    };
  }

  type MobileToolsAction =
    | { type: "toggleMemory"; enabled: boolean }
    | { type: "toggleKnowledge"; enabled: boolean }
    | { type: "selectSearchMode"; mode: "off" | "builtin" | "tool" }
    | { type: "toggleSkill"; skillId: string; enabled: boolean }
    | { type: "retrySkills" }
    | { type: "setMcpTools"; serverId: string; names: string[] }
    | { type: "retryMcp" };

  interface ImageFreeformConstraints {
    divisibleBy?: number;
    ratioMin?: number;
    ratioMax?: number;
    minSide?: number;
    maxSide?: number;
    minPixels?: number;
    maxPixels?: number;
  }

  interface MobileImageParamsRequest {
    title: string;
    sizeLabel: string;
    customSizeLabel: string;
    customSizeInvalidLabel: string;
    sizeRulesHint?: string;
    countLabel: string;
    qualityLabel: string;
    resolutionLabel: string;
    capability: {
      sizeMode: "openai-size" | "aspect-ratio" | "freeform";
      sizes: string[];
      nMax: number;
      qualities?: string[];
      imageSizes?: string[];
      freeform?: ImageFreeformConstraints;
    };
    value: MobileImageParamsResult;
  }

  interface MobileImageParamsResult {
    size?: string;
    n?: number;
    quality?: string;
    imageSize?: string;
  }

  interface MobileImagePreviewRequest {
    url: string;
    filename: string;
    canEdit: boolean;
  }

  interface PikaNativeMobile {
    openHub(): void;
    openNativeRoute(href: string): void;
    onHostEvent(listener: (event: MobileHostEvent) => void): () => void;
    reportChatState(state: MobileChatState): void;
    reportDraftKeys(keys: string[]): void;
    openListSheet(
      payload: MobileListSheetRequest,
    ): Promise<{ value: string | null } | null>;
    openToolsSheet(
      snapshot: MobileToolsSnapshot,
      onAction: (action: MobileToolsAction) => void,
      onClose: () => void,
    ): { update(next: MobileToolsSnapshot): void; close(): void };
    openImageParamsSheet(
      payload: MobileImageParamsRequest,
    ): Promise<MobileImageParamsResult | null>;
    previewImage(
      payload: MobileImagePreviewRequest,
    ): Promise<{ action: "edit" } | null>;
  }

  interface PikaNative {
    serverName: string;
    appVersion?: string;
    /** Epoch ms when the shell last switched to this server (reconnecting the
     * same one keeps it); composer drafts written earlier are discarded.
     * Absent in older shells. */
    connectedSince?: number;
    notify(input: { title: string; body: string; path: string }): void;
    showServerMenu(anchor: { x: number; y: number }): void;
    openServers(screen: "list" | "add"): void;
    /** Topic id of the temporary chat open in this page, or null. Optional: older shells lack it. */
    setTemporaryTopic?(topicId: string | null): void;
    /** Whether this page is currently following a non-temporary generation stream. Optional: only Android has it. */
    setGenerating?(active: boolean): void;
    /** The shell follows this turn on the server and posts its reply and approval notifications itself, so the page
     * sends none. Optional: shells without it rely on `notify`. */
    trackGeneration?(generationId: string): void;
    /** The account signed out or changed: forget every turn passed to `trackGeneration`. Goes with it. */
    clearTrackedGenerations?(): void;
    /** Open the system share sheet for a link on this server. Optional: only Android has it, and desktop apps up to
     * 1.3.0 on macOS. */
    shareLink?(input: { title: string; url: string }): void;
    /** Open the system share sheet for a generated file. Optional, same as `shareLink`. */
    shareFile?(file: PikaNativeFile): void;
    /** Save a generated file through the shell's save dialog. Optional: without it blob downloads are used. */
    saveFile?(file: PikaNativeFile): void;
    mcpOAuth?: PikaNativeMcpOAuth;
    navigation?: PikaNativeNavigation;
    desktop?: PikaNativeDesktop;
    /** Expo mobile host extensions, injected only into the persistent chat WebView. */
    mobile?: PikaNativeMobile;
  }

  interface Window {
    pikaNative?: PikaNative;
  }
}
