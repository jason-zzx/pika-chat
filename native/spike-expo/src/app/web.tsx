import { useLocalSearchParams, router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef, useState } from "react";
import { BackHandler, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { bridgeScript, pageBar, type PageMessage, type ShellMessage } from "../bridge";
import { PikaWebView, type PikaWebViewRef } from "../../modules/pika-webview";
import { modelSections, PickSheet } from "../PickSheet";
import { endSession, useServers } from "../server";

type Pick = Extract<PageMessage, { type: "pickModel" }>;

/** A page of the web app as one native screen; the page draws the header. */
export default function Web() {
  const { path } = useLocalSearchParams<{ path: string }>();
  const { top } = useSafeAreaInsets();
  const { origin } = useServers();
  const page = useRef<PikaWebViewRef>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [pick, setPick] = useState<Pick | null>(null);
  const [bar, setBar] = useState(pageBar.last);
  const [failure, setFailure] = useState<string | null>(null);

  const send = (message: ShellMessage) => page.current?.postMessage(JSON.stringify(message));

  // Only while the page has something of its own to close, so the system back animation works otherwise.
  useEffect(() => {
    if (!canGoBack) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      send({ type: "back" });
      return true;
    });
    return () => subscription.remove();
  }, [canGoBack]);

  function finishPick(value: Pick["value"]) {
    if (pick) send({ type: "picked", call: pick.call, value });
    setPick(null);
  }

  return (
    <View style={{ flex: 1, paddingTop: top, backgroundColor: bar?.color }}>
      {bar ? <StatusBar style={bar.dark ? "light" : "dark"} /> : null}
      {failure ? (
        <Text style={{ padding: 24, color: "#888" }}>{failure}</Text>
      ) : (
        <PikaWebView
          ref={page}
          style={{ flex: 1 }}
          origin={origin ?? ""}
          path={path}
          script={bridgeScript}
          onLocation={({ nativeEvent }) => {
            if (nativeEvent.path === "/sign-in") void endSession();
          }}
          onFail={({ nativeEvent }) => setFailure(nativeEvent.reason)}
          onMessage={({ nativeEvent }) => {
            const message = JSON.parse(nativeEvent.data) as PageMessage;
            if (message.type === "canGoBack") setCanGoBack(message.value);
            if (message.type === "servers") router.push("/servers");
            if (message.type === "close") router.back();
            if (message.type === "bar") setBar((pageBar.last = message));
            if (message.type === "pickModel") setPick(message);
          }}
        />
      )}
      {pick ? (
        <PickSheet sections={modelSections(pick.models, pick.value, finishPick)} onClose={() => finishPick(pick.value)} />
      ) : null}
    </View>
  );
}
