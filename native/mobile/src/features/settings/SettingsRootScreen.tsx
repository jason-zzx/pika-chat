import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  ChevronRightIcon,
  ExtensionIcon,
  FolderIcon,
  GlobeIcon,
  InfoIcon,
  LayersIcon,
  LinkIcon,
  ShieldIcon,
  SparklesIcon,
  TuneIcon,
  UsersIcon,
} from "../../components/Icons";
import { PressableRipple } from "../../components/PressableRipple";
import { ScreenTopBar } from "../../components/ScreenTopBar";
import { useMessages } from "../../i18n";
import { getModelPreferences, type SessionUser } from "../../lib/api";
import type { WorkspaceOverlay } from "../../lib/embed-invalidation";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import { cardSurface, centeredColumnStyle } from "../../theme/tokens";

type SettingsRootScreenProps = {
  origin: string;
  user: SessionUser;
  appVersion: string;
  onBack: () => void;
  onOpenOverlay: (overlay: WorkspaceOverlay) => void;
};

type MenuRow = {
  title: string;
  summary?: string;
  icon: ReactNode;
  overlay: WorkspaceOverlay;
};

type MenuGroup = {
  title: string;
  rows: MenuRow[];
};

export function SettingsRootScreen({
  origin,
  user,
  appVersion,
  onBack,
  onOpenOverlay,
}: SettingsRootScreenProps) {
  const theme = usePikaTheme();
  const { colors } = theme;
  const insets = useSafeAreaInsets();
  const t = useMessages();

  const modelPrefsQuery = useQuery({
    queryKey: ["model-preferences", origin, user.id],
    queryFn: () => getModelPreferences(origin),
    staleTime: 30_000,
  });

  const modeLabel =
    theme.mode === "light"
      ? t.hub.themeLight
      : theme.mode === "dark"
        ? t.hub.themeDark
        : t.hub.themeSystem;
  const presetLabel = t.settings.presets[theme.preset] ?? theme.preset;
  const generalSummary = `${modeLabel} · ${presetLabel}`;
  const chatModelSummary =
    modelPrefsQuery.data?.chat?.modelId ?? t.common.auto;

  const isAdmin = user.role === "admin" || user.role === "super_admin";
  const iconColor = colors.onSurfaceVariant;

  const groups: MenuGroup[] = [
    {
      title: t.settings.groupPreferences,
      rows: [
        {
          title: t.settings.general,
          summary: generalSummary,
          icon: <TuneIcon size={18} color={iconColor} />,
          overlay: { kind: "settings-general" },
        },
        {
          title: t.settings.models,
          summary: chatModelSummary,
          icon: <SparklesIcon size={18} color={iconColor} />,
          overlay: { kind: "settings-models" },
        },
      ],
    },
    {
      title: t.settings.groupCapabilities,
      rows: [
        {
          title: t.settings.providers,
          icon: <LayersIcon size={18} color={iconColor} />,
          overlay: { kind: "embed", href: "/settings/providers" },
        },
        {
          title: t.settings.search,
          icon: <GlobeIcon size={18} color={iconColor} />,
          overlay: { kind: "embed", href: "/settings/search" },
        },
        {
          title: t.settings.extensions,
          icon: <ExtensionIcon size={18} color={iconColor} />,
          overlay: { kind: "embed", href: "/settings/extensions" },
        },
      ],
    },
    {
      title: t.settings.groupDataAccount,
      rows: [
        {
          title: t.settings.files,
          icon: <FolderIcon size={18} color={iconColor} />,
          overlay: { kind: "embed", href: "/settings/files" },
        },
        {
          title: t.settings.shares,
          icon: <LinkIcon size={18} color={iconColor} />,
          overlay: { kind: "settings-shares" },
        },
        {
          title: t.settings.account,
          icon: <ShieldIcon size={18} color={iconColor} />,
          overlay: { kind: "settings-account" },
        },
        ...(isAdmin
          ? [
              {
                title: t.settings.users,
                icon: <UsersIcon size={18} color={iconColor} />,
                overlay: { kind: "embed", href: "/settings/users" } as const,
              },
            ]
          : []),
      ],
    },
    {
      title: t.settings.groupAbout,
      rows: [
        {
          title: t.settings.about,
          summary: `v${appVersion}`,
          icon: <InfoIcon size={18} color={iconColor} />,
          overlay: { kind: "settings-about" },
        },
      ],
    },
  ];

  const cardStyle = cardSurface(colors);

  return (
    <View style={[styles.flex1, { backgroundColor: colors.surface }]}>
      <ScreenTopBar onBack={onBack} />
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
          <Text style={[styles.largeTitle, { color: colors.onSurface }]}>
            {t.settings.title}
          </Text>

          {groups.map((group) => (
            <View key={group.title} style={styles.groupBlock}>
              <Text
                style={[styles.groupTitle, { color: colors.onSurfaceVariant }]}
              >
                {group.title}
              </Text>
              <View style={[styles.card, cardStyle]}>
                {group.rows.map((row, idx) => (
                  <View key={row.title}>
                    {idx > 0 ? (
                      <View
                        style={[
                          styles.divider,
                          { backgroundColor: colors.outlineVariant },
                        ]}
                      />
                    ) : null}
                    <PressableRipple
                      accessibilityRole="button"
                      onPress={() => onOpenOverlay(row.overlay)}
                      style={styles.row}
                    >
                      <View
                        style={[
                          styles.rowIconTile,
                          { backgroundColor: colors.surfaceContainerHigh },
                        ]}
                      >
                        {row.icon}
                      </View>
                      <Text
                        numberOfLines={1}
                        style={[styles.rowTitle, { color: colors.onSurface }]}
                      >
                        {row.title}
                      </Text>
                      {row.summary ? (
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.rowSummary,
                            { color: colors.onSurfaceVariant },
                          ]}
                        >
                          {row.summary}
                        </Text>
                      ) : (
                        <View style={styles.flex1} />
                      )}
                      <ChevronRightIcon
                        size={18}
                        color={colors.onSurfaceVariant}
                      />
                    </PressableRipple>
                  </View>
                ))}
              </View>
            </View>
          ))}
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
    paddingTop: 2,
  },
  inner: {
    gap: 18,
  },
  largeTitle: {
    fontSize: 26,
    fontWeight: "700",
    letterSpacing: -0.3,
    paddingHorizontal: 4,
    paddingBottom: 4,
  },
  groupBlock: {
    gap: 8,
  },
  groupTitle: {
    fontSize: 12,
    fontWeight: "600",
    letterSpacing: 0.2,
    paddingHorizontal: 6,
  },
  card: {
    overflow: "hidden",
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 58,
    opacity: 0.5,
  },
  row: {
    minHeight: 56,
    paddingLeft: 14,
    paddingRight: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  rowIconTile: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  rowTitle: {
    fontSize: 15.5,
    fontWeight: "500",
    flexShrink: 0,
  },
  rowSummary: {
    flex: 1,
    textAlign: "right",
    fontSize: 13,
    fontVariant: ["tabular-nums"],
  },
});
