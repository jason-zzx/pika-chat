import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  ToastAndroid,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  Collapsible,
  CollapsibleChevron,
} from "../../components/Collapsible";
import { EmptyStateView } from "../../components/EmptyStateView";
import { GradientFade } from "../../components/GradientFade";
import {
  ChatBubbleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  GridIcon,
  PikaLogoMark,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  SettingsIcon,
  StarIcon,
  WarningIcon,
} from "../../components/Icons";
import { PillButton } from "../../components/PillButton";
import { PressableRipple } from "../../components/PressableRipple";
import { PrimaryFab, useFabCollapse } from "../../components/PrimaryFab";
import { SkeletonPulse } from "../../components/SkeletonPulse";
import { StatusBanner } from "../../components/StatusBanner";
import { useLocale, useMessages } from "../../i18n";
import type {
  AssistantSummary,
  GenerationSummary,
  SessionUser,
  TopicSummary,
} from "../../lib/api";
import { formatRelativeTime } from "../../lib/relative-time";
import type { ServerEntry } from "../../lib/storage";
import { groupTopicsByTime } from "../../lib/topic-groups";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import {
  centeredColumnStyle,
  RADIUS,
  TOP_BAR_MIN_HEIGHT,
} from "../../theme/tokens";
import {
  AccountSheet,
  ConfirmDialog,
  RenameTopicDialog,
  TopicActionSheet,
} from "./HubSheets";
import { useHubData } from "./useHubData";

type WorkspaceHubProps = {
  server: ServerEntry;
  user: SessionUser;
  hubOpen: boolean;
  selectedAssistantId: string | null;
  activeAssistantId: string | null;
  activeTopicId: string | null;
  draftKeys: ReadonlySet<string>;
  importing: boolean;
  onSelectAssistant: (assistantId: string) => void;
  onOpenAssistantActions: (assistant: AssistantSummary) => void;
  onCreateAssistant: () => void;
  onOpenAllAssistants: () => void;
  onOpenTopic: (assistantId: string, topicId: string) => void;
  onNewChat: (assistantId: string) => void;
  onBackToChat: () => void;
  onOpenSearch: () => void;
  onOpenServerSwitcher: () => void;
  onOpenSettings: () => void;
  onSignOut: () => void;
  onCurrentTopicDeleted: (assistantId: string | null) => void;
  onInvalidateChat: (domains: MobileInvalidateDomain[]) => void;
};

type HubListRow =
  | { kind: "section"; id: string; label: string }
  | { kind: "topic"; id: string; topic: TopicSummary };

const SKELETON_WIDTHS = ["68%", "52%", "62%", "46%"] as const;

