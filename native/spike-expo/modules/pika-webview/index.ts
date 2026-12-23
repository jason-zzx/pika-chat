import { requireNativeModule, requireNativeView } from "expo";
import type { Ref } from "react";
import type { NativeSyntheticEvent, ViewProps } from "react-native";

type PikaWebViewModule = {
  getCookie(origin: string): Promise<string | null>;
  setCookies(origin: string, values: string[]): Promise<void>;
  closePage(): Promise<void>;
};

export type PikaWebViewRef = { postMessage(message: string): Promise<void> };

type PikaWebViewProps = ViewProps & {
  ref?: Ref<PikaWebViewRef>;
  origin: string;
  path: string;
  script: string;
  onMessage?: (event: NativeSyntheticEvent<{ data: string }>) => void;
  onLocation?: (event: NativeSyntheticEvent<{ path: string }>) => void;
  onFail?: (event: NativeSyntheticEvent<{ reason: string }>) => void;
};

export default requireNativeModule<PikaWebViewModule>("PikaWebView");
export const PikaWebView = requireNativeView<PikaWebViewProps>("PikaWebView");
