import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import PikaWebViewModule, {
  PikaImageZoomView,
} from "../../../modules/pika-webview";
import {
  CheckIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  EditIcon,
  RefreshIcon,
  ShareIcon,
} from "../../components/Icons";
import { useMessages } from "../../i18n";
import { usePikaTheme } from "../../theme/PikaThemeProvider";

type ImagePreviewOverlayProps = {
  origin: string;
  request: MobileImagePreviewRequest | null;
  onResolve: (result: { action: "edit" } | null) => void;
};

export function ImagePreviewOverlay({
  origin,
  request,
  onResolve,
}: ImagePreviewOverlayProps) {
  const { setSystemBarOverride } = usePikaTheme();
  const insets = useSafeAreaInsets();
  const t = useMessages();

  const [filePath, setFilePath] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [dragProgress, setDragProgress] = useState(0);
  const [copyStatus, setCopyStatus] = useState<"idle" | "ok" | "error">("idle");

  useEffect(() => {
    if (copyStatus === "idle") return;
    const id = setTimeout(() => setCopyStatus("idle"), 1600);
    return () => clearTimeout(id);
  }, [copyStatus]);

  // Force dark immersive status/navigation bars while preview is open.
  useEffect(() => {
    if (!request) return;
    setSystemBarOverride({ dark: true, backgroundColor: "#0b0c0e" });
    return () => setSystemBarOverride(null);
  }, [request, setSystemBarOverride]);

  useEffect(() => {
    if (!request) {
      setFilePath(null);
      setLoading(false);
      setFailed(false);
      setChromeVisible(true);
      setDragProgress(0);
      setCopyStatus("idle");
      return;
    }
    let active = true;
    setLoading(true);
    setFailed(false);
    setFilePath(null);
    setCopyStatus("idle");
    void PikaWebViewModule.fetchPreviewImage(
      origin,
      request.url,
      request.filename,
    )
      .then((path) => {
        if (!active) return;
        setFilePath(path);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setFailed(true);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [origin, request, retryCount]);

  if (!request) return null;

  async function handleCopy() {
    if (!filePath) return;
    try {
      await PikaWebViewModule.copyImageToClipboard(filePath);
      setCopyStatus("ok");
    } catch {
      setCopyStatus("error");
    }
  }

  const backdropAlpha = Math.max(0.15, 1 - dragProgress * 0.85);
  const showChrome = chromeVisible && dragProgress < 0.05;

  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        styles.overlay,
        { backgroundColor: `rgba(11, 12, 14, ${backdropAlpha})` },
      ]}
    >
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#FFFFFF" />
        </View>
      ) : failed ? (
        <View style={styles.center}>
          <Text style={styles.errorText}>{t.sheets.imageLoadFailed}</Text>
          <Pressable
            onPress={() => setRetryCount((c) => c + 1)}
            style={styles.retryBtn}
          >
            <RefreshIcon size={18} color="#FFFFFF" />
            <Text style={styles.retryText}>{t.common.retry}</Text>
          </Pressable>
        </View>
      ) : filePath ? (
        <PikaImageZoomView
          style={StyleSheet.absoluteFill}
          filePath={filePath}
          onTap={() => setChromeVisible((v) => !v)}
          onDismissDrag={(e) => setDragProgress(e.nativeEvent.progress)}
          onDismiss={() => onResolve(null)}
          onError={() => setFailed(true)}
        />
      ) : null}

      {showChrome ? (
        <View
          style={[
            styles.topBar,
            {
              paddingTop: insets.top + 4,
              paddingLeft: 8 + insets.left,
              paddingRight: 8 + insets.right,
              height: 60 + insets.top,
            },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t.common.close}
            onPress={() => onResolve(null)}
            style={styles.iconHit}
          >
            <CloseIcon size={24} color="#FFFFFF" />
          </Pressable>
          <Text numberOfLines={1} style={styles.filename}>
            {request.filename}
          </Text>
          <View style={styles.spacer} />
        </View>
      ) : null}

      {showChrome && filePath ? (
        <View
          style={[
            styles.bottomBar,
            {
              paddingBottom: Math.max(insets.bottom, 16) + 8,
              paddingLeft: insets.left,
              paddingRight: insets.right,
            },
          ]}
        >
          <View style={styles.actionPill}>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void handleCopy();
              }}
              style={({ pressed }) => [
                styles.actionBtn,
                pressed && { opacity: 0.75 },
              ]}
            >
              {copyStatus === "ok" ? (
                <CheckIcon size={20} color="#A7F3D0" />
              ) : (
                <CopyIcon size={20} color="#FFFFFF" />
              )}
              <Text style={styles.actionLabel}>
                {copyStatus === "ok"
                  ? t.sheets.copiedImage
                  : copyStatus === "error"
                    ? t.sheets.copyImageFailed
                    : t.sheets.copyImage}
              </Text>
            </Pressable>

            {request.canEdit ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => onResolve({ action: "edit" })}
                style={({ pressed }) => [
                  styles.actionBtn,
                  pressed && { opacity: 0.75 },
                ]}
              >
                <EditIcon size={20} color="#FFFFFF" />
                <Text style={styles.actionLabel}>{t.sheets.editImage}</Text>
              </Pressable>
            ) : null}

            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void PikaWebViewModule.saveLocalFile(filePath);
              }}
              style={({ pressed }) => [
                styles.actionBtn,
                pressed && { opacity: 0.75 },
              ]}
            >
              <DownloadIcon size={20} color="#FFFFFF" />
              <Text style={styles.actionLabel}>{t.sheets.saveImage}</Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void PikaWebViewModule.shareLocalFile(filePath);
              }}
              style={({ pressed }) => [
                styles.actionBtn,
                pressed && { opacity: 0.75 },
              ]}
            >
              <ShareIcon size={20} color="#FFFFFF" />
              <Text style={styles.actionLabel}>{t.sheets.shareImage}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    zIndex: 60,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
  },
  errorText: {
    color: "#E5E7EB",
    fontSize: 15,
  },
  retryBtn: {
    minHeight: 48,
    paddingHorizontal: 20,
    borderRadius: 999,
    backgroundColor: "rgba(255,255,255,0.16)",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  retryText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "600",
  },
  topBar: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(11, 12, 14, 0.6)",
    flexDirection: "row",
    alignItems: "center",
  },
  iconHit: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  filename: {
    flex: 1,
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "500",
    textAlign: "center",
  },
  spacer: {
    width: 48,
  },
  bottomBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    paddingTop: 12,
  },
  actionPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginHorizontal: 8,
    borderRadius: 28,
    backgroundColor: "rgba(24, 26, 30, 0.88)",
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  actionBtn: {
    flexShrink: 1,
    minWidth: 64,
    minHeight: 52,
    paddingHorizontal: 4,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
  },
  actionLabel: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "500",
    textAlign: "center",
  },
});
