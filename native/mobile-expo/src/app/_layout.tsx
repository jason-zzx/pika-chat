import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useState } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { PikaThemeProvider, usePikaTheme } from "../theme/PikaThemeProvider";

function RootNavigator() {
  const theme = usePikaTheme();
  return (
    <>
      <StatusBar style={theme.resolvedScheme === "dark" ? "light" : "dark"} />
      <Stack screenOptions={{ headerShown: false }} />
    </>
  );
}

export default function RootLayout() {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <PikaThemeProvider>
          <RootNavigator />
        </PikaThemeProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
