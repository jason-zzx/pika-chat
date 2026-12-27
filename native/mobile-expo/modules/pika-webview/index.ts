import { NativeModule, requireNativeModule, requireNativeView } from "expo";
import type { ReactNode, Ref } from "react";
import type { NativeSyntheticEvent, ViewProps } from "react-native";

export type PikaWebViewRole = "chat" | "embed" | "auth";
export type AttachmentMode = "camera" | "photo" | "file";

export type FileChooserRequestEvent = {
  requestId: number;
  modes: AttachmentMode[];
  multiple: boolean;
};

export type NotificationTap = { serverId: string; path: string };

export type ContentUriMeta = {
  name: string;
  mimeType: string;
  sizeBytes: number;
};

type PikaWebViewModuleEvents = {
  /** Only a reminder: pull the tap itself with `takePendingNotification`. */
  onNotificationTap(): void;
};

declare class PikaWebViewModule extends NativeModule<PikaWebViewModuleEvents> {
  isWebViewSupported(): boolean;
  /** Synchronous read of the stored app locale (`"zh-CN"` | `"en"` | `null`). */
  getLocale(): string | null;
  setLocale(locale: string | null): Promise<void>;
  areNotificationsEnabled(): Promise<boolean>;
  openNotificationSettings(): Promise<void>;
  clearWebCache(): Promise<void>;
  takePendingNotification(): Promise<NotificationTap | null>;
  /** `false` below Android 17, once granted, and for hosts outside the local network. */
  needsLanPermission(host: string): Promise<boolean>;
  /** Deletes the open temporary chat from its server and waits for that at most 3 s. */
  flushTemporaryTopic(): Promise<void>;
  getCookie(origin: string): Promise<string | null>;
  setCookies(origin: string, values: string[]): Promise<void>;
  clearProfile(origin: string): Promise<void>;
  closeChatPage(): Promise<void>;
  getPref(key: string): Promise<string | null>;
  setPref(key: string, value: string | null): Promise<void>;
  resolveFileChooser(requestId: number, mode: AttachmentMode): Promise<void>;
  cancelFileChooser(requestId: number): Promise<void>;
  setSystemBarsStyle(dark: boolean, backgroundColor: string): Promise<void>;
  fetchPreviewImage(
    origin: string,
    url: string,
    filename: string,
  ): Promise<string>;
  copyImageToClipboard(filePath: string): Promise<void>;
  copyTextToClipboard(text: string): Promise<void>;
  shareLink(title: string, url: string): Promise<void>;
  openAuthenticatedFile(origin: string, url: string): Promise<void>;
  resolveContentUriMeta(uri: string): Promise<ContentUriMeta>;
  /** `null` when the file is not a conversation export. */
  importConversationZip(
    origin: string,
    assistantId: string,
    uri: string,
  ): Promise<{ status: number; body: string } | null>;
  /** Starts saving and reports the result in a toast. */
  saveLocalFile(filePath: string): Promise<void>;
  shareLocalFile(filePath: string): Promise<void>;
};

export type PikaWebViewRef = {
  postMessage(message: string): Promise<void>;
  reload(): Promise<void>;
  navigate(path: string, searchHitQueueJson?: string | null): Promise<void>;
};

export type PikaWebViewProps = ViewProps & {
  ref?: Ref<PikaWebViewRef>;
  /** Named `pageRole` to avoid colliding with React Native's built-in ARIA `role` prop. */
  pageRole: PikaWebViewRole;
  origin: string;
  /** Server the notifications of a `chat` page belong to. */
  serverId?: string;
  path: string;
  script: string;
  /** 6-digit #RRGGBB color painted behind the status-bar top inset on chat/auth roles. */
  topInsetColor?: string;
  /** Latest dynamic theme CSS synced on prop change and on every WebView `ready` handshake. */
  dynamicCss?: string;
  onMessage?: (event: NativeSyntheticEvent<{ data: string }>) => void;
  onLocation?: (event: NativeSyntheticEvent<{ path: string }>) => void;
  onLoadEnd?: () => void;
  onFail?: (event: NativeSyntheticEvent<{ reason: string }>) => void;
  onFileChooserRequest?: (
    event: NativeSyntheticEvent<FileChooserRequestEvent>,
  ) => void;
};

export type PikaSwipeDeckProps = ViewProps & {
  open: boolean;
  swipeEnabled?: boolean;
  requireWebSwipeOptIn?: boolean;
  onOpenChange?: (event: NativeSyntheticEvent<{ open: boolean }>) => void;
  children: ReactNode;
};

export type PikaImageZoomViewProps = ViewProps & {
  filePath: string;
  onTap?: () => void;
  onDismissDrag?: (event: NativeSyntheticEvent<{ progress: number }>) => void;
  onDismiss?: () => void;
  onError?: () => void;
};

export default requireNativeModule<PikaWebViewModule>("PikaWebView");
export const PikaWebView = requireNativeView<PikaWebViewProps>(
  "PikaWebView",
  "PikaWebView",
);
export const PikaSwipeDeck = requireNativeView<PikaSwipeDeckProps>(
  "PikaWebView",
  "PikaSwipeDeck",
);
export const PikaImageZoomView = requireNativeView<PikaImageZoomViewProps>(
  "PikaWebView",
  "PikaImageZoomView",
);
