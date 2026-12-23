import { router } from "expo-router";

import { bridgeScript, pageBar, type PageMessage } from "../bridge";
import { PikaWebView } from "../../modules/pika-webview";
import { resetTo, useServers } from "../server";

const AUTH_PATHS = ["/sign-in", "/sign-up", "/setup", "/two-factor"];

export default function SignIn() {
  const { origin } = useServers();
  return (
    <PikaWebView
      style={{ flex: 1 }}
      origin={origin ?? ""}
      path="/sign-in"
      script={bridgeScript}
      onMessage={({ nativeEvent }) => {
        const message = JSON.parse(nativeEvent.data) as PageMessage;
        if (message.type === "bar") pageBar.last = message;
        if (message.type === "servers") router.push("/servers");
      }}
      onLocation={({ nativeEvent }) => {
        if (!AUTH_PATHS.includes(nativeEvent.path)) resetTo("/topics");
      }}
    />
  );
}
