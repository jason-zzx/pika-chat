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
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  ToastAndroid,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import PikaWebViewModule from "../../../modules/pika-webview";
import { CheckIcon } from "../../components/Icons";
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
        bubble: toRgbHex(dynamicMaterial.primaryContainer),
        accent: toRgbHex(dynamicMaterial.primary),
        outline: toRgbHex(dynamicMaterial.outlineVariant),
      };
    }
    const palette = PRESET_PALETTES[presetName][theme.resolvedScheme];
    return {
      surface: palette.surface,
      bubble: palette.primaryContainer,
      accent: palette.primary,
      outline: palette.outlineVariant,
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
        {/* Appearance Mode */}
        <View style={styles.section}>
          <Text
            style={[styles.sectionTitle, { color: colors.onSurfaceVariant }]}
          >
            {gs.appearanceSection}
          </Text>
          <View
            style={[
              styles.card,
              styles.cardPad,
              { backgroundColor: colors.surfaceContainerLow },
            ]}
          >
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

        {/* Color Theme (4x2 Swatch Grid) */}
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
              return (
                <Pressable
                  key={presetName}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    void onUpdateAppearance({ preset: presetName });
                  }}
                  style={({ pressed }) => [
                    styles.swatchCard,
                    {
                      backgroundColor: colors.surfaceContainerLow,
                      borderColor: selected
                        ? colors.primary
                        : colors.outlineVariant,
                      borderWidth: selected ? 2 : StyleSheet.hairlineWidth,
                      opacity: pressed ? 0.82 : 1,
                    },
                  ]}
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
                        styles.swatchBubble,
                        { backgroundColor: sw.bubble },
                      ]}
                    />
                    <View
                      style={[
                        styles.swatchDot,
                        { backgroundColor: sw.accent },
                      ]}
                    />
                    {selected ? (
                      <View
                        style={[
                          styles.swatchCheck,
                          { backgroundColor: colors.primary },
                        ]}
                      >
                        <CheckIcon size={12} color={colors.onPrimary} />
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
                  {presetName === "default" && SUPPORTS_DYNAMIC_COLOR ? (
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.dynamicTag,
                        { color: colors.onSurfaceVariant },
                      ]}
                    >
                      {gs.dynamicBadge}
                    </Text>
                  ) : null}
                </Pressable>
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
            style={[
              styles.card,
              styles.cardPad,
              { backgroundColor: colors.surfaceContainerLow, gap: 10 },
            ]}
          >
            <View style={styles.sliderLabels}>
              <Text
                style={[styles.sliderEdge, { color: colors.onSurfaceVariant }]}
              >
                {gs.sizeSmall}
              </Text>
              <Text
                style={[styles.sliderValue, { color: colors.primary }]}
              >{`${previewFontSize}px`}</Text>
              <Text
                style={[styles.sliderEdge, { color: colors.onSurfaceVariant }]}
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
                  borderColor: colors.outlineVariant,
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
          <View
            style={[
              styles.card,
              { backgroundColor: colors.surfaceContainerLow },
            ]}
          >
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
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      void handleSelectLocale(opt.value);
                    }}
                    style={({ pressed }) => [
                      styles.radioRow,
                      pressed && { opacity: 0.78 },
                    ]}
                  >
                    <View
                      style={[
                        styles.radioOuter,
                        {
                          borderColor: active ? colors.primary : colors.outline,
                        },
                      ]}
                    >
                      {active ? (
                        <View
                          style={[
                            styles.radioInner,
                            { backgroundColor: colors.primary },
                          ]}
                        />
                      ) : null}
                    </View>
                    <Text
                      style={[
                        styles.rowTitle,
                        {
                          color: colors.onSurface,
                          fontWeight: active ? "600" : "400",
                        },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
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
          <View
            style={[
              styles.card,
              { backgroundColor: colors.surfaceContainerLow },
            ]}
          >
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
                  { backgroundColor: colors.surfaceContainerHigh },
                ]}
              >
                <Text
                  style={[styles.deniedText, { color: colors.onSurfaceVariant }]}
                >
                  {gs.notificationsDeniedHint}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void PikaWebViewModule.openNotificationSettings();
                  }}
                  style={({ pressed }) => [
                    styles.deniedBtn,
                    {
                      borderColor: colors.outline,
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}
                >
                  <Text
                    style={[styles.deniedBtnText, { color: colors.primary }]}
                  >
                    {gs.openNotificationSettings}
                  </Text>
                </Pressable>
              </View>
            ) : null}

            <View
              style={[
                styles.divider,
                { backgroundColor: colors.outlineVariant },
              ]}
            />

            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void handleClearWebCache();
              }}
              style={({ pressed }) => [
                styles.deviceRow,
                pressed && { opacity: 0.78 },
              ]}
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
            </Pressable>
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
    gap: 20,
  },
  section: {
    gap: 8,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: "600",
    paddingHorizontal: 8,
  },
  card: {
    borderRadius: 20,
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
    borderRadius: 16,
    padding: 8,
    alignItems: "center",
    gap: 6,
  },
  swatchPreview: {
    width: "100%",
    height: 44,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 6,
    justifyContent: "space-between",
    position: "relative",
  },
  swatchBubble: {
    width: "70%",
    height: 12,
    borderRadius: 6,
  },
  swatchDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    alignSelf: "flex-end",
  },
  swatchCheck: {
    position: "absolute",
    top: 4,
    right: 4,
    width: 18,
    height: 18,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  swatchLabel: {
    fontSize: 12,
    textAlign: "center",
  },
  dynamicTag: {
    fontSize: 10,
    textAlign: "center",
    marginTop: -4,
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
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    gap: 4,
  },
  previewTitle: {
    fontSize: 11,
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
    gap: 14,
  },
  radioOuter: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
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
    minHeight: 48,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    justifyContent: "center",
  },
  deniedBtnText: {
    fontSize: 13,
    fontWeight: "600",
  },
});
