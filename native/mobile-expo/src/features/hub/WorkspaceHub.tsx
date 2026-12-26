import {
  ExtendedFloatingActionButton,
  Host,
  Icon,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  ToastAndroid,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  ChevronDownIcon,
  ChevronRightIcon,
  COMPOSE_ICONS,
  ContrastIcon,
  MoonIcon,
  MoreHorizIcon,
  PikaLogoMark,
  RefreshIcon,
  SearchIcon,
  SettingsIcon,
  StarIcon,
  SunIcon,
} from "../../components/Icons";
import { getLocaleKind, getMessages } from "../../i18n";
import type {
  AssistantSummary,
  GenerationSummary,
  SessionUser,
  TopicSummary,
} from "../../lib/api";
import { formatRelativeTime } from "../../lib/relative-time";
import type { ServerEntry, ThemeMode } from "../../lib/storage";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import {
  AccountSheet,
  AssistantActionSheet,
  ConfirmDeleteDialog,
  QuickThemeSheet,
  RenameTopicDialog,
  TempSettingsMenuSheet,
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
  onSelectAssistant: (assistantId: string) => void;
  onOpenTopic: (assistantId: string, topicId: string) => void;
  onNewChat: (assistantId: string) => void;
  onBackToChat: () => void;
  onOpenSearch: () => void;
  onOpenServerSwitcher: () => void;
  onOpenEmbed: (href: string) => void;
  onSelectThemeMode: (mode: ThemeMode) => void;
  onSignOut: () => void;
  onCurrentTopicDeleted: (assistantId: string | null) => void;
  onCurrentAssistantDeleted: (fallbackAssistantId: string | null) => void;
  onInvalidateChat: (domains: MobileInvalidateDomain[]) => void;
};

