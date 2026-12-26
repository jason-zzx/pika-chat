import { requireNativeModule, requireNativeView } from "expo";
import type { ReactNode, Ref } from "react";
import type { NativeSyntheticEvent, ViewProps } from "react-native";

export type PikaWebViewRole = "chat" | "embed" | "auth";
export type AttachmentMode = "camera" | "photo" | "file";

export type FileChooserRequestEvent = {
  requestId: number;
  modes: AttachmentMode[];
  multiple: boolean;
};

type PikaWebViewModule = {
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
  copyImageToClipboard(filePath: string, filename: string): Promise<void>;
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
  path: string;
  script: string;
  /** 6-digit #RRGGBB color painted behind the status-bar top inset on chat/auth roles. */
  topInsetColor?: string;
  /** Latest dynamic theme CSS synced on prop change and on every WebView `ready` handshake. */
  dynamicCss?: string;
  onMessage?: (event: NativeSyntheticEvent<{ data: string }>) => void;
  onLocation?: (event: NativeSyntheticEvent<{ path: string }>) => void;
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
