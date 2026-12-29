import {
  Column,
  HorizontalDivider,
  Icon,
  ListItem,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import {
  alpha,
  clickable,
  padding,
  verticalScroll,
} from "@expo/ui/jetpack-compose/modifiers";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  FlatList,
  Linking,
  RefreshControl,
  StyleSheet,
  Text,
  ToastAndroid,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import PikaWebViewModule from "../../../modules/pika-webview";
import {
  COMPOSE_ICONS,
  CopyIcon,
  LinkIcon,
  MoreVertIcon,
  ShareIcon,
} from "../../components/Icons";
import { ListState } from "../../components/ListState";
import { PillButton } from "../../components/PillButton";
import { PressableRipple } from "../../components/PressableRipple";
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
import { cardSurface, centeredColumnStyle, RADIUS } from "../../theme/tokens";
import { ConfirmDialog } from "../hub/HubSheets";
import { BottomSheet } from "../sheets/sheet-layout";

type SettingsSharesScreenProps = {
  origin: string;
  userId: string;
  onBack: () => void;
  onInvalidateChat: (domains: MobileInvalidateDomain[]) => void;
};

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

  const [menuTarget, setMenuTarget] = useState<ShareSummary | null>(null);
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

  const cardStyle = cardSurface(colors);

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
            emptyIcon={<LinkIcon size={26} color={colors.onSurfaceVariant} />}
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
            <View style={[styles.card, cardStyle, centeredColumnStyle]}>
              <View style={styles.headerRow}>
                <View style={styles.headerText}>
                  <Text
                    numberOfLines={2}
                    style={[styles.title, { color: colors.onSurface }]}
                  >
                    {item.title}
                  </Text>
                  <Text
                    style={[styles.meta, { color: colors.onSurfaceVariant }]}
                  >
                    {ss.meta(item.messageCount, created, expiry)}
                  </Text>
                </View>
                <PressableRipple
                  borderless
                  accessibilityRole="button"
                  accessibilityLabel={ss.moreActions}
                  onPress={() => setMenuTarget(item)}
                  style={styles.moreBtn}
                >
                  <MoreVertIcon size={20} color={colors.onSurfaceVariant} />
                </PressableRipple>
              </View>

              <View style={styles.footerRow}>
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
                <View style={styles.primaryActions}>
                  <PillButton
                    label={ss.copyLink}
                    variant="tonal"
                    compact
                    icon={CopyIcon}
                    onPress={() => {
                      void PikaWebViewModule.copyTextToClipboard(url).then(() =>
                        ToastAndroid.show(ss.linkCopied, ToastAndroid.SHORT),
                      );
                    }}
                  />
                  <PillButton
                    label={ss.share}
                    variant="tonal"
                    compact
                    icon={ShareIcon}
                    onPress={() => {
                      void PikaWebViewModule.shareLink(item.title, url);
                    }}
                  />
                </View>
              </View>
            </View>
          );
        }}
      />

      {menuTarget ? (
        <BottomSheet onDismiss={() => setMenuTarget(null)}>
          <Column modifiers={[verticalScroll(), padding(0, 0, 0, 24)]}>
            <ComposeText
              modifiers={[padding(20, 4, 20, 8)]}
              style={{ typography: "titleMedium" }}
              maxLines={1}
            >
              {menuTarget.title}
            </ComposeText>
            <ListItem
              colors={{ containerColor: colors.sheetBg }}
              modifiers={[
                clickable(() => {
                  const url = `${origin}/s/${encodeURIComponent(menuTarget.id)}`;
                  setMenuTarget(null);
                  void Linking.openURL(url);
                }),
              ]}
            >
              <ListItem.LeadingContent>
                <Icon source={COMPOSE_ICONS.globe} size={22} />
              </ListItem.LeadingContent>
              <ListItem.HeadlineContent>
                <ComposeText>{t.common.open}</ComposeText>
              </ListItem.HeadlineContent>
            </ListItem>
            <ListItem
              colors={{ containerColor: colors.sheetBg }}
              modifiers={
                visibilityMutation.isPending
                  ? [alpha(0.5)]
                  : [
                      clickable(() => {
                        const target = menuTarget;
                        setMenuTarget(null);
                        visibilityMutation.mutate({
                          id: target.id,
                          visibility:
                            target.visibility === "public"
                              ? "instance"
                              : "public",
                        });
                      }),
                    ]
              }
            >
              <ListItem.LeadingContent>
                <Icon source={COMPOSE_ICONS.edit} size={22} />
              </ListItem.LeadingContent>
              <ListItem.HeadlineContent>
                <ComposeText>
                  {menuTarget.visibility === "public"
                    ? ss.makeInstance
                    : ss.makePublic}
                </ComposeText>
              </ListItem.HeadlineContent>
            </ListItem>
            <HorizontalDivider modifiers={[padding(16, 4, 16, 4)]} />
            <ListItem
              colors={{
                containerColor: colors.sheetBg,
                contentColor: colors.error,
                leadingContentColor: colors.error,
              }}
              modifiers={
                revokeMutation.isPending
                  ? [alpha(0.5)]
                  : [
                      clickable(() => {
                        const target = menuTarget;
                        setMenuTarget(null);
                        setRevokeTarget(target);
                      }),
                    ]
              }
            >
              <ListItem.LeadingContent>
                <Icon source={COMPOSE_ICONS.delete} size={22} />
              </ListItem.LeadingContent>
              <ListItem.HeadlineContent>
                <ComposeText>{ss.revoke}</ComposeText>
              </ListItem.HeadlineContent>
            </ListItem>
          </Column>
        </BottomSheet>
      ) : null}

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
    paddingLeft: 16,
    paddingRight: 8,
    paddingTop: 12,
    paddingBottom: 14,
    gap: 12,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 4,
  },
  headerText: {
    flex: 1,
    gap: 4,
    paddingTop: 2,
  },
  title: {
    fontSize: 15,
    fontWeight: "600",
    lineHeight: 21,
  },
  meta: {
    fontSize: 12,
    lineHeight: 18,
  },
  moreBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  footerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: 8,
    paddingRight: 8,
  },
  badge: {
    borderRadius: RADIUS.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgeText: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  primaryActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
});
