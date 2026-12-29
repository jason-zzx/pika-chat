import {
  Host,
  SegmentedButton,
  SingleChoiceSegmentedButtonRow,
  Slider,
  Switch,
  Text as ComposeText,
  useMaterialColors,
} from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  PermissionsAndroid,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  ToastAndroid,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import PikaWebViewModule from "../../../modules/pika-webview";
import { CheckIcon } from "../../components/Icons";
import { PillButton } from "../../components/PillButton";
import { PressableRipple } from "../../components/PressableRipple";
import { ScreenTopBar } from "../../components/ScreenTopBar";
import { useLocale, useMessages } from "../../i18n";
import {
  buildChatSizeCookie,
  buildLocaleCookie,
  CHAT_SIZE_PX,
  DEFAULT_CHAT_SIZE,
  parseChatSizeCookie,
  readNotificationsEnabled,
  writeNotificationsEnabled,
  type AppLocale,
  type ChatSizeStep,
  type ThemeMode,
} from "../../lib/storage";
import { toRgbHex } from "../../theme/dynamic-tokens";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import { PRESET_PALETTES } from "../../theme/presets.generated";
import { cardSurface, centeredColumnStyle, RADIUS } from "../../theme/tokens";

const PRESET_ORDER = [
  "default",
  "paper",
  "graphite",
  "ocean",
  "forest",
  "rose",
  "violet",
  "teal",
] as const;

const SUPPORTS_DYNAMIC_COLOR = Number(Platform.Version) >= 31;

type SettingsGeneralScreenProps = {
  origin: string;
  onBack: () => void;
  onUpdateAppearance: (next: {
    mode?: ThemeMode;
    preset?: string;
  }) => Promise<void>;
  onRefreshChat: () => void;
};

