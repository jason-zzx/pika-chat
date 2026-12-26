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

  type MobileHostEvent =
    | { type: "navigate"; path: string }
    | { type: "invalidate"; domains: MobileInvalidateDomain[] }
    | { type: "refresh" };

  interface PikaNativeMobile {
    openHub(): void;
    openNativeRoute(href: string): void;
    onHostEvent(listener: (event: MobileHostEvent) => void): () => void;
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
