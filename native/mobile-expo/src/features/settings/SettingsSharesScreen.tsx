import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import {
  FlatList,
  Linking,
  Pressable,
  RefreshControl,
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
  ShareIcon,
} from "../../components/Icons";
import { ListState } from "../../components/ListState";
import { ScreenTopBar } from "../../components/ScreenTopBar";
import { intlLocale, useLocale, useMessages } from "../../i18n";
import {
  listShares,
  revokeShare,
  updateShareVisibility,
  type ShareSummary,
  type ShareVisibility,
} from "../../lib/api";
import { resolveApiErrorMessage } from "../../lib/api-error-messages";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import { ConfirmDialog } from "../hub/HubSheets";

type SettingsSharesScreenProps = {
  origin: string;
  userId: string;
  onBack: () => void;
  onInvalidateChat: (domains: MobileInvalidateDomain[]) => void;
};

function ActionChip({
  label,
  icon,
  danger = false,
  disabled = false,
  onPress,
}: {
  label: string;
  icon?: (props: { size: number; color: string }) => ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { colors } = usePikaTheme();
  const color = danger ? colors.error : colors.onSurface;
  return (
    <Pressable
      accessibilityRole="button"
      hitSlop={{ top: 4, bottom: 4 }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.actionChip,
        {
          borderColor: danger ? colors.error : colors.outline,
          opacity: disabled ? 0.5 : pressed ? 0.78 : 1,
        },
      ]}
    >
      {icon?.({ size: 15, color })}
      <Text style={[styles.actionText, { color }]}>{label}</Text>
    </Pressable>
  );
}

export function SettingsSharesScreen({
  origin,
  userId,
  onBack,
  onInvalidateChat,
}: SettingsSharesScreenProps) {
  const { colors } = usePikaTheme();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { locale } = useLocale();
  const t = useMessages();
  const ss = t.settings.sharesScreen;

  const [revokeTarget, setRevokeTarget] = useState<ShareSummary | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const queryKey = ["shares", origin, userId] as const;

  const sharesQuery = useQuery({
    queryKey,
    queryFn: () => listShares(origin),
    staleTime: 10_000,
  });

  const visibilityMutation = useMutation({
    mutationFn: ({
      id,
      visibility,
    }: {
      id: string;
      visibility: ShareVisibility;
    }) => updateShareVisibility(origin, id, visibility),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: (err) => {
      ToastAndroid.show(
        resolveApiErrorMessage(err, ss.updateFailed),
        ToastAndroid.SHORT,
      );
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => revokeShare(origin, id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey });
      onInvalidateChat(["files"]);
    },
    onError: (err) => {
      ToastAndroid.show(
        resolveApiErrorMessage(err, ss.revokeFailed),
        ToastAndroid.SHORT,
      );
    },
  });

  return (
    <View style={[styles.flex1, { backgroundColor: colors.surface }]}>
      <ScreenTopBar title={t.settings.shares} onBack={onBack} />

      <FlatList
        data={sharesQuery.isError ? [] : sharesQuery.data?.shares}
        keyExtractor={(item) => item.id}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={colors.primary}
            colors={[colors.primary]}
            onRefresh={() => {
              setRefreshing(true);
              void sharesQuery.refetch().finally(() => setRefreshing(false));
            }}
          />
        }
        contentContainerStyle={[
          styles.listContent,
          {
            paddingLeft: 16 + insets.left,
            paddingRight: 16 + insets.right,
            paddingBottom: 28 + insets.bottom,
          },
        ]}
        ListEmptyComponent={
          <ListState
            isPending={sharesQuery.isPending}
            isError={sharesQuery.isError}
            errorText={ss.loadFailed}
            emptyText={ss.empty}
            onRetry={() => {
              void sharesQuery.refetch();
            }}
          />
        }
        renderItem={({ item }) => {
          const url = `${origin}/s/${encodeURIComponent(item.id)}`;
          const dateFmt = new Intl.DateTimeFormat(intlLocale(locale), {
            dateStyle: "medium",
          });
          const created = dateFmt.format(new Date(item.createdAt));
          const expiry = item.expiresAt
            ? ss.expiresAt(dateFmt.format(new Date(item.expiresAt)))
            : ss.neverExpires;
          const isPublic = item.visibility === "public";

          return (
            <View
              style={[
                styles.card,
                { backgroundColor: colors.surfaceContainerLow },
              ]}
            >
              <View style={styles.headerRow}>
                <Text
                  numberOfLines={2}
                  style={[styles.title, { color: colors.onSurface }]}
                >
                  {item.title}
                </Text>
                <View
                  style={[
                    styles.badge,
                    {
                      backgroundColor: isPublic
                        ? colors.primaryContainer
                        : colors.surfaceContainerHigh,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.badgeText,
                      {
                        color: isPublic
                          ? colors.onPrimaryContainer
                          : colors.onSurfaceVariant,
                      },
                    ]}
                  >
                    {isPublic ? ss.visibilityPublic : ss.visibilityInstance}
                  </Text>
                </View>
              </View>

              <Text style={[styles.meta, { color: colors.onSurfaceVariant }]}>
                {ss.meta(item.messageCount, created, expiry)}
              </Text>

              <View style={styles.actionsRow}>
                <ActionChip
                  label={ss.copyLink}
                  icon={CopyIcon}
                  onPress={() => {
                    void PikaWebViewModule.copyTextToClipboard(url).then(() =>
                      ToastAndroid.show(ss.linkCopied, ToastAndroid.SHORT),
                    );
                  }}
                />
                <ActionChip
                  label={ss.share}
                  icon={ShareIcon}
                  onPress={() => {
                    void PikaWebViewModule.shareLink(item.title, url);
                  }}
                />
                <ActionChip
                  label={t.common.open}
                  icon={ExternalLinkIcon}
                  onPress={() => {
                    void Linking.openURL(url);
                  }}
                />
                <ActionChip
                  label={isPublic ? ss.makeInstance : ss.makePublic}
                  disabled={visibilityMutation.isPending}
                  onPress={() =>
                    visibilityMutation.mutate({
                      id: item.id,
                      visibility: isPublic ? "instance" : "public",
                    })
                  }
                />
                <ActionChip
                  label={ss.revoke}
                  danger
                  disabled={revokeMutation.isPending}
                  onPress={() => setRevokeTarget(item)}
                />
              </View>
            </View>
          );
        }}
      />

      {revokeTarget ? (
        <ConfirmDialog
          title={ss.revokeTitle}
          message={ss.revokeMessage(revokeTarget.title)}
          onCancel={() => setRevokeTarget(null)}
          onConfirm={() => {
            const target = revokeTarget;
            setRevokeTarget(null);
            revokeMutation.mutate(target.id);
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex1: {
    flex: 1,
  },
  listContent: {
    paddingTop: 12,
    gap: 12,
  },
  card: {
    borderRadius: 20,
    padding: 16,
    gap: 10,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 10,
  },
  title: {
    flex: 1,
    fontSize: 15,
    fontWeight: "600",
    lineHeight: 21,
  },
  badge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
    flexShrink: 0,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: "600",
  },
  meta: {
    fontSize: 12,
    lineHeight: 18,
  },
  actionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 2,
  },
  actionChip: {
    minHeight: 40,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  actionText: {
    fontSize: 13,
    fontWeight: "500",
  },
});