export function WorkspaceHub({
  server,
  user,
  hubOpen,
  selectedAssistantId,
  activeAssistantId,
  activeTopicId,
  draftKeys,
  importing,
  onSelectAssistant,
  onOpenAssistantActions,
  onCreateAssistant,
  onOpenAllAssistants,
  onOpenTopic,
  onNewChat,
  onBackToChat,
  onOpenSearch,
  onOpenServerSwitcher,
  onOpenSettings,
  onSignOut,
  onCurrentTopicDeleted,
  onInvalidateChat,
}: WorkspaceHubProps) {
  const { colors } = usePikaTheme();
  const insets = useSafeAreaInsets();
  const t = useMessages();
  const locale = useLocale().locale === "zh-CN" ? "zh" : "en";

  const hub = useHubData({
    origin: server.url,
    userId: user.id,
    selectedAssistantId,
    hubOpen,
  });

  const [favoritesExpanded, setFavoritesExpanded] = useState(true);
  const fab = useFabCollapse();
  const [refreshing, setRefreshing] = useState(false);

  const [actionTopic, setActionTopic] = useState<TopicSummary | null>(null);
  const [renamingTopic, setRenamingTopic] = useState<TopicSummary | null>(null);
  const [deletingTopic, setDeletingTopic] = useState<TopicSummary | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);

  // A tapped notification closes the Hub under its open sheets.
  useEffect(() => {
    if (hubOpen) return;
    setActionTopic(null);
    setRenamingTopic(null);
    setDeletingTopic(null);
    setAccountOpen(false);
  }, [hubOpen]);

  const effectiveAssistantId = hub.effectiveAssistantId;

  const loadingInitial =
    hub.assistantsQuery.isPending ||
    (effectiveAssistantId !== null &&
      hub.topicsQuery.isPending &&
      hub.recentTopics.length === 0);
  const hasAnyTopics =
    hub.favorites.length > 0 || hub.recentTopics.length > 0;
  const assistantsLoadError =
    hub.assistantsQuery.isError && hub.assistants.length === 0;
  const topicsLoadError =
    hub.topicsQuery.isError && hub.recentTopics.length === 0;
  const loadError = assistantsLoadError || topicsLoadError;
  const isEmpty = !loadingInitial && !loadError && !hasAnyTopics;

  const today = new Date().toDateString();
  const listRows = useMemo<HubListRow[]>(() => {
    if (loadingInitial || assistantsLoadError) return [];
    const out: HubListRow[] = [];
    for (const group of groupTopicsByTime(hub.recentTopics)) {
      out.push({
        kind: "section",
        id: `sec:${group.bucket}`,
        label: t.hub[group.bucket],
      });
      for (const topic of group.items) {
        out.push({ kind: "topic", id: topic.id, topic });
      }
    }
    return out;
  }, [loadingInitial, assistantsLoadError, hub.recentTopics, today, t]);

  function handleToggleFavorite(topic: TopicSummary) {
    hub.favoriteMutation.mutate(
      { topicId: topic.id, favorite: !topic.isFavorite },
      {
        onSuccess: () => onInvalidateChat(["topics"]),
        onError: () =>
          ToastAndroid.show(t.hub.actionFailed, ToastAndroid.SHORT),
      },
    );
  }

  function renderStatus(
    topic: TopicSummary,
    gen: GenerationSummary | undefined,
    isActive: boolean,
  ) {
    if ((gen?.pendingApprovalIds?.length ?? 0) > 0) {
      return (
        <View
          style={[
            styles.statusBadge,
            { backgroundColor: colors.primaryContainer },
          ]}
        >
          <Text
            style={[
              styles.statusBadgeText,
              { color: colors.onPrimaryContainer },
            ]}
          >
            {t.hub.awaitingApproval}
          </Text>
        </View>
      );
    }
    if (gen) {
      return (
        <View style={styles.generatingRow}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text
            style={[
              styles.statusAccentText,
              { color: isActive ? colors.onSurface : colors.primary },
            ]}
          >
            {t.hub.generating}
          </Text>
        </View>
      );
    }
    if (draftKeys.has(`topic:${topic.id}`)) {
      return (
        <Text
          style={[
            styles.statusAccentText,
            { color: isActive ? colors.onSurface : colors.primary },
          ]}
        >
          {t.hub.draft}
        </Text>
      );
    }
    return (
      <Text
        style={[
          styles.timeText,
          { color: isActive ? colors.onSurface : colors.onSurfaceVariant },
        ]}
      >
        {formatRelativeTime(topic.updatedAt, locale)}
      </Text>
    );
  }

  function renderTopicRow(topic: TopicSummary) {
    const isActive = topic.id === activeTopicId;
    const gen = hub.generationByTopic.get(topic.id);

    return (
      <PressableRipple
        accessibilityRole="button"
        accessibilityState={{ selected: isActive }}
        accessibilityActions={[
          {
            name: "favorite",
            label: topic.isFavorite ? t.hub.unfavorite : t.hub.favorite,
          },
          { name: "rename", label: t.hub.rename },
          { name: "delete", label: t.common.delete },
        ]}
        onAccessibilityAction={(event) => {
          switch (event.nativeEvent.actionName) {
            case "favorite":
              handleToggleFavorite(topic);
              break;
            case "rename":
              setRenamingTopic(topic);
              break;
            case "delete":
              setDeletingTopic(topic);
              break;
          }
        }}
        onPress={() => {
          if (effectiveAssistantId) {
            onOpenTopic(effectiveAssistantId, topic.id);
          }
        }}
        onLongPress={() => setActionTopic(topic)}
        style={[
          styles.topicRow,
          isActive && { backgroundColor: colors.activeWash },
        ]}
      >
        <Text
          numberOfLines={1}
          style={[
            styles.topicTitle,
            {
              color: colors.onSurface,
              fontWeight: isActive ? "600" : "400",
            },
          ]}
        >
          {topic.title}
        </Text>
        <View style={styles.topicMeta}>
          {renderStatus(topic, gen, isActive)}
        </View>
      </PressableRipple>
    );
  }

  const roleLabel =
    user.role === "super_admin"
      ? t.hub.roleSuperAdmin
      : user.role === "admin"
        ? t.hub.roleAdmin
        : t.hub.roleUser;

  return (
    <View style={[styles.flex1, { backgroundColor: colors.surface }]}>
      {/* Top Bar (60dp + status bar inset, no bottom border) */}
      <View
        style={[
          styles.topBar,
          {
            paddingTop: insets.top,
            paddingLeft: 16 + insets.left,
            paddingRight: 6 + insets.right,
            minHeight: TOP_BAR_MIN_HEIGHT + insets.top,
            backgroundColor: colors.surface,
          },
        ]}
      >
        <PressableRipple
          accessibilityRole="button"
          accessibilityLabel={t.servers.switchServer}
          hitSlop={4}
          onPress={onOpenServerSwitcher}
          style={[
            styles.serverPill,
            { backgroundColor: colors.surfaceContainerHigh },
          ]}
        >
          <PikaLogoMark size={22} />
          <Text
            numberOfLines={1}
            style={[styles.serverPillText, { color: colors.onSurface }]}
          >
            {server.name}
          </Text>
          <ChevronDownIcon size={16} color={colors.onSurfaceVariant} />
        </PressableRipple>

        <View style={styles.rowActions}>
          <PressableRipple
            borderless
            accessibilityRole="button"
            accessibilityLabel={t.hub.search}
            onPress={onOpenSearch}
            style={styles.iconHit}
          >
            <SearchIcon size={22} color={colors.onSurface} />
          </PressableRipple>
          <PressableRipple
            borderless
            accessibilityRole="button"
            accessibilityLabel={t.hub.backToChat}
            onPress={onBackToChat}
            style={styles.iconHit}
          >
            <ChevronRightIcon size={24} color={colors.onSurface} />
          </PressableRipple>
        </View>
      </View>

      {/* Horizontal Assistant Pill Rail (minHeight 52dp) with edge fade & pinned actions */}
      <View style={styles.railContainer}>
        <View style={styles.railScrollWrap}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.railScroll}
            contentContainerStyle={[
              styles.railContent,
              {
                paddingLeft: 16 + insets.left,
                paddingRight: 22,
              },
            ]}
          >
            {hub.assistants.map((assistant) => {
              const active = assistant.id === effectiveAssistantId;
              return (
                <PressableRipple
                  key={assistant.id}
                  hitSlop={{ top: 5, bottom: 5 }}
                  onPress={() => {
                    if (active) {
                      onOpenAssistantActions(assistant);
                    } else {
                      onSelectAssistant(assistant.id);
                    }
                  }}
                  onLongPress={() => onOpenAssistantActions(assistant)}
                  style={[
                    styles.assistantPill,
                    {
                      backgroundColor: active
                        ? colors.primaryContainer
                        : colors.surfaceContainerHigh,
                    },
                  ]}
                >
                  <Text style={styles.assistantEmoji}>{assistant.icon}</Text>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.assistantName,
                      {
                        color: active
                          ? colors.onPrimaryContainer
                          : colors.onSurface,
                      },
                    ]}
                  >
                    {assistant.name}
                  </Text>
                </PressableRipple>
              );
            })}
          </ScrollView>
          {hub.assistants.length > 0 ? (
            <GradientFade
              color={colors.surface}
              direction="left-to-right"
              style={styles.railFade}
            />
          ) : null}
        </View>
        <View
          style={[
            styles.railPinnedActions,
            { paddingRight: 16 + insets.right },
          ]}
        >
          <PressableRipple
            accessibilityRole="button"
            accessibilityLabel={t.hub.newAssistant}
            hitSlop={{ top: 5, bottom: 5, left: 3, right: 3 }}
            onPress={onCreateAssistant}
            style={[
              styles.railIconPill,
              { backgroundColor: colors.surfaceContainerHigh },
            ]}
          >
            <PlusIcon size={18} color={colors.onSurface} />
          </PressableRipple>
          <PressableRipple
            accessibilityRole="button"
            accessibilityLabel={t.hub.allAssistants}
            hitSlop={{ top: 5, bottom: 5, left: 3, right: 3 }}
            onPress={onOpenAllAssistants}
            style={[
              styles.railIconPill,
              { backgroundColor: colors.surfaceContainerHigh },
            ]}
          >
            <GridIcon size={17} color={colors.onSurface} />
          </PressableRipple>
        </View>
      </View>

      {importing ? <StatusBanner text={t.hub.importingBanner} /> : null}

      {/* Main Unboxed Flowing Topic List */}
      <View style={styles.flex1}>
        <FlatList
          data={listRows}
          keyExtractor={(row) => row.id}
          onScroll={fab.onScroll}
          scrollEventThrottle={32}
          onEndReachedThreshold={0.4}
          onEndReached={() => {
            if (
              hub.topicsQuery.hasNextPage &&
              !hub.topicsQuery.isFetchingNextPage &&
              !hub.topicsQuery.isFetchNextPageError
            ) {
              void hub.topicsQuery.fetchNextPage();
            }
          }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              tintColor={colors.primary}
              colors={[colors.primary]}
              onRefresh={() => {
                setRefreshing(true);
                void hub.refreshAll().finally(() => setRefreshing(false));
              }}
            />
          }
          style={{ marginLeft: insets.left, marginRight: insets.right }}
          contentContainerStyle={[styles.listContent, centeredColumnStyle]}
          ListHeaderComponent={
            !loadingInitial &&
            !assistantsLoadError &&
            hub.favorites.length > 0 ? (
              <View style={styles.favoritesBlock}>
                <PressableRipple
                  accessibilityRole="button"
                  accessibilityState={{ expanded: favoritesExpanded }}
                  onPress={() => setFavoritesExpanded((v) => !v)}
                  style={styles.favoritesHeader}
                >
                  <StarIcon size={14} color={colors.primary} />
                  <Text
                    style={[
                      styles.sectionTitle,
                      { color: colors.onSurfaceVariant },
                    ]}
                  >
                    {t.hub.favorites}
                  </Text>
                  <View style={styles.flex1} />
                  <CollapsibleChevron
                    open={favoritesExpanded}
                    size={15}
                    color={colors.onSurfaceVariant}
                  />
                </PressableRipple>
                <Collapsible open={favoritesExpanded}>
                  {hub.favorites.map((topic) => (
                    <View key={topic.id}>{renderTopicRow(topic)}</View>
                  ))}
                </Collapsible>
              </View>
            ) : undefined
          }
          renderItem={({ item: row }) => {
            if (row.kind === "section") {
              return (
                <View style={styles.sectionHeader}>
                  <Text
                    style={[
                      styles.sectionTitle,
                      { color: colors.onSurfaceVariant },
                    ]}
                  >
                    {row.label}
                  </Text>
                </View>
              );
            }
            return renderTopicRow(row.topic);
          }}
          ListEmptyComponent={
            loadingInitial ? (
              <View style={styles.skeletonList}>
                {SKELETON_WIDTHS.map((width, idx) => (
                  <View key={idx} style={styles.skeletonRow}>
                    <SkeletonPulse style={[styles.skeletonBar, { width }]} />
                    <SkeletonPulse style={styles.skeletonTime} />
                  </View>
                ))}
              </View>
            ) : loadError ? (
              <EmptyStateView
                tone="error"
                icon={<WarningIcon size={26} color={colors.onErrorContainer} />}
                title={t.hub.loadTopicsFailed}
                action={
                  <PillButton
                    label={t.common.retry}
                    icon={RefreshIcon}
                    onPress={() => {
                      void hub.refreshAll();
                    }}
                  />
                }
              />
            ) : isEmpty ? (
              <EmptyStateView
                icon={
                  <ChatBubbleIcon size={26} color={colors.onSurfaceVariant} />
                }
                title={t.hub.emptyTopics}
              />
            ) : undefined
          }
          ListFooterComponent={
            hub.topicsQuery.isFetchingNextPage ? (
              <View
                style={[
                  styles.footerSpinner,
                  { marginBottom: 88 + insets.bottom },
                ]}
              >
                <ActivityIndicator size="small" color={colors.primary} />
              </View>
            ) : hub.topicsQuery.isFetchNextPageError ? (
              <View
                style={[
                  styles.footerError,
                  { marginBottom: 88 + insets.bottom },
                ]}
              >
                <Text
                  style={[
                    styles.footerErrorText,
                    { color: colors.onSurfaceVariant },
                  ]}
                >
                  {t.hub.loadMoreFailed}
                </Text>
                <PillButton
                  label={t.common.retry}
                  variant="outlined"
                  compact
                  color={colors.primary}
                  icon={RefreshIcon}
                  onPress={() => {
                    void hub.topicsQuery.fetchNextPage();
                  }}
                />
              </View>
            ) : (
              <View style={{ height: 96 + insets.bottom }} />
            )
          }
        />

        {/* Bottom Floating Dock + Primary FAB (seamless surface gesture bar) */}
        <View style={styles.bottomDockOverlay} pointerEvents="box-none">
          <View style={styles.bottomDockBackdrop} pointerEvents="box-none">
            <GradientFade
              color={colors.surface}
              direction="top-to-bottom"
              style={styles.bottomDockFade}
            />
            {/* Opaque, so it also keeps taps from the rows it hides. */}
            <View
              style={{
                height: insets.bottom + 42,
                backgroundColor: colors.surface,
              }}
            />
          </View>

          <View
            pointerEvents="box-none"
            style={[
              styles.bottomDockRow,
              {
                paddingBottom: insets.bottom + 12,
                paddingLeft: 14 + insets.left,
                paddingRight: 14 + insets.right,
              },
            ]}
          >
            <View
              style={[
                styles.dockPill,
                {
                  backgroundColor: colors.surfaceContainer,
                  borderColor: colors.cardBorder,
                },
              ]}
            >
              <PressableRipple
                accessibilityRole="button"
                accessibilityLabel={t.hub.accountTitle}
                hitSlop={{ top: 4, bottom: 4 }}
                onPress={() => setAccountOpen(true)}
                style={styles.accountButton}
              >
                <View
                  style={[
                    styles.avatarCircle,
                    { backgroundColor: colors.primaryContainer },
                  ]}
                >
                  <Text
                    style={[
                      styles.avatarLetter,
                      { color: colors.onPrimaryContainer },
                    ]}
                  >
                    {(user.name[0] ?? "U").toUpperCase()}
                  </Text>
                </View>
                <Text
                  numberOfLines={1}
                  style={[styles.accountName, { color: colors.onSurface }]}
                >
                  {user.name}
                </Text>
              </PressableRipple>

              <PressableRipple
                borderless
                accessibilityRole="button"
                accessibilityLabel={t.hub.settingsTitle}
                hitSlop={4}
                onPress={onOpenSettings}
                style={styles.dockIconHit}
              >
                <SettingsIcon size={20} color={colors.onSurface} />
              </PressableRipple>
            </View>

            {effectiveAssistantId ? (
              <View style={styles.fabSlot}>
                <PrimaryFab
                  label={t.hub.newTopic}
                  expanded={fab.expanded}
                  onPress={() => onNewChat(effectiveAssistantId)}
                />
              </View>
            ) : null}
          </View>
        </View>
      </View>

      {/* Hub Sheets & Dialogs */}
      <TopicActionSheet
        topic={actionTopic}
        onClose={() => setActionTopic(null)}
        onToggleFavorite={handleToggleFavorite}
        onRename={(topic) => setRenamingTopic(topic)}
        onDelete={(topic) => setDeletingTopic(topic)}
      />

      <RenameTopicDialog
        topic={renamingTopic}
        onClose={() => setRenamingTopic(null)}
        onSubmit={(topic, title) => {
          hub.renameMutation.mutate(
            { topicId: topic.id, title },
            {
              onSuccess: () => onInvalidateChat(["topics"]),
              onError: () =>
                ToastAndroid.show(t.hub.actionFailed, ToastAndroid.SHORT),
            },
          );
        }}
      />

      {deletingTopic ? (
        <ConfirmDialog
          title={t.hub.deleteTopicTitle}
          message={t.hub.deleteTopicMessage(deletingTopic.title)}
          onCancel={() => setDeletingTopic(null)}
          onConfirm={() => {
            const target = deletingTopic;
            setDeletingTopic(null);
            hub.deleteTopicMutation.mutate(target.id, {
              onSuccess: () => {
                onInvalidateChat(["topics"]);
                if (target.id === activeTopicId) {
                  onCurrentTopicDeleted(
                    activeAssistantId ?? effectiveAssistantId,
                  );
                }
              },
              onError: () =>
                ToastAndroid.show(t.hub.actionFailed, ToastAndroid.SHORT),
            });
          }}
        />
      ) : null}

      <AccountSheet
        open={accountOpen}
        user={user}
        roleLabel={roleLabel}
        server={server}
        onClose={() => setAccountOpen(false)}
        onSwitchServer={onOpenServerSwitcher}
        onSignOut={onSignOut}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex1: {
    flex: 1,
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  // Clip on the pressables, not on a parent: a clipping parent would cut off their hitSlop.
  serverPill: {
    maxWidth: "66%",
    borderRadius: RADIUS.pill,
    overflow: "hidden",
    minHeight: 40,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  serverPillText: {
    fontSize: 15,
    fontWeight: "600",
    flexShrink: 1,
  },
  rowActions: {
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
  // Room for the 38dp pills plus 5dp of hitSlop above and below (48dp touch targets).
  railContainer: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
  },
  railScrollWrap: {
    flex: 1,
    justifyContent: "center",
    position: "relative",
  },
  railScroll: {
    flexGrow: 0,
  },
  railContent: {
    gap: 8,
    alignItems: "center",
    paddingVertical: 7,
  },
  railFade: {
    position: "absolute",
    top: 0,
    bottom: 0,
    right: 0,
    width: 24,
  },
  railPinnedActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 4,
  },
  assistantPill: {
    borderRadius: RADIUS.pill,
    overflow: "hidden",
    maxWidth: 180,
    minHeight: 38,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  assistantEmoji: {
    fontSize: 16,
  },
  assistantName: {
    fontSize: 14,
    fontWeight: "600",
    flexShrink: 1,
  },
  railIconPill: {
    borderRadius: RADIUS.pill,
    overflow: "hidden",
    width: 38,
    height: 38,
    alignItems: "center",
    justifyContent: "center",
  },
  listContent: {
    paddingTop: 4,
  },
  favoritesBlock: {
    marginBottom: 6,
  },
  favoritesHeader: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 20,
    paddingVertical: 6,
  },
  sectionHeader: {
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 6,
  },
  sectionTitle: {
    fontSize: 12,
    fontWeight: "600",
    letterSpacing: 0.2,
  },
  topicRow: {
    marginHorizontal: 10,
    marginVertical: 1,
    borderRadius: 14,
    overflow: "hidden",
    minHeight: 50,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 10,
    gap: 10,
  },
  topicTitle: {
    flex: 1,
    fontSize: 15,
    lineHeight: 22,
  },
  topicMeta: {
    flexShrink: 0,
    alignItems: "flex-end",
  },
  statusBadge: {
    borderRadius: RADIUS.pill,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  statusBadgeText: {
    fontSize: 11,
    fontWeight: "600",
  },
  generatingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  statusAccentText: {
    fontSize: 12,
    fontWeight: "600",
  },
  timeText: {
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  skeletonList: {
    paddingHorizontal: 20,
    paddingTop: 12,
  },
  skeletonRow: {
    height: 50,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  skeletonBar: {
    height: 14,
    borderRadius: 7,
  },
  skeletonTime: {
    width: 36,
    height: 12,
    borderRadius: 6,
  },
  footerSpinner: {
    paddingVertical: 18,
    alignItems: "center",
  },
  footerError: {
    paddingVertical: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  footerErrorText: {
    fontSize: 13,
  },
  bottomDockOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  },
  bottomDockBackdrop: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  },
  bottomDockFade: {
    height: 44,
  },
  bottomDockRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingTop: 22,
  },
  dockPill: {
    flexShrink: 1,
    maxWidth: "56%",
    minHeight: 52,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    paddingVertical: 6,
    paddingLeft: 6,
    paddingRight: 6,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    elevation: 2,
  },
  accountButton: {
    flexShrink: 1,
    minWidth: 0,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingLeft: 3,
    paddingRight: 8,
  },
  avatarCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  avatarLetter: {
    fontSize: 14,
    fontWeight: "700",
  },
  accountName: {
    fontSize: 14,
    fontWeight: "600",
    flexShrink: 1,
  },
  dockIconHit: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  fabSlot: {
    flexShrink: 0,
  },
});
