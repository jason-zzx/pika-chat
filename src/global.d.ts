import type { locales } from "@/i18n/locales";
import type { McpOAuthStart } from "@/lib/schemas/mcp";
import type { AvailableModel } from "@/lib/schemas/provider";
import type { ComposerModelPick } from "@/stores/composer-store";

import messages from "../messages/en.json";

declare module "next-intl" {
  interface AppConfig {
    Locale: (typeof locales)[number];
    Messages: typeof messages;
  }
}

declare global {
  type DesktopCloseAction = "tray" | "quit";
  type DesktopStorageCategory = "webCache" | "updaterCache" | "logsAndTemp";

  interface DesktopStorageUsage {
    localDataBytes: number;
    webCacheBytes: number;
    updaterCacheBytes: number;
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
    openLocalDataFolder(): Promise<void>;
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
    /** Whether this page is currently following a non-temporary generation stream. Optional: older shells lack it. */
    setGenerating?(active: boolean): void;
    /** The shell follows this turn on the server and posts its reply and approval notifications itself, so the page
     * sends none. Optional: shells without it rely on `notify`. */
    trackGeneration?(generationId: string): void;
    /** Open the system share sheet for a link on this server. Optional: older shells and Windows/Linux lack it. */
    shareLink?(input: { title: string; url: string }): void;
    /** Open the system share sheet for a generated file. Optional, same as `shareLink`. */
    shareFile?(file: PikaNativeFile): void;
    /** Save a generated file through the shell's save dialog. Optional: without it blob downloads are used. */
    saveFile?(file: PikaNativeFile): void;
    /** Present when the page is one screen of the shell's own navigation (the shell also sets the `pika_embed` cookie):
     * the shell owns Back except while an overlay is open, and this leaves the page. */
    closePage?(): void;
    /** Pick a model in a native sheet. Null when dismissed. Optional: without it the page shows its own picker. */
    pickModel?(input: { models: AvailableModel[]; value: ComposerModelPick | null }): Promise<ComposerModelPick | null>;
    mcpOAuth?: PikaNativeMcpOAuth;
    navigation?: PikaNativeNavigation;
    desktop?: PikaNativeDesktop;
  }

  interface Window {
    pikaNative?: PikaNative;
  }
}
