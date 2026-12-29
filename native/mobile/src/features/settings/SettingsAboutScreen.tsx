import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Linking,
  ScrollView,
  StyleSheet,
  Text,
  ToastAndroid,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import PikaWebViewModule from "../../../modules/pika-webview";
import {
  CopyIcon,
  ExternalLinkIcon,
  PikaLogoMark,
} from "../../components/Icons";
import { PillButton } from "../../components/PillButton";
import { PressableRipple } from "../../components/PressableRipple";
import { ScreenTopBar } from "../../components/ScreenTopBar";
import { useMessages } from "../../i18n";
import { checkServerHealth, CONNECT_TIMEOUT_MS } from "../../lib/api";
import {
  fetchNewerRelease,
  GITHUB_ISSUES_URL,
  GITHUB_LICENSE_URL,
  GITHUB_RELEASES_URL,
  GITHUB_REPO_URL,
} from "../../lib/updates";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import { cardSurface, centeredColumnStyle } from "../../theme/tokens";

type SettingsAboutScreenProps = {
  origin: string;
  appVersion: string;
  onBack: () => void;
};

export function SettingsAboutScreen({
  origin,
  appVersion,
  onBack,
}: SettingsAboutScreenProps) {
  const { colors } = usePikaTheme();
  const insets = useSafeAreaInsets();
  const t = useMessages();
  const ab = t.settings.aboutScreen;

  const healthQuery = useQuery({
    queryKey: ["server-health", origin],
    queryFn: () => checkServerHealth(origin, { timeoutMs: CONNECT_TIMEOUT_MS }),
    staleTime: 30_000,
  });

  const updateCheck = useMutation({
    mutationFn: () => fetchNewerRelease(appVersion),
  });
  const newerRelease = updateCheck.data;

  const serverVersion = healthQuery.data?.version;
  const serverVersionLabel = healthQuery.isPending
    ? ab.loadingVersion
    : serverVersion
      ? `v${serverVersion}`
      : ab.unknownVersion;

  async function handleCopyVersion() {
    const serverPart = serverVersion ? `v${serverVersion}` : "unknown";
    const text = `Pika Chat (server ${serverPart}, client v${appVersion})`;
    await PikaWebViewModule.copyTextToClipboard(text);
    ToastAndroid.show(t.common.copied, ToastAndroid.SHORT);
  }

  const links = [
    { label: ab.githubRepo, url: GITHUB_REPO_URL },
    { label: ab.releasesLink, url: GITHUB_RELEASES_URL },
    { label: ab.issuesLink, url: GITHUB_ISSUES_URL },
  ];
  const cardStyle = cardSurface(colors);

  return (
    <View style={[styles.flex1, { backgroundColor: colors.surface }]}>
      <ScreenTopBar title={t.settings.about} onBack={onBack} />
      <ScrollView
        style={styles.flex1}
        contentContainerStyle={[
          styles.content,
          {
            paddingLeft: 16 + insets.left,
            paddingRight: 16 + insets.right,
            paddingBottom: 32 + insets.bottom,
          },
        ]}
      >
        <View style={[styles.inner, centeredColumnStyle]}>
          {/* Brand Header */}
          <View style={styles.brandBlock}>
            <PikaLogoMark size={64} />
            <Text style={[styles.brandName, { color: colors.onSurface }]}>
              Pika Chat
            </Text>
            <Text
              style={[styles.brandTagline, { color: colors.onSurfaceVariant }]}
            >
              {ab.tagline}
            </Text>
          </View>

          {/* Version Info */}
          <View style={styles.section}>
            <Text
              style={[styles.sectionTitle, { color: colors.onSurfaceVariant }]}
            >
              {ab.versionSection}
            </Text>
            <View style={[styles.card, cardStyle]}>
              <View style={styles.kvRow}>
                <Text style={[styles.rowLabel, { color: colors.onSurface }]}>
                  {ab.clientVersion}
                </Text>
                <Text
                  style={[
                    styles.versionValue,
                    { color: colors.onSurfaceVariant },
                  ]}
                >
                  {`v${appVersion}`}
                </Text>
              </View>
              <View
                style={[
                  styles.divider,
                  { backgroundColor: colors.outlineVariant },
                ]}
              />
              <View style={styles.kvRow}>
                <Text style={[styles.rowLabel, { color: colors.onSurface }]}>
                  {ab.serverVersion}
                </Text>
                <Text
                  style={[
                    styles.versionValue,
                    { color: colors.onSurfaceVariant },
                  ]}
                >
                  {serverVersionLabel}
                </Text>
              </View>
              <View
                style={[
                  styles.divider,
                  { backgroundColor: colors.outlineVariant },
                ]}
              />
              <PressableRipple
                accessibilityRole="button"
                onPress={() => {
                  void handleCopyVersion();
                }}
                style={styles.actionRowBtn}
              >
                <CopyIcon size={18} color={colors.primary} />
                <Text style={[styles.actionLink, { color: colors.primary }]}>
                  {ab.copyVersion}
                </Text>
              </PressableRipple>
            </View>
          </View>

          {/* Manual Update Check */}
          <View style={styles.section}>
            <Text
              style={[styles.sectionTitle, { color: colors.onSurfaceVariant }]}
            >
              {ab.updateSection}
            </Text>
            <View style={[styles.card, styles.updateCard, cardStyle]}>
              <PillButton
                label={
                  updateCheck.isPending ? ab.checkingUpdates : ab.checkUpdates
                }
                pending={updateCheck.isPending}
                onPress={() => updateCheck.mutate()}
              />

              {newerRelease === null ? (
                <Text
                  style={[
                    styles.statusText,
                    { color: colors.onSurfaceVariant },
                  ]}
                >
                  {ab.upToDate(appVersion)}
                </Text>
              ) : newerRelease ? (
                <View style={styles.updateResultBox}>
                  <Text style={[styles.statusText, { color: colors.primary }]}>
                    {ab.updateAvailable(newerRelease.version)}
                  </Text>
                  <PillButton
                    label={ab.downloadUpdate}
                    variant="outlined"
                    color={colors.primary}
                    icon={ExternalLinkIcon}
                    onPress={() => {
                      void Linking.openURL(newerRelease.url);
                    }}
                  />
                </View>
              ) : updateCheck.isError ? (
                <View style={styles.updateResultBox}>
                  <Text style={[styles.statusText, { color: colors.error }]}>
                    {ab.updateCheckFailed}
                  </Text>
                  <PillButton
                    label={ab.openReleases}
                    variant="outlined"
                    icon={ExternalLinkIcon}
                    onPress={() => {
                      void Linking.openURL(GITHUB_RELEASES_URL);
                    }}
                  />
                </View>
              ) : null}
            </View>
          </View>

          {/* Project Links */}
          <View style={styles.section}>
            <Text
              style={[styles.sectionTitle, { color: colors.onSurfaceVariant }]}
            >
              {ab.linksSection}
            </Text>
            <View style={[styles.card, cardStyle]}>
              {links.map((link, idx) => (
                <View key={link.url}>
                  {idx > 0 ? (
                    <View
                      style={[
                        styles.divider,
                        { backgroundColor: colors.outlineVariant },
                      ]}
                    />
                  ) : null}
                  <PressableRipple
                    accessibilityRole="link"
                    onPress={() => {
                      void Linking.openURL(link.url);
                    }}
                    style={styles.kvRow}
                  >
                    <Text
                      style={[styles.rowLabel, { color: colors.onSurface }]}
                    >
                      {link.label}
                    </Text>
                    <ExternalLinkIcon
                      size={18}
                      color={colors.onSurfaceVariant}
                    />
                  </PressableRipple>
                </View>
              ))}
            </View>
          </View>

          <PressableRipple
            accessibilityRole="link"
            onPress={() => {
              void Linking.openURL(GITHUB_LICENSE_URL);
            }}
            style={styles.footerBtn}
          >
            <Text
              style={[styles.footerText, { color: colors.onSurfaceVariant }]}
            >
              {ab.licenseFooter}
            </Text>
          </PressableRipple>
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
    paddingTop: 20,
  },
  inner: {
    gap: 20,
  },
  brandBlock: {
    alignItems: "center",
    gap: 8,
    paddingVertical: 8,
  },
  brandName: {
    fontSize: 22,
    fontWeight: "700",
  },
  brandTagline: {
    fontSize: 14,
    textAlign: "center",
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
  updateCard: {
    padding: 16,
    gap: 12,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 16,
    opacity: 0.5,
  },
  kvRow: {
    minHeight: 54,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  rowLabel: {
    fontSize: 15,
    fontWeight: "500",
  },
  versionValue: {
    fontSize: 14,
    fontVariant: ["tabular-nums"],
  },
  actionRowBtn: {
    minHeight: 52,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  actionLink: {
    fontSize: 14,
    fontWeight: "600",
  },
  updateResultBox: {
    gap: 10,
    alignItems: "center",
  },
  statusText: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: "center",
  },
  footerBtn: {
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  footerText: {
    fontSize: 12,
  },
});
