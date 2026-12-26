import Constants from "expo-constants";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import PikaWebViewModule, {
  PikaSwipeDeck,
  PikaWebView,
  type AttachmentMode,
  type FileChooserRequestEvent,
  type PikaWebViewRef,
  type PikaWebViewRole,
} from "../../modules/pika-webview";
import { AttachmentMenuSheet } from "../components/AttachmentMenuSheet";
import { getMessages } from "../i18n";
import {
  checkServerHealth,
  ensureMobileEmbedCookie,
  getAccountPreferences,
  isServerCompatible,
} from "../lib/api";
import {
  buildBridgeScript,
  type NativeToWebMessage,
  type WebToNativeMessage,
} from "../lib/bridge-script";
import { normalizeOrigin, type ThemeMode } from "../lib/storage";
import { usePikaTheme } from "../theme/PikaThemeProvider";

const PRESETS = [
  "default",
  "paper",
  "graphite",
  "ocean",
  "forest",
  "rose",
  "violet",
  "teal",
] as const;

const MODES: readonly ThemeMode[] = ["system", "light", "dark"];

type OverlayState = {
  role: Extract<PikaWebViewRole, "embed" | "auth">;
  path: string;
} | null;

/**
 * P1 verification workspace mounting the real native `PikaSwipeDeck` (Hub +
 * persistent `ChatPage`) alongside ephemeral `embed` / `auth` overlays, theme
 * synchronization, profile checks, and `@expo/ui` attachment menu.
 * Replaced by the full Hub & workspace in P2.
 */
