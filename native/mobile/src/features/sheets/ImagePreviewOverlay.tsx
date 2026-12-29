import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Animated,
  Easing,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import PikaWebViewModule, {
  PikaImageZoomView,
} from "../../../modules/pika-webview";
import { GradientFade } from "../../components/GradientFade";
import {
  CheckIcon,
  CloseIcon,
  CopyIcon,
  DownloadIcon,
  EditIcon,
  RefreshIcon,
  ShareIcon,
} from "../../components/Icons";
import { PressableRipple } from "../../components/PressableRipple";
import { useMessages } from "../../i18n";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import { MOTION, TOP_BAR_MIN_HEIGHT } from "../../theme/tokens";
import { useReduceMotion } from "../../theme/useReduceMotion";

const DARK_RIPPLE = "rgba(255, 255, 255, 0.22)";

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
  const chromeAnim = useRef(new Animated.Value(1)).current;
  const chromeShift = useReduceMotion() ? 0 : 12;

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
      chromeAnim.setValue(1);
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
  }, [origin, request, retryCount, chromeAnim]);

  const showChrome = Boolean(request) && chromeVisible && dragProgress < 0.05;

  useEffect(() => {
    if (!request) return;
    Animated.timing(chromeAnim, {
      toValue: showChrome ? 1 : 0,
      duration: MOTION.chromeFadeMs,
      easing: Easing.bezier(0.2, 0, 0, 1),
      useNativeDriver: true,
    }).start();
  }, [request, showChrome, chromeAnim]);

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
  const topTranslateY = chromeAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-chromeShift, 0],
  });
  const bottomTranslateY = chromeAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [chromeShift, 0],
  });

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
          <PressableRipple
            rippleColor={DARK_RIPPLE}
            onPress={() => setRetryCount((c) => c + 1)}
            style={styles.retryBtn}
          >
            <RefreshIcon size={18} color="#FFFFFF" />
            <Text style={styles.retryText}>{t.common.retry}</Text>
          </PressableRipple>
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

      <Animated.View
        pointerEvents={showChrome ? "box-none" : "none"}
        style={[
          styles.topBarWrap,
          {
            opacity: chromeAnim,
            transform: [{ translateY: topTranslateY }],
          },
        ]}
      >
        <GradientFade
          color="#0b0c0e"
          direction="bottom-to-top"
          opacity={0.78}
          style={StyleSheet.absoluteFill}
        />
        <View
          style={[
            styles.topBar,
            {
              paddingTop: insets.top + 4,
              paddingLeft: 8 + insets.left,
              paddingRight: 8 + insets.right,
              minHeight: TOP_BAR_MIN_HEIGHT + insets.top + 12,
            },
          ]}
        >
          <PressableRipple
            borderless
            rippleColor={DARK_RIPPLE}
            accessibilityRole="button"
            accessibilityLabel={t.common.close}
            onPress={() => onResolve(null)}
            style={styles.iconHit}
          >
            <CloseIcon size={24} color="#FFFFFF" />
          </PressableRipple>
          <Text numberOfLines={1} style={styles.filename}>
            {request.filename}
          </Text>
          <View style={styles.spacer} />
        </View>
      </Animated.View>

      {filePath ? (
        <Animated.View
          pointerEvents={showChrome ? "box-none" : "none"}
          style={[
            styles.bottomBarWrap,
            {
              opacity: chromeAnim,
              transform: [{ translateY: bottomTranslateY }],
            },
          ]}
        >
          <GradientFade
            color="#0b0c0e"
            direction="top-to-bottom"
            opacity={0.78}
            style={StyleSheet.absoluteFill}
          />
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
              <PressableRipple
                rippleColor={DARK_RIPPLE}
                accessibilityRole="button"
                onPress={() => {
                  void handleCopy();
                }}
                style={styles.actionBtn}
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
              </PressableRipple>

              {request.canEdit ? (
                <PressableRipple
                  rippleColor={DARK_RIPPLE}
                  accessibilityRole="button"
                  onPress={() => onResolve({ action: "edit" })}
                  style={styles.actionBtn}
                >
                  <EditIcon size={20} color="#FFFFFF" />
                  <Text style={styles.actionLabel}>{t.sheets.editImage}</Text>
                </PressableRipple>
              ) : null}

              <PressableRipple
                rippleColor={DARK_RIPPLE}
                accessibilityRole="button"
                onPress={() => {
                  void PikaWebViewModule.saveLocalFile(filePath);
                }}
                style={styles.actionBtn}
              >
                <DownloadIcon size={20} color="#FFFFFF" />
                <Text style={styles.actionLabel}>{t.sheets.saveImage}</Text>
              </PressableRipple>

              <PressableRipple
                rippleColor={DARK_RIPPLE}
                accessibilityRole="button"
                onPress={() => {
                  void PikaWebViewModule.shareLocalFile(filePath);
                }}
                style={styles.actionBtn}
              >
                <ShareIcon size={20} color="#FFFFFF" />
                <Text style={styles.actionLabel}>{t.sheets.shareImage}</Text>
              </PressableRipple>
            </View>
          </View>
        </Animated.View>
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
    borderRadius: 999,
    overflow: "hidden",
    backgroundColor: "rgba(255,255,255,0.16)",
    minHeight: 48,
    paddingHorizontal: 20,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  retryText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "600",
  },
  topBarWrap: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingBottom: 12,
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
  bottomBarWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  },
  bottomBar: {
    alignItems: "center",
    paddingTop: 20,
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
    borderRadius: 20,
    overflow: "hidden",
    flexShrink: 1,
    minWidth: 64,
    minHeight: 52,
    paddingHorizontal: 6,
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