export function WorkspaceHub({
  server,
  user,
  hubOpen,
  selectedAssistantId,
  activeAssistantId,
  activeTopicId,
  draftKeys,
  onSelectAssistant,
  onOpenTopic,
  onNewChat,
  onBackToChat,
  onOpenSearch,
  onOpenServerSwitcher,
  onOpenEmbed,
  onSelectThemeMode,
  onSignOut,
  onCurrentTopicDeleted,
  onCurrentAssistantDeleted,
  onInvalidateChat,
}: WorkspaceHubProps) {
  const theme = usePikaTheme();
  const { colors } = theme;
  const insets = useSafeAreaInsets();
  const t = getMessages();
  const locale = getLocaleKind();

  const hub = useHubData({
    origin: server.url,
    userId: user.id,
    isGuest: user.isGuest,
    selectedAssistantId,
    hubOpen,
  });

  const [favoritesExpanded, setFavoritesExpanded] = useState(true);
  const [fabExpanded, setFabExpanded] = useState(true);
  const lastScrollYRef = useRef(0);
  const [refreshing, setRefreshing] = useState(false);

  const [actionTopic, setActionTopic] = useState<TopicSummary | null>(null);
  const [renamingTopic, setRenamingTopic] = useState<TopicSummary | null>(null);
  const [deletingTopic, setDeletingTopic] = useState<TopicSummary | null>(null);
  const [actionAssistant, setActionAssistant] =
    useState<AssistantSummary | null>(null);
  const [deletingAssistant, setDeletingAssistant] =
    useState<AssistantSummary | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [themeOpen, setThemeOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // A tapped notification closes the Hub under its open sheets.
  useEffect(() => {
    if (hubOpen) return;
    setActionTopic(null);
    setRenamingTopic(null);
    setDeletingTopic(null);
    setActionAssistant(null);
    setDeletingAssistant(null);
    setAccountOpen(false);
    setThemeOpen(false);
    setSettingsOpen(false);
  }, [hubOpen]);

  const effectiveAssistantId = hub.effectiveAssistantId;
  const hasNewTopicDraft =
    effectiveAssistantId !== null &&
    draftKeys.has(`draft:${effectiveAssistantId}`);

  function handleScroll(e: NativeSyntheticEvent<NativeScrollEvent>) {
    const y = e.nativeEvent.contentOffset.y;
    if (y <= 16) {
      setFabExpanded(true);
    } else if (y > lastScrollYRef.current + 12) {
      setFabExpanded(false);
    } else if (y < lastScrollYRef.current - 12) {
      setFabExpanded(true);
    }
    lastScrollYRef.current = y;
  }

  function renderStatus(topic: TopicSummary, gen: GenerationSummary | undefined) {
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
          <Text style={[styles.statusAccentText, { color: colors.primary }]}>
            {t.hub.generating}
          </Text>
        </View>
      );
    }
    if (draftKeys.has(`topic:${topic.id}`)) {
      return (
        <Text style={[styles.statusAccentText, { color: colors.primary }]}>
          {t.hub.draft}
        </Text>
      );
    }
    return (
      <Text style={[styles.timeText, { color: colors.onSurfaceVariant }]}>
        {formatRelativeTime(topic.updatedAt, locale)}
      </Text>
    );
  }

  function renderTopicRow(
    topic: TopicSummary,
    options: { first: boolean; last: boolean },
  ) {
    const isActive = topic.id === activeTopicId;
    const gen = hub.generationByTopic.get(topic.id);

    return (
      <View
        style={[
          styles.topicRowShell,
          { backgroundColor: colors.surfaceContainerLow },
          options.first && styles.cardTopRadius,
          options.last && styles.cardBottomRadius,
        ]}
      >
        {!options.first ? (
          <View
            style={[
              styles.rowDivider,
              { backgroundColor: colors.outlineVariant },
            ]}
          />
        ) : null}
        <Pressable
          onPress={() => {
            if (effectiveAssistantId) {
              onOpenTopic(effectiveAssistantId, topic.id);
            }
          }}
          onLongPress={() => setActionTopic(topic)}
          style={({ pressed }) => [
            styles.topicRow,
            isActive && { backgroundColor: colors.primaryContainer },
            pressed && { opacity: 0.85 },
          ]}
        >
          <Text
            numberOfLines={1}
            style={[
              styles.topicTitle,
              {
                color: isActive ? colors.onPrimaryContainer : colors.onSurface,
                fontWeight: isActive ? "600" : "400",
              },
            ]}
          >
            {topic.title}
          </Text>
          <View style={styles.topicMeta}>{renderStatus(topic, gen)}</View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t.hub.topicActions}
            onPress={() => setActionTopic(topic)}
            style={styles.moreBtn}
          >
            <MoreHorizIcon
              size={20}
              color={
                isActive ? colors.onPrimaryContainer : colors.onSurfaceVariant
              }
            />
          </Pressable>
        </Pressable>
      </View>
    );
  }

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

  const roleLabel = user.isGuest
    ? t.hub.roleGuest
    : user.role === "super_admin"
      ? t.hub.roleSuperAdmin
      : user.role === "admin"
        ? t.hub.roleAdmin
        : t.hub.roleUser;

  const themeIcon =
    theme.mode === "dark" ? (
      <MoonIcon size={21} color={colors.onSurface} />
    ) : theme.mode === "light" ? (
      <SunIcon size={21} color={colors.onSurface} />
    ) : (
      <ContrastIcon size={21} color={colors.onSurface} />
    );

  return (
    <View style={[styles.flex1, { backgroundColor: colors.surface }]}>
      {/* Top Bar (60dp + status bar inset) */}
      <View
        style={[
          styles.topBar,
          {
            paddingTop: insets.top,
            paddingLeft: 16 + insets.left,
            paddingRight: 6 + insets.right,
            height: 60 + insets.top,
            backgroundColor: colors.surface,
          },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.servers.switchServer}
          hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
          onPress={onOpenServerSwitcher}
          style={({ pressed }) => [
            styles.serverPill,
            {
              backgroundColor: colors.surfaceContainerHigh,
              opacity: pressed ? 0.82 : 1,
            },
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
        </Pressable>

        <View style={styles.rowActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t.hub.search}
            onPress={onOpenSearch}
            style={styles.iconHit}
          >
            <SearchIcon size={22} color={colors.onSurface} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t.hub.backToChat}
            onPress={onBackToChat}
            style={styles.iconHit}
          >
            <ChevronRightIcon size={24} color={colors.onSurface} />
          </Pressable>
        </View>
      </View>

      {/* Horizontal Assistant Pill Rail (52dp) */}
      <View style={styles.railContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[
            styles.railContent,
            {
              paddingLeft: 16 + insets.left,
              paddingRight: 16 + insets.right,
            },
          ]}
        >
          {hub.assistants.map((assistant) => {
            const active = assistant.id === effectiveAssistantId;
            return (
              <Pressable
                key={assistant.id}
                hitSlop={{ top: 5, bottom: 5 }}
                onPress={() => {
                  if (active) {
                    setActionAssistant(assistant);
                  } else {
                    onSelectAssistant(assistant.id);
                  }
                }}
                onLongPress={() => setActionAssistant(assistant)}
                style={({ pressed }) => [
                  styles.assistantPill,
                  {
                    backgroundColor: active
                      ? colors.primaryContainer
                      : colors.surfaceContainerHigh,
                    opacity: pressed ? 0.85 : 1,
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
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Demo Guest Usage Strip */}
      {hub.demoUsage ? (
        <View
          style={[
            styles.demoBanner,
            {
              backgroundColor: colors.surfaceContainerLow,
              marginLeft: 16 + insets.left,
              marginRight: 16 + insets.right,
            },
          ]}
        >
          <Text style={[styles.demoTitle, { color: colors.onSurface }]}>
            {t.hub.demoUsageTitle}
          </Text>
          <Text style={[styles.demoText, { color: colors.onSurfaceVariant }]}>
            {t.hub.demoUsageLine(
              Math.max(0, hub.demoUsage.model.limit - hub.demoUsage.model.used),
              Math.max(
                0,
                hub.demoUsage.search.limit - hub.demoUsage.search.used,
              ),
              Math.max(
                0,
                hub.demoUsage.upload.limit - hub.demoUsage.upload.used,
              ),
            )}
          </Text>
        </View>
      ) : null}

      {/* Main Topic Lists */}
      <View style={styles.flex1}>
        <FlatList
          data={loadingInitial || assistantsLoadError ? [] : hub.recentTopics}
          keyExtractor={(item) => item.id}
          onScroll={handleScroll}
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
          contentContainerStyle={[
            styles.listContent,
            {
              paddingLeft: 16 + insets.left,
              paddingRight: 16 + insets.right,
            },
          ]}
          ListHeaderComponent={
            <>
              {!loadingInitial &&
              !assistantsLoadError &&
              hub.favorites.length > 0 ? (
                <View style={styles.sectionBlock}>
                  <Pressable
                    onPress={() => setFavoritesExpanded((v) => !v)}
                    style={styles.sectionHeader}
                  >
                    <StarIcon size={15} color={colors.primary} />
                    <Text
                      style={[
                        styles.sectionTitle,
                        { color: colors.onSurfaceVariant },
                      ]}
                    >
                      {t.hub.favorites}
                    </Text>
                    <View style={styles.flex1} />
                    {favoritesExpanded ? (
                      <ChevronDownIcon
                        size={16}
                        color={colors.onSurfaceVariant}
                      />
                    ) : (
                      <ChevronRightIcon
                        size={16}
                        color={colors.onSurfaceVariant}
                      />
                    )}
                  </Pressable>
                  {favoritesExpanded
                    ? hub.favorites.map((topic, index) => (
                        <View key={topic.id}>
                          {renderTopicRow(topic, {
                            first: index === 0,
                            last: index === hub.favorites.length - 1,
                          })}
                        </View>
                      ))
                    : null}
                </View>
              ) : null}
              {!loadingInitial &&
              !loadError &&
              hub.recentTopics.length > 0 ? (
                <View style={styles.sectionHeader}>
                  <Text
                    style={[
                      styles.sectionTitle,
                      { color: colors.onSurfaceVariant },
                    ]}
                  >
                    {t.hub.recentTopics}
                  </Text>
                </View>
              ) : null}
            </>
          }
          renderItem={({ item, index }) =>
            renderTopicRow(item, {
              first: index === 0,
              last: index === hub.recentTopics.length - 1,
            })
          }
          ListEmptyComponent={
            loadingInitial ? (
              <View
                style={[
                  styles.skeletonCard,
                  { backgroundColor: colors.surfaceContainerLow },
                ]}
              >
                {[0, 1, 2, 3].map((row) => (
                  <View key={row} style={styles.skeletonRow}>
                    <View
                      style={[
                        styles.skeletonBar,
                        {
                          width: row % 2 === 0 ? "68%" : "52%",
                          backgroundColor: colors.surfaceContainerHigh,
                        },
                      ]}
                    />
                    <View
                      style={[
                        styles.skeletonTime,
                        { backgroundColor: colors.surfaceContainerHigh },
                      ]}
                    />
                  </View>
                ))}
              </View>
            ) : loadError ? (
              <View style={styles.stateBox}>
                <Text
                  style={[styles.stateText, { color: colors.onSurfaceVariant }]}
                >
                  {t.hub.loadTopicsFailed}
                </Text>
                <Pressable
                  onPress={() => {
                    void hub.refreshAll();
                  }}
                  style={[styles.retryBtn, { backgroundColor: colors.primary }]}
                >
                  <RefreshIcon size={17} color={colors.onPrimary} />
                  <Text
                    style={[styles.retryBtnText, { color: colors.onPrimary }]}
                  >
                    {t.common.retry}
                  </Text>
                </Pressable>
              </View>
            ) : isEmpty ? (
              <View style={styles.stateBox}>
                <Text
                  style={[styles.stateText, { color: colors.onSurfaceVariant }]}
                >
                  {t.hub.emptyTopics}
                </Text>
              </View>
            ) : undefined
          }
          ListFooterComponent={
            hub.topicsQuery.isFetchingNextPage ? (
              <View style={styles.footerSpinner}>
                <ActivityIndicator size="small" color={colors.primary} />
              </View>
            ) : hub.topicsQuery.isFetchNextPageError ? (
              <View style={styles.footerError}>
                <Text
                  style={[
                    styles.footerErrorText,
                    { color: colors.onSurfaceVariant },
                  ]}
                >
                  {t.hub.loadMoreFailed}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void hub.topicsQuery.fetchNextPage();
                  }}
                  style={({ pressed }) => [
                    styles.footerRetryBtn,
                    {
                      borderColor: colors.outline,
                      opacity: pressed ? 0.75 : 1,
                    },
                  ]}
                >
                  <RefreshIcon size={16} color={colors.primary} />
                  <Text
                    style={[
                      styles.footerRetryText,
                      { color: colors.primary },
                    ]}
                  >
                    {t.common.retry}
                  </Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.fabClearance} />
            )
          }
        />

        {/* Extended FAB: New Chat */}
        {effectiveAssistantId ? (
          <View
            style={[styles.fabContainer, { right: 16 + insets.right }]}
            pointerEvents="box-none"
          >
            <View>
              <Host
                matchContents
                colorScheme={theme.resolvedScheme}
                colorOverrides={theme.colorOverrides}
              >
                <ExtendedFloatingActionButton
                  expanded={fabExpanded}
                  onClick={() => onNewChat(effectiveAssistantId)}
                >
                  <ExtendedFloatingActionButton.Icon>
                    <Icon source={COMPOSE_ICONS.add} size={22} />
                  </ExtendedFloatingActionButton.Icon>
                  <ExtendedFloatingActionButton.Text>
                    <ComposeText>{t.hub.newTopic}</ComposeText>
                  </ExtendedFloatingActionButton.Text>
                </ExtendedFloatingActionButton>
              </Host>
              {hasNewTopicDraft ? (
                <View
                  pointerEvents="none"
                  style={[
                    styles.fabDraftDot,
                    {
                      backgroundColor: colors.primary,
                      borderColor: colors.surface,
                    },
                  ]}
                />
              ) : null}
            </View>
          </View>
        ) : null}
      </View>

      {/* Bottom Thumb Bar (64dp + nav bar safe area) */}
      <View
        style={[
          styles.bottomBar,
          {
            paddingBottom: insets.bottom,
            paddingLeft: 12 + insets.left,
            paddingRight: 8 + insets.right,
            height: 64 + insets.bottom,
            backgroundColor: colors.surfaceContainer,
            borderTopColor: colors.outlineVariant,
          },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.hub.accountTitle}
          onPress={() => setAccountOpen(true)}
          style={({ pressed }) => [
            styles.accountButton,
            pressed && { opacity: 0.78 },
          ]}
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
          <View style={styles.accountTextWrap}>
            <Text
              numberOfLines={1}
              style={[styles.accountName, { color: colors.onSurface }]}
            >
              {user.name}
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.accountRole, { color: colors.onSurfaceVariant }]}
            >
              {roleLabel}
            </Text>
          </View>
        </Pressable>

        <View style={styles.rowActions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t.hub.themeTitle}
            onPress={() => setThemeOpen(true)}
            style={styles.iconHit}
          >
            {themeIcon}
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t.hub.settingsTitle}
            onPress={() => setSettingsOpen(true)}
            style={styles.iconHit}
          >
            <SettingsIcon size={22} color={colors.onSurface} />
          </Pressable>
        </View>
      </View>

      {/* Hub Sheets & Dialogs */}
      <TopicActionSheet
        topic={actionTopic}
        onClose={() => setActionTopic(null)}
        onToggleFavorite={(topic) => {
          hub.favoriteMutation.mutate(
            { topicId: topic.id, favorite: !topic.isFavorite },
            {
              onSuccess: () => onInvalidateChat(["topics"]),
              onError: () =>
                ToastAndroid.show(t.hub.actionFailed, ToastAndroid.SHORT),
            },
          );
        }}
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
        <ConfirmDeleteDialog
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

      <AssistantActionSheet
        assistant={actionAssistant}
        isLastAssistant={hub.assistants.length <= 1}
        onClose={() => setActionAssistant(null)}
        onDelete={(assistant) => setDeletingAssistant(assistant)}
      />

      {deletingAssistant ? (
        <ConfirmDeleteDialog
          title={t.hub.deleteAssistantTitle}
          message={t.hub.deleteAssistantMessage(
            deletingAssistant.name,
            deletingAssistant.topicCount,
          )}
          onCancel={() => setDeletingAssistant(null)}
          onConfirm={() => {
            const target = deletingAssistant;
            setDeletingAssistant(null);
            const fallback =
              hub.assistants.find((a) => a.id !== target.id)?.id ?? null;
            const chatFallback =
              effectiveAssistantId && effectiveAssistantId !== target.id
                ? effectiveAssistantId
                : fallback;
            hub.deleteAssistantMutation.mutate(target.id, {
              onSuccess: () => {
                onInvalidateChat(["assistants"]);
                if (target.id === effectiveAssistantId && fallback) {
                  onSelectAssistant(fallback);
                }
                if (target.id === activeAssistantId) {
                  onCurrentAssistantDeleted(chatFallback);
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

      <QuickThemeSheet
        open={themeOpen}
        currentMode={theme.mode}
        onClose={() => setThemeOpen(false)}
        onSelectMode={onSelectThemeMode}
      />

      <TempSettingsMenuSheet
        open={settingsOpen}
        user={user}
        onClose={() => setSettingsOpen(false)}
        onOpenEmbed={onOpenEmbed}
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
  serverPill: {
    maxWidth: "66%",
    minHeight: 40,
    borderRadius: 999,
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
  railContainer: {
    height: 52,
    justifyContent: "center",
  },
  railContent: {
    gap: 8,
    alignItems: "center",
  },
  assistantPill: {
    minHeight: 38,
    borderRadius: 999,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    maxWidth: 180,
  },
  assistantEmoji: {
    fontSize: 16,
  },
  assistantName: {
    fontSize: 14,
    fontWeight: "600",
    flexShrink: 1,
  },
  demoBanner: {
    marginTop: 4,
    marginBottom: 4,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 2,
  },
  demoTitle: {
    fontSize: 13,
    fontWeight: "600",
  },
  demoText: {
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  listContent: {
    paddingTop: 4,
  },
  sectionBlock: {
    marginBottom: 12,
  },
  sectionHeader: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 4,
    paddingVertical: 8,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: "600",
  },
  topicRowShell: {
    overflow: "hidden",
  },
  cardTopRadius: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
  },
  cardBottomRadius: {
    borderBottomLeftRadius: 20,
    borderBottomRightRadius: 20,
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 16,
    opacity: 0.4,
  },
  topicRow: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 16,
    paddingRight: 4,
    gap: 8,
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
    borderRadius: 999,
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
  moreBtn: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  skeletonCard: {
    borderRadius: 20,
    overflow: "hidden",
    marginTop: 8,
  },
  skeletonRow: {
    height: 56,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  skeletonBar: {
    height: 14,
    borderRadius: 7,
  },
  skeletonTime: {
    width: 32,
    height: 12,
    borderRadius: 6,
  },
  stateBox: {
    paddingVertical: 56,
    alignItems: "center",
    gap: 14,
    paddingHorizontal: 24,
  },
  stateText: {
    fontSize: 15,
    textAlign: "center",
    lineHeight: 22,
  },
  retryBtn: {
    minHeight: 48,
    borderRadius: 999,
    paddingHorizontal: 20,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  retryBtnText: {
    fontSize: 14,
    fontWeight: "600",
  },
  footerSpinner: {
    paddingVertical: 18,
    alignItems: "center",
    marginBottom: 72,
  },
  footerError: {
    paddingVertical: 16,
    marginBottom: 72,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
  },
  footerErrorText: {
    fontSize: 13,
  },
  footerRetryBtn: {
    minHeight: 48,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  footerRetryText: {
    fontSize: 13,
    fontWeight: "600",
  },
  fabClearance: {
    height: 88,
  },
  fabContainer: {
    position: "absolute",
    bottom: 16,
    alignItems: "flex-end",
  },
  fabDraftDot: {
    position: "absolute",
    top: -2,
    right: -2,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
  },
  bottomBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  accountButton: {
    flex: 1,
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingRight: 8,
  },
  avatarCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarLetter: {
    fontSize: 15,
    fontWeight: "700",
  },
  accountTextWrap: {
    flex: 1,
  },
  accountName: {
    fontSize: 14,
    fontWeight: "600",
  },
  accountRole: {
    fontSize: 12,
  },
});