export default function FoundationVerificationScreen() {
  const theme = usePikaTheme();
  const insets = useSafeAreaInsets();
  const t = getMessages().debug;
  const appVersion = Constants.expoConfig?.version ?? "1.3.0";

  const [originInput, setOriginInput] = useState("http://localhost:3101");
  const [activeOrigin, setActiveOrigin] = useState<string | null>(null);
  const [connectedSince, setConnectedSince] = useState(() => Date.now());
  const [hubOpen, setHubOpen] = useState(true);
  const [overlay, setOverlay] = useState<OverlayState>(null);
  const [chatCanGoBack, setChatCanGoBack] = useState(false);
  const [overlayCanGoBack, setOverlayCanGoBack] = useState(false);
  const [fileChooser, setFileChooser] =
    useState<FileChooserRequestEvent | null>(null);
  const [overlayFailed, setOverlayFailed] = useState<string | null>(null);
  const [statusLog, setStatusLog] = useState("Ready");

  const chatRef = useRef<PikaWebViewRef>(null);
  const overlayRef = useRef<PikaWebViewRef>(null);
  const initialDynamicCssRef = useRef(theme.dynamicCss);
  initialDynamicCssRef.current = theme.dynamicCss;

  const sendToWeb = useCallback(
    (ref: React.RefObject<PikaWebViewRef | null>, msg: NativeToWebMessage) => {
      void ref.current?.postMessage(JSON.stringify(msg));
    },
    [],
  );

  const chatScript = useMemo(() => {
    if (!activeOrigin) return "";
    return buildBridgeScript({
      role: "chat",
      serverName: new URL(activeOrigin).host,
      appVersion,
      connectedSince,
      initialDynamicCss: initialDynamicCssRef.current,
    });
  }, [activeOrigin, appVersion, connectedSince]);

  const overlayScript = useMemo(() => {
    if (!activeOrigin || !overlay) return "";
    return buildBridgeScript({
      role: overlay.role,
      serverName: new URL(activeOrigin).host,
      appVersion,
      connectedSince,
      initialDynamicCss: initialDynamicCssRef.current,
    });
  }, [activeOrigin, overlay, appVersion, connectedSince]);

  const connectOrigin = useCallback(
    async (raw: string) => {
      const normalized = normalizeOrigin(raw);
      if (!normalized) {
        setStatusLog(`Invalid URL: ${raw}`);
        return;
      }
      setOriginInput(normalized);
      await ensureMobileEmbedCookie(normalized);
      setConnectedSince(Date.now());
      if (activeOrigin === normalized) {
        void chatRef.current?.reload();
      } else {
        setActiveOrigin(normalized);
      }
      setOverlay(null);
      setOverlayFailed(null);
      setChatCanGoBack(false);
      setHubOpen(false);
      setStatusLog(`Connected ${normalized}`);
    },
    [activeOrigin],
  );

  const handleCheckHealth = useCallback(async () => {
    const normalized = normalizeOrigin(originInput);
    if (!normalized) return setStatusLog("Invalid URL");
    try {
      const health = await checkServerHealth(normalized);
      setStatusLog(
        `health ok=${health.ok} v=${health.version ?? "?"} mobileApi=${health.mobileApi ?? "none"} compatible=${isServerCompatible(health)}`,
      );
    } catch (err) {
      setStatusLog(`health failed: ${String(err)}`);
    }
  }, [originInput]);

  const handleReadPrefs = useCallback(async () => {
    const target = activeOrigin ?? normalizeOrigin(originInput);
    if (!target) return;
    try {
      const prefs = await getAccountPreferences(target);
      setStatusLog(
        `prefs mode=${prefs.themeMode} preset=${prefs.themePreset}`,
      );
    } catch (err) {
      setStatusLog(`prefs failed: ${String(err)}`);
    }
  }, [activeOrigin, originInput]);

  const handleClearProfile = useCallback(async () => {
    const target = activeOrigin ?? normalizeOrigin(originInput);
    if (!target) return;
    await PikaWebViewModule.closeChatPage();
    await PikaWebViewModule.clearProfile(target);
    setActiveOrigin(null);
    setOverlay(null);
    setStatusLog(`Cleared profile for ${target}`);
  }, [activeOrigin, originInput]);

  const handleChatMessage = useCallback((raw: string) => {
    let msg: WebToNativeMessage;
    try {
      msg = JSON.parse(raw) as WebToNativeMessage;
    } catch {
      return;
    }
    if (msg.type === "canGoBack") {
      setChatCanGoBack(msg.value);
      return;
    }
    if (msg.type === "openHub") {
      setHubOpen(true);
      return;
    }
    if (msg.type === "openNativeRoute") {
      setOverlayCanGoBack(false);
      setOverlayFailed(null);
      setOverlay({ role: "embed", path: msg.href });
      setStatusLog(`openNativeRoute -> ${msg.href}`);
      return;
    }
    setStatusLog(`chat msg: ${msg.type}`);
  }, []);

  const handleOverlayMessage = useCallback((raw: string) => {
    let msg: WebToNativeMessage;
    try {
      msg = JSON.parse(raw) as WebToNativeMessage;
    } catch {
      return;
    }
    if (msg.type === "canGoBack") {
      setOverlayCanGoBack(msg.value);
      return;
    }
    setStatusLog(`overlay msg: ${msg.type}`);
  }, []);

  // Hardware Back stack for P1 verification:
  // Overlay (in-page sub-route first, then close) -> Hub -> Chat overlays -> Exit
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (overlay) {
        if (overlayCanGoBack) {
          sendToWeb(overlayRef, { type: "back" });
        } else {
          setOverlay(null);
          setOverlayCanGoBack(false);
        }
        return true;
      }
      if (hubOpen && activeOrigin) {
        setHubOpen(false);
        return true;
      }
      if (chatCanGoBack) {
        sendToWeb(chatRef, { type: "back" });
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [overlay, overlayCanGoBack, hubOpen, activeOrigin, chatCanGoBack, sendToWeb]);

  const handleAttachmentSelect = useCallback(
    (requestId: number, mode: AttachmentMode) => {
      setFileChooser(null);
      void PikaWebViewModule.resolveFileChooser(requestId, mode);
    },
    [],
  );

  const handleAttachmentCancel = useCallback((requestId: number) => {
    setFileChooser(null);
    void PikaWebViewModule.cancelFileChooser(requestId);
  }, []);

  const cardBg = theme.topInsetColor;

  return (
    <View style={[styles.root, { backgroundColor: theme.surfaceColor }]}>
      <PikaSwipeDeck
        style={StyleSheet.absoluteFill}
        open={hubOpen || !activeOrigin}
        swipeEnabled={Boolean(activeOrigin) && !overlay}
        onOpenChange={(e) => setHubOpen(e.nativeEvent.open)}
      >
        {/* Child 0: P1 Verification Hub */}
        <ScrollView
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: theme.surfaceColor },
          ]}
          contentContainerStyle={{
            paddingTop: insets.top + 16,
            paddingBottom: insets.bottom + 24,
            paddingHorizontal: 16,
            gap: 12,
          }}
        >
          <Text style={[styles.title, { color: theme.onSurfaceColor }]}>
            {t.hubTitle}
          </Text>

          <View style={[styles.card, { backgroundColor: cardBg }]}>
            <TextInput
              value={originInput}
              onChangeText={setOriginInput}
              placeholder={t.originPlaceholder}
              placeholderTextColor="#888"
              autoCapitalize="none"
              autoCorrect={false}
              style={[
                styles.input,
                {
                  color: theme.onSurfaceColor,
                  borderColor: theme.primaryColor,
                },
              ]}
            />
            <View style={styles.row}>
              <Pressable
                style={[styles.btn, { backgroundColor: theme.primaryColor }]}
                onPress={() => void connectOrigin(originInput)}
              >
                <Text style={styles.btnText}>{t.connect}</Text>
              </Pressable>
              <Pressable
                style={[styles.btn, { backgroundColor: theme.primaryColor }]}
                onPress={() => void connectOrigin("http://localhost:3101")}
              >
                <Text style={styles.btnText}>:3101</Text>
              </Pressable>
              <Pressable
                style={[styles.btn, { backgroundColor: theme.primaryColor }]}
                onPress={() => void connectOrigin("http://localhost:3102")}
              >
                <Text style={styles.btnText}>:3102</Text>
              </Pressable>
            </View>
          </View>

          <View style={[styles.card, { backgroundColor: cardBg }]}>
            <Text style={[styles.label, { color: theme.onSurfaceColor }]}>
              {t.themeLabel}: {theme.mode} / {theme.effectivePreset}
            </Text>
            <View style={styles.row}>
              {MODES.map((m) => (
                <Pressable
                  key={m}
                  style={[
                    styles.chip,
                    {
                      borderColor: theme.primaryColor,
                      backgroundColor:
                        theme.mode === m ? theme.primaryColor : "transparent",
                    },
                  ]}
                  onPress={() => void theme.setPreference({ mode: m })}
                >
                  <Text
                    style={{
                      color: theme.mode === m ? "#fff" : theme.onSurfaceColor,
                      fontSize: 13,
                    }}
                  >
                    {m}
                  </Text>
                </Pressable>
              ))}
            </View>
            {/* Horizontal ScrollView tests that left-swiping a horizontal rail inside Hub does not close Hub. */}
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.row}
            >
              {PRESETS.map((p) => (
                <Pressable
                  key={p}
                  style={[
                    styles.chip,
                    {
                      borderColor: theme.primaryColor,
                      backgroundColor:
                        theme.effectivePreset === p
                          ? theme.primaryColor
                          : "transparent",
                    },
                  ]}
                  onPress={() => void theme.setPreference({ preset: p })}
                >
                  <Text
                    style={{
                      color:
                        theme.effectivePreset === p
                          ? "#fff"
                          : theme.onSurfaceColor,
                      fontSize: 13,
                    }}
                  >
                    {p}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>

          <View style={[styles.card, { backgroundColor: cardBg }]}>
            <View style={styles.row}>
              <Pressable
                style={[styles.btn, { backgroundColor: theme.primaryColor }]}
                onPress={() => void handleCheckHealth()}
              >
                <Text style={styles.btnText}>{t.checkHealth}</Text>
              </Pressable>
              <Pressable
                style={[styles.btn, { backgroundColor: theme.primaryColor }]}
                onPress={() => void handleReadPrefs()}
              >
                <Text style={styles.btnText}>{t.readPrefs}</Text>
              </Pressable>
              <Pressable
                style={[styles.btn, { backgroundColor: theme.primaryColor }]}
                onPress={() => void handleClearProfile()}
              >
                <Text style={styles.btnText}>{t.clearProfile}</Text>
              </Pressable>
            </View>
            {activeOrigin ? (
              <View style={styles.row}>
                <Pressable
                  style={[styles.btn, { backgroundColor: theme.primaryColor }]}
                  onPress={() => setHubOpen(false)}
                >
                  <Text style={styles.btnText}>{t.openChat}</Text>
                </Pressable>
                <Pressable
                  style={[styles.btn, { backgroundColor: theme.primaryColor }]}
                  onPress={() => {
                    setOverlayCanGoBack(false);
                    setOverlayFailed(null);
                    setOverlay({ role: "embed", path: "/settings/providers" });
                  }}
                >
                  <Text style={styles.btnText}>{t.openEmbed}</Text>
                </Pressable>
                <Pressable
                  style={[styles.btn, { backgroundColor: theme.primaryColor }]}
                  onPress={() => {
                    setOverlayCanGoBack(false);
                    setOverlayFailed(null);
                    setOverlay({ role: "auth", path: "/sign-in" });
                  }}
                >
                  <Text style={styles.btnText}>{t.openAuth}</Text>
                </Pressable>
                <Pressable
                  style={[styles.btn, { backgroundColor: theme.primaryColor }]}
                  onPress={() =>
                    sendToWeb(chatRef, {
                      type: "hostEvent",
                      event: { type: "refresh" },
                    })
                  }
                >
                  <Text style={styles.btnText}>{t.refreshWeb}</Text>
                </Pressable>
              </View>
            ) : null}
          </View>

          <View style={[styles.card, { backgroundColor: cardBg }]}>
            <Text style={[styles.label, { color: theme.onSurfaceColor }]}>
              {t.lastEvent}: {statusLog}
            </Text>
          </View>
        </ScrollView>

        {/* Child 1: Persistent Chat PikaWebView */}
        <View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: theme.surfaceColor },
          ]}
        >
          {activeOrigin ? (
            <PikaWebView
              ref={chatRef}
              style={StyleSheet.absoluteFill}
              pageRole="chat"
              origin={activeOrigin}
              path="/"
              script={chatScript}
              topInsetColor={theme.topInsetColor}
              dynamicCss={theme.dynamicCss}
              onMessage={(e) => handleChatMessage(e.nativeEvent.data)}
              onLocation={(e) => setStatusLog(`chat loc: ${e.nativeEvent.path}`)}
              onFail={(e) => {
                setStatusLog(`chat fail: ${e.nativeEvent.reason}`);
                setHubOpen(true);
              }}
              onFileChooserRequest={(e) => setFileChooser(e.nativeEvent)}
            />
          ) : null}
        </View>
      </PikaSwipeDeck>

      {/* Ephemeral embed / auth WebView overlay */}
      {activeOrigin && overlay ? (
        <View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: theme.surfaceColor },
          ]}
        >
          {overlay.role === "embed" ? (
            <View
              style={[
                styles.embedTopBar,
                {
                  paddingTop: insets.top,
                  height: 60 + insets.top,
                  backgroundColor: theme.topInsetColor,
                },
              ]}
            >
              <Pressable
                style={styles.backBtn}
                onPress={() => {
                  if (overlayCanGoBack) {
                    sendToWeb(overlayRef, { type: "back" });
                  } else {
                    setOverlay(null);
                    setOverlayCanGoBack(false);
                  }
                }}
              >
                <Text style={{ color: theme.onSurfaceColor, fontSize: 16 }}>
                  {t.closeOverlay}
                </Text>
              </Pressable>
              <Text
                numberOfLines={1}
                style={[styles.embedTitle, { color: theme.onSurfaceColor }]}
              >
                {overlay.path}
              </Text>
            </View>
          ) : null}
          <PikaWebView
            ref={overlayRef}
            style={styles.flex1}
            pageRole={overlay.role}
            origin={activeOrigin}
            path={overlay.path}
            script={overlayScript}
            topInsetColor={
              overlay.role === "auth" ? theme.topInsetColor : undefined
            }
            dynamicCss={theme.dynamicCss}
            onMessage={(e) => handleOverlayMessage(e.nativeEvent.data)}
            onLocation={(e) => {
              const loc = e.nativeEvent.path;
              setOverlayFailed(null);
              setStatusLog(`${overlay.role} loc: ${loc}`);
              const isAuthRoute =
                loc.startsWith("/sign-") ||
                loc.startsWith("/two-factor") ||
                loc.startsWith("/setup");
              if (overlay.role === "auth" && !isAuthRoute) {
                setOverlay(null);
                setHubOpen(false);
              }
            }}
            onFail={(e) => {
              setStatusLog(`overlay fail: ${e.nativeEvent.reason}`);
              setOverlayFailed(e.nativeEvent.reason);
            }}
            onFileChooserRequest={(e) => setFileChooser(e.nativeEvent)}
          />
          {overlayFailed ? (
            <View
              style={[
                styles.retryBanner,
                {
                  bottom: insets.bottom + 24,
                  backgroundColor: cardBg,
                },
              ]}
            >
              <Text style={[styles.label, { color: theme.onSurfaceColor }]}>
                {overlayFailed}
              </Text>
              <Pressable
                style={[styles.btn, { backgroundColor: theme.primaryColor }]}
                onPress={() => {
                  setOverlayFailed(null);
                  void overlayRef.current?.reload();
                }}
              >
                <Text style={styles.btnText}>Retry</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ) : null}

      <AttachmentMenuSheet
        request={fileChooser}
        onSelect={handleAttachmentSelect}
        onCancel={handleAttachmentCancel}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex1: { flex: 1 },
  title: { fontSize: 20, fontWeight: "600" },
  label: { fontSize: 14, fontWeight: "500" },
  card: {
    borderRadius: 20,
    padding: 14,
    gap: 10,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    alignItems: "center",
  },
  btn: {
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 44,
    justifyContent: "center",
  },
  btnText: {
    color: "#ffffff",
    fontSize: 13,
    fontWeight: "600",
  },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 40,
    justifyContent: "center",
  },
  embedTopBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    gap: 8,
  },
  backBtn: {
    minWidth: 48,
    minHeight: 48,
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  embedTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: "600",
  },
  retryBanner: {
    position: "absolute",
    left: 16,
    right: 16,
    borderRadius: 16,
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
});