export function SettingsGeneralScreen({
  origin,
  onBack,
  onUpdateAppearance,
  onRefreshChat,
}: SettingsGeneralScreenProps) {
  const theme = usePikaTheme();
  const { colors } = theme;
  const insets = useSafeAreaInsets();
  const { locale, setAppLocale } = useLocale();
  const t = useMessages();
  const gs = t.settings.generalScreen;

  const dynamicMaterial = useMaterialColors({
    colorScheme: theme.resolvedScheme,
  });

  const [chatSize, setChatSize] = useState<ChatSizeStep>(DEFAULT_CHAT_SIZE);
  const chatSizeRef = useRef<ChatSizeStep>(DEFAULT_CHAT_SIZE);

  const [prefNotifications, setPrefNotifications] = useState(true);
  const [systemNotifications, setSystemNotifications] = useState(true);

  const refreshNotificationStatus = useCallback(async () => {
    const [pref, sys] = await Promise.all([
      readNotificationsEnabled(),
      PikaWebViewModule.areNotificationsEnabled(),
    ]);
    setPrefNotifications(pref);
    setSystemNotifications(sys);
  }, []);

  useEffect(() => {
    void PikaWebViewModule.getCookie(origin).then((cookie) => {
      const step = parseChatSizeCookie(cookie);
      setChatSize(step);
      chatSizeRef.current = step;
    });
    void refreshNotificationStatus();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void refreshNotificationStatus();
      }
    });
    return () => {
      sub.remove();
    };
  }, [origin, refreshNotificationStatus]);

  async function commitChatSize(step: ChatSizeStep) {
    await PikaWebViewModule.setCookies(origin, [buildChatSizeCookie(step)]);
    onRefreshChat();
  }

  async function handleSelectLocale(next: AppLocale) {
    if (next === locale) return;
    await setAppLocale(next);
    await PikaWebViewModule.setCookies(origin, [buildLocaleCookie(next)]);
    onRefreshChat();
  }

  async function handleToggleNotifications(next: boolean) {
    if (!next) {
      setPrefNotifications(false);
      await writeNotificationsEnabled(false);
      return;
    }
    let sysEnabled = await PikaWebViewModule.areNotificationsEnabled();
    if (!sysEnabled && Number(Platform.Version) >= 33) {
      await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
      );
      sysEnabled = await PikaWebViewModule.areNotificationsEnabled();
    }
    setPrefNotifications(true);
    setSystemNotifications(sysEnabled);
    await writeNotificationsEnabled(true);
  }

  async function handleClearWebCache() {
    await PikaWebViewModule.clearWebCache();
    ToastAndroid.show(gs.clearCacheDone, ToastAndroid.SHORT);
  }

  function getSwatchColors(presetName: (typeof PRESET_ORDER)[number]) {
    if (presetName === "default") {
      return {
        surface: toRgbHex(dynamicMaterial.surface),
        card: toRgbHex(
          theme.resolvedScheme === "light"
            ? dynamicMaterial.surfaceContainerLowest
            : dynamicMaterial.surfaceContainerLow,
        ),
        bubble: toRgbHex(dynamicMaterial.primaryContainer),
        accent: toRgbHex(dynamicMaterial.primary),
        outline: toRgbHex(dynamicMaterial.outlineVariant),
        onSurface: toRgbHex(dynamicMaterial.onSurface),
      };
    }
    const palette = PRESET_PALETTES[presetName][theme.resolvedScheme];
    return {
      surface: palette.surface,
      card: palette.surfaceContainerLow,
      bubble: palette.primaryContainer,
      accent: palette.primary,
      outline: palette.outlineVariant,
      onSurface: palette.onSurface,
    };
  }

  const effectiveNotifications = prefNotifications && systemNotifications;
  const previewFontSize = CHAT_SIZE_PX[chatSize];
  const modeOptions: { mode: ThemeMode; label: string }[] = [
    { mode: "light", label: t.hub.themeLight },
    { mode: "dark", label: t.hub.themeDark },
    { mode: "system", label: t.hub.themeSystem },
  ];

  const languageOptions: { value: AppLocale; label: string }[] = [
    { value: "zh-CN", label: "简体中文" },
    { value: "en", label: "English" },
  ];

  const cardStyle = cardSurface(colors);

  return (
    <View style={[styles.flex1, { backgroundColor: colors.surface }]}>
      <ScreenTopBar title={t.settings.general} onBack={onBack} />
      <ScrollView
        style={styles.flex1}
        contentContainerStyle={[
          styles.content,
          {
            paddingLeft: 16 + insets.left,
            paddingRight: 16 + insets.right,
            paddingBottom: 28 + insets.bottom,
          },
        ]}
      >
        <View style={[styles.inner, centeredColumnStyle]}>
          {/* Appearance Mode */}
          <View style={styles.section}>
            <Text
              style={[styles.sectionTitle, { color: colors.onSurfaceVariant }]}
            >
              {gs.appearanceSection}
            </Text>
            <View style={[styles.card, styles.cardPad, cardStyle]}>
              <Host
                matchContents={{ vertical: true }}
                colorScheme={theme.resolvedScheme}
                colorOverrides={theme.colorOverrides}
              >
                <SingleChoiceSegmentedButtonRow modifiers={[fillMaxWidth()]}>
                  {modeOptions.map((opt) => (
                    <SegmentedButton
                      key={opt.mode}
                      selected={theme.mode === opt.mode}
                      onClick={() => {
                        void onUpdateAppearance({ mode: opt.mode });
                      }}
                    >
                      <SegmentedButton.Label>
                        <ComposeText>{opt.label}</ComposeText>
                      </SegmentedButton.Label>
                    </SegmentedButton>
                  ))}
                </SingleChoiceSegmentedButtonRow>
              </Host>
            </View>
          </View>

          {/* Color Theme (4x2 strictly equal-height Swatch Grid) */}
          <View style={styles.section}>
            <Text
              style={[styles.sectionTitle, { color: colors.onSurfaceVariant }]}
            >
              {gs.themeSection}
            </Text>
            <View style={styles.swatchGrid}>
              {PRESET_ORDER.map((presetName) => {
                const selected = theme.preset === presetName;
                const sw = getSwatchColors(presetName);
                const showDynamic =
                  presetName === "default" && SUPPORTS_DYNAMIC_COLOR;
                return (
                  <PressableRipple
                    key={presetName}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      void onUpdateAppearance({ preset: presetName });
                    }}
                    style={[cardStyle, styles.swatchCard]}
                  >
                    <View
                      style={[
                        styles.swatchPreview,
                        {
                          backgroundColor: sw.surface,
                          borderColor: sw.outline,
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.swatchMiniTop,
                          { borderBottomColor: sw.outline },
                        ]}
                      >
                        <View
                          style={[
                            styles.swatchMiniDot,
                            { backgroundColor: sw.accent },
                          ]}
                        />
                      </View>
                      <View style={styles.swatchMiniChat}>
                        <View
                          style={[
                            styles.swatchAiBubble,
                            {
                              backgroundColor: sw.card,
                              borderColor: sw.outline,
                            },
                          ]}
                        />
                        <View
                          style={[
                            styles.swatchUserBubble,
                            { backgroundColor: sw.bubble },
                          ]}
                        />
                      </View>
                      {showDynamic ? (
                        <View
                          style={[
                            styles.dynamicBadge,
                            {
                              backgroundColor: sw.card,
                              borderColor: sw.outline,
                            },
                          ]}
                        >
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.dynamicTag,
                              { color: sw.onSurface },
                            ]}
                          >
                            {gs.dynamicBadge}
                          </Text>
                        </View>
                      ) : null}
                      {selected ? (
                        <View
                          style={[
                            styles.swatchCheck,
                            { backgroundColor: colors.primary },
                          ]}
                        >
                          <CheckIcon size={10} color={colors.onPrimary} />
                        </View>
                      ) : null}
                    </View>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.swatchLabel,
                        {
                          color: selected ? colors.primary : colors.onSurface,
                          fontWeight: selected ? "600" : "500",
                        },
                      ]}
                    >
                      {t.settings.presets[presetName]}
                    </Text>
                    {selected ? (
                      <View
                        style={[
                          StyleSheet.absoluteFill,
                          styles.swatchActiveRing,
                          { borderColor: colors.primary },
                        ]}
                      />
                    ) : null}
                  </PressableRipple>
                );
              })}
            </View>
          </View>

          {/* Chat Font Size (Cookie-only) */}
          <View style={styles.section}>
            <Text
              style={[styles.sectionTitle, { color: colors.onSurfaceVariant }]}
            >
              {gs.chatSizeSection}
            </Text>
            <View
              style={[styles.card, styles.cardPad, cardStyle, { gap: 10 }]}
            >
              <View style={styles.sliderLabels}>
                <Text
                  style={[
                    styles.sliderEdge,
                    { color: colors.onSurfaceVariant },
                  ]}
                >
                  {gs.sizeSmall}
                </Text>
                <Text
                  style={[styles.sliderValue, { color: colors.primary }]}
                >{`${previewFontSize}px`}</Text>
                <Text
                  style={[
                    styles.sliderEdge,
                    { color: colors.onSurfaceVariant },
                  ]}
                >
                  {gs.sizeLarge}
                </Text>
              </View>
              <Host
                matchContents={{ vertical: true }}
                colorScheme={theme.resolvedScheme}
                colorOverrides={theme.colorOverrides}
              >
                <Slider
                  value={chatSize}
                  min={1}
                  max={4}
                  steps={2}
                  modifiers={[fillMaxWidth()]}
                  onValueChange={(val) => {
                    const nextStep = Math.round(val) as ChatSizeStep;
                    chatSizeRef.current = nextStep;
                    setChatSize(nextStep);
                  }}
                  onValueChangeFinished={() => {
                    void commitChatSize(chatSizeRef.current);
                  }}
                />
              </Host>
              <View
                style={[
                  styles.previewBox,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.cardBorder,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.previewTitle,
                    { color: colors.onSurfaceVariant },
                  ]}
                >
                  {gs.sizePreviewTitle}
                </Text>
                <Text
                  style={{
                    color: colors.onSurface,
                    fontSize: previewFontSize,
                    lineHeight: Math.round(previewFontSize * 1.55),
                  }}
                >
                  {gs.sizePreviewText}
                </Text>
              </View>
            </View>
          </View>

          {/* Interface Language */}
          <View style={styles.section}>
            <Text
              style={[styles.sectionTitle, { color: colors.onSurfaceVariant }]}
            >
              {gs.languageSection}
            </Text>
            <View style={[styles.card, cardStyle]}>
              {languageOptions.map((opt, idx) => {
                const active = locale === opt.value;
                return (
                  <View key={opt.value}>
                    {idx > 0 ? (
                      <View
                        style={[
                          styles.divider,
                          { backgroundColor: colors.outlineVariant },
                        ]}
                      />
                    ) : null}
                    <PressableRipple
                      accessibilityRole="radio"
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        void handleSelectLocale(opt.value);
                      }}
                      style={[
                        styles.radioRow,
                        active && { backgroundColor: colors.activeWash },
                      ]}
                    >
                      <Text
                        style={[
                          styles.rowTitle,
                          styles.flex1,
                          {
                            color: colors.onSurface,
                            fontWeight: active ? "600" : "400",
                          },
                        ]}
                      >
                        {opt.label}
                      </Text>
                      {active ? (
                        <CheckIcon size={20} color={colors.primary} />
                      ) : null}
                    </PressableRipple>
                  </View>
                );
              })}
            </View>
          </View>

          {/* This Device: Notifications & Clear Web Cache */}
          <View style={styles.section}>
            <Text
              style={[styles.sectionTitle, { color: colors.onSurfaceVariant }]}
            >
              {gs.deviceSection}
            </Text>
            <View style={[styles.card, cardStyle]}>
              <View style={styles.deviceRow}>
                <View style={styles.deviceTextCol}>
                  <Text style={[styles.rowTitle, { color: colors.onSurface }]}>
                    {gs.notificationsTitle}
                  </Text>
                  <Text
                    style={[styles.rowDesc, { color: colors.onSurfaceVariant }]}
                  >
                    {gs.notificationsDesc}
                  </Text>
                </View>
                <Host
                  matchContents
                  colorScheme={theme.resolvedScheme}
                  colorOverrides={theme.colorOverrides}
                >
                  <Switch
                    value={effectiveNotifications}
                    colors={{
                      uncheckedThumbColor: colors.onSurfaceVariant,
                      uncheckedBorderColor: colors.onSurfaceVariant,
                    }}
                    onCheckedChange={(val) => {
                      void handleToggleNotifications(val);
                    }}
                  />
                </Host>
              </View>

              {prefNotifications && !systemNotifications ? (
                <View
                  style={[
                    styles.deniedBanner,
                    { backgroundColor: colors.errorContainer },
                  ]}
                >
                  <Text
                    style={[
                      styles.deniedText,
                      { color: colors.onErrorContainer },
                    ]}
                  >
                    {gs.notificationsDeniedHint}
                  </Text>
                  <PillButton
                    label={gs.openNotificationSettings}
                    variant="outlined"
                    compact
                    color={colors.onErrorContainer}
                    style={styles.deniedBtn}
                    onPress={() => {
                      void PikaWebViewModule.openNotificationSettings();
                    }}
                  />
                </View>
              ) : null}

              <View
                style={[
                  styles.divider,
                  { backgroundColor: colors.outlineVariant },
                ]}
              />

              <PressableRipple
                accessibilityRole="button"
                onPress={() => {
                  void handleClearWebCache();
                }}
                style={styles.deviceRow}
              >
                <View style={styles.deviceTextCol}>
                  <Text style={[styles.rowTitle, { color: colors.onSurface }]}>
                    {gs.clearCacheTitle}
                  </Text>
                  <Text
                    style={[styles.rowDesc, { color: colors.onSurfaceVariant }]}
                  >
                    {gs.clearCacheDesc}
                  </Text>
                </View>
              </PressableRipple>
            </View>
          </View>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex1: {
    flex: 1,
  },
  content: {
    paddingTop: 12,
  },
  inner: {
    gap: 20,
  },
  section: {
    gap: 8,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: "600",
    letterSpacing: 0.2,
    paddingHorizontal: 6,
  },
  card: {
    overflow: "hidden",
  },
  cardPad: {
    padding: 14,
  },
  swatchGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
  },
  swatchCard: {
    width: "22.5%",
    flexGrow: 1,
    minWidth: 74,
    borderRadius: RADIUS.md,
    overflow: "hidden",
    padding: 7,
    alignItems: "center",
    gap: 6,
  },
  // Sits inside the 1dp card border.
  swatchActiveRing: {
    borderRadius: RADIUS.md - 1,
    borderWidth: 2,
  },
  swatchPreview: {
    width: "100%",
    height: 52,
    borderRadius: 10,
    borderWidth: 1,
    overflow: "hidden",
    position: "relative",
  },
  swatchMiniTop: {
    height: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 5,
    flexDirection: "row",
    alignItems: "center",
  },
  swatchMiniDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  swatchMiniChat: {
    flex: 1,
    padding: 5,
    justifyContent: "space-between",
  },
  swatchAiBubble: {
    width: "62%",
    height: 10,
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
  },
  swatchUserBubble: {
    width: "50%",
    height: 10,
    borderRadius: 4,
    alignSelf: "flex-end",
  },
  dynamicBadge: {
    position: "absolute",
    left: 3,
    bottom: 3,
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 3,
    paddingVertical: 1,
  },
  dynamicTag: {
    fontSize: 8.5,
    fontWeight: "600",
    lineHeight: 11,
  },
  swatchCheck: {
    position: "absolute",
    top: 3,
    right: 3,
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  swatchLabel: {
    fontSize: 12,
    textAlign: "center",
  },
  sliderLabels: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 4,
  },
  sliderEdge: {
    fontSize: 12,
  },
  sliderValue: {
    fontSize: 13,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  previewBox: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    gap: 4,
  },
  previewTitle: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 16,
    opacity: 0.5,
  },
  radioRow: {
    minHeight: 54,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: "500",
  },
  rowDesc: {
    fontSize: 13,
    lineHeight: 18,
  },
  deviceRow: {
    minHeight: 62,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  deviceTextCol: {
    flex: 1,
    gap: 2,
  },
  deniedBanner: {
    marginHorizontal: 14,
    marginBottom: 14,
    borderRadius: 14,
    padding: 12,
    gap: 10,
  },
  deniedText: {
    fontSize: 13,
    lineHeight: 18,
  },
  deniedBtn: {
    alignSelf: "flex-start",
  },
});
