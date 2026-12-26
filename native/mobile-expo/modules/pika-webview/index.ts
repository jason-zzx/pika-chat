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
};

export type PikaWebViewRef = {
  postMessage(message: string): Promise<void>;
  reload(): Promise<void>;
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
  onOpenChange?: (event: NativeSyntheticEvent<{ open: boolean }>) => void;
  children: ReactNode;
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
