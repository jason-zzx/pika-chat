import {
  focusManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/react-query";
import { Stack } from "expo-router";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";

import PikaWebViewModule from "../../modules/pika-webview";
import { PikaLocaleProvider } from "../i18n";
import { PikaThemeProvider, usePikaTheme } from "../theme/PikaThemeProvider";

function RootNavigator() {
  const theme = usePikaTheme();
  const dark =
    theme.systemBarOverride?.dark ?? theme.resolvedScheme === "dark";
  const backgroundColor =
    theme.systemBarOverride?.backgroundColor ?? theme.colors.surface;

  useEffect(() => {
    void PikaWebViewModule.setSystemBarsStyle(dark, backgroundColor);
  }, [dark, backgroundColor]);

  return <Stack screenOptions={{ headerShown: false }} />;
}

export default function RootLayout() {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
          },
        },
      }),
  );

  useEffect(() => {
    const sub = AppState.addEventListener("change", (status) => {
      focusManager.setFocused(status === "active");
    });
    focusManager.setFocused(AppState.currentState === "active");
    return () => sub.remove();
  }, []);

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <PikaLocaleProvider>
          <PikaThemeProvider>
            <RootNavigator />
          </PikaThemeProvider>
        </PikaLocaleProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
