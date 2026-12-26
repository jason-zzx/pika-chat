import { useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  PikaWebView,
  type FileChooserRequestEvent,
  type PikaWebViewRef,
} from "../../../modules/pika-webview";
import {
  ArrowBackIcon,
  RefreshIcon,
  WarningIcon,
} from "../../components/Icons";
import { getMessages, resolveEmbedTitle } from "../../i18n";
import { buildBridgeScript } from "../../lib/bridge-script";
import { isAuthPath } from "../../lib/cold-start";
import { usePikaTheme } from "../../theme/PikaThemeProvider";

type EmbedSettingsOverlayProps = {
  origin: string;
  serverName: string;
  appVersion: string;
  connectedSince: number;
  href: string;
  onClose: () => void;
  onUnauthorized: () => void;
  onFileChooserRequest: (event: FileChooserRequestEvent) => void;
  backHandlerRef: React.MutableRefObject<(() => boolean) | null>;
};

export function EmbedSettingsOverlay({
  origin,
  serverName,
  appVersion,
  connectedSince,
  href,
  onClose,
  onUnauthorized,
  onFileChooserRequest,
  backHandlerRef,
}: EmbedSettingsOverlayProps) {
  const { colors, dynamicCss } = usePikaTheme();
  const insets = useSafeAreaInsets();
  const t = getMessages();
  const webRef = useRef<PikaWebViewRef>(null);
  const canGoBackRef = useRef(false);
  const [currentPath, setCurrentPath] = useState(href);
  const [failedReason, setFailedReason] = useState<string | null>(null);
  const initialDynamicCssRef = useRef(dynamicCss);

  const script = useMemo(
    () =>
      buildBridgeScript({
        role: "embed",
        serverName,
        appVersion,
        connectedSince,
        initialDynamicCss: initialDynamicCssRef.current,
      }),
    [serverName, appVersion, connectedSince],
  );

  function triggerBack() {
    if (canGoBackRef.current && !failedReason) {
      void webRef.current?.postMessage(JSON.stringify({ type: "back" }));
      return true;
    }
    onClose();
    return true;
  }

  backHandlerRef.current = triggerBack;

  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: colors.surface, zIndex: 30 },
      ]}
    >
      <View
        style={[
          styles.topBar,
          {
            paddingTop: insets.top,
            paddingLeft: 8 + insets.left,
            paddingRight: 8 + insets.right,
            height: 60 + insets.top,
            backgroundColor: colors.surfaceContainer,
            borderBottomColor: colors.outlineVariant,
          },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.common.back}
          onPress={triggerBack}
          style={styles.backBtn}
        >
          <ArrowBackIcon size={22} color={colors.onSurface} />
        </Pressable>
        <Text
          numberOfLines={1}
          style={[styles.title, { color: colors.onSurface }]}
        >
          {resolveEmbedTitle(currentPath)}
        </Text>
      </View>

      <View style={styles.flex1}>
        <PikaWebView
          ref={webRef}
          style={styles.flex1}
          pageRole="embed"
          origin={origin}
          path={href}
          script={script}
          dynamicCss={dynamicCss}
          onLocation={(e) => {
            const path = e.nativeEvent.path;
            setCurrentPath(path);
            if (isAuthPath(path)) {
              onClose();
              onUnauthorized();
            }
          }}
          onMessage={(e) => {
            const msg = JSON.parse(e.nativeEvent.data) as {
              type?: string;
              value?: boolean;
            };
            if (msg.type === "canGoBack") {
              canGoBackRef.current = Boolean(msg.value);
            }
          }}
          onFail={(e) => {
            canGoBackRef.current = false;
            setFailedReason(e.nativeEvent.reason);
          }}
          onFileChooserRequest={(e) => onFileChooserRequest(e.nativeEvent)}
        />

        {failedReason ? (
          <View
            style={[
              StyleSheet.absoluteFill,
              styles.failOverlay,
              {
                backgroundColor: colors.surface,
                paddingLeft: 24 + insets.left,
                paddingRight: 24 + insets.right,
              },
            ]}
          >
            <WarningIcon size={36} color={colors.error} />
            <Text style={[styles.failTitle, { color: colors.onSurface }]}>
              {failedReason === "renderer"
                ? t.chat.rendererCrashedTitle
                : t.chat.loadFailedTitle}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setFailedReason(null);
                void webRef.current?.reload();
              }}
              style={[styles.retryBtn, { backgroundColor: colors.primary }]}
            >
              <RefreshIcon size={18} color={colors.onPrimary} />
              <Text style={[styles.retryText, { color: colors.onPrimary }]}>
                {t.common.retry}
              </Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  title: {
    flex: 1,
    fontSize: 18,
    fontWeight: "600",
    paddingRight: 16,
  },
  flex1: {
    flex: 1,
  },
  failOverlay: {
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 14,
  },
  failTitle: {
    fontSize: 17,
    fontWeight: "600",
    textAlign: "center",
  },
  retryBtn: {
    minHeight: 48,
    borderRadius: 999,
    paddingHorizontal: 22,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  retryText: {
    fontSize: 15,
    fontWeight: "600",
  },
});
