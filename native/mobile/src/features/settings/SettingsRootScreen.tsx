import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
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
import { ScreenTopBar } from "../../components/ScreenTopBar";
import { useMessages } from "../../i18n";
import { getModelPreferences, type SessionUser } from "../../lib/api";
import type { WorkspaceOverlay } from "../../lib/embed-invalidation";
import { usePikaTheme } from "../../theme/PikaThemeProvider";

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
          icon: <TuneIcon size={22} color={iconColor} />,
          overlay: { kind: "settings-general" },
        },
        {
          title: t.settings.models,
          summary: chatModelSummary,
          icon: <SparklesIcon size={22} color={iconColor} />,
          overlay: { kind: "settings-models" },
        },
      ],
    },
    {
      title: t.settings.groupCapabilities,
      rows: [
        {
          title: t.settings.providers,
          icon: <LayersIcon size={22} color={iconColor} />,
          overlay: { kind: "embed", href: "/settings/providers" },
        },
        {
          title: t.settings.search,
          icon: <GlobeIcon size={22} color={iconColor} />,
          overlay: { kind: "embed", href: "/settings/search" },
        },
        {
          title: t.settings.extensions,
          icon: <ExtensionIcon size={22} color={iconColor} />,
          overlay: { kind: "embed", href: "/settings/extensions" },
        },
      ],
    },
    {
      title: t.settings.groupDataAccount,
      rows: [
        {
          title: t.settings.files,
          icon: <FolderIcon size={22} color={iconColor} />,
          overlay: { kind: "embed", href: "/settings/files" },
        },
        {
          title: t.settings.shares,
          icon: <LinkIcon size={22} color={iconColor} />,
          overlay: { kind: "settings-shares" },
        },
        {
          title: t.settings.account,
          icon: <ShieldIcon size={22} color={iconColor} />,
          overlay: { kind: "settings-account" },
        },
        ...(isAdmin
          ? [
              {
                title: t.settings.users,
                icon: <UsersIcon size={22} color={iconColor} />,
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
          icon: <InfoIcon size={22} color={iconColor} />,
          overlay: { kind: "settings-about" },
        },
      ],
    },
  ];

  return (
    <View style={[styles.flex1, { backgroundColor: colors.surface }]}>
      <ScreenTopBar title={t.settings.title} onBack={onBack} />
      <ScrollView
        style={styles.flex1}
        contentContainerStyle={[
          styles.content,
          {
            paddingLeft: 16 + insets.left,
            paddingRight: 16 + insets.right,
            paddingBottom: 24 + insets.bottom,
          },
        ]}
      >
        {groups.map((group) => (
          <View key={group.title} style={styles.groupBlock}>
            <Text
              style={[styles.groupTitle, { color: colors.onSurfaceVariant }]}
            >
              {group.title}
            </Text>
            <View
              style={[
                styles.card,
                { backgroundColor: colors.surfaceContainerLow },
              ]}
            >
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
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => onOpenOverlay(row.overlay)}
                    style={({ pressed }) => [
                      styles.row,
                      pressed && { opacity: 0.78 },
                    ]}
                  >
                    <View style={styles.rowIcon}>{row.icon}</View>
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
                    ) : null}
                  </Pressable>
                </View>
              ))}
            </View>
          </View>
        ))}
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
    gap: 18,
  },
  groupBlock: {
    gap: 8,
  },
  groupTitle: {
    fontSize: 13,
    fontWeight: "600",
    paddingHorizontal: 8,
  },
  card: {
    borderRadius: 20,
    overflow: "hidden",
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 56,
    opacity: 0.5,
  },
  row: {
    minHeight: 58,
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  rowIcon: {
    width: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  rowTitle: {
    fontSize: 16,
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
