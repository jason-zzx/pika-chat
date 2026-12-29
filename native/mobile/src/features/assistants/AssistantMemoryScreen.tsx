import { Host, LinearProgressIndicator } from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  ToastAndroid,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ErrorBanner } from "../../components/ErrorBanner";
import { FormField } from "../../components/FormField";
import {
  DeleteIcon,
  EditIcon,
  ExternalLinkIcon,
} from "../../components/Icons";
import { ListState } from "../../components/ListState";
import { ModalDialog } from "../../components/ModalDialog";
import { PressableRipple } from "../../components/PressableRipple";
import { ScreenTopBar } from "../../components/ScreenTopBar";
import { intlLocale, useLocale, useMessages } from "../../i18n";
import {
  deleteMemory,
  listMemories,
  updateMemory,
  type AssistantSummary,
  type MemoryEntry,
  type MemorySource,
} from "../../lib/api";
import { resolveApiErrorMessage } from "../../lib/api-error-messages";
import {
  computeMemoryBudget,
  MEMORY_CONTENT_LIMIT,
} from "../../lib/memory-budget";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import { cardSurface, centeredColumnStyle } from "../../theme/tokens";
import { ConfirmDialog } from "../hub/HubSheets";

type AssistantMemoryScreenProps = {
  origin: string;
  userId: string;
  assistant: AssistantSummary;
  onBack: () => void;
  onJumpToSource: (assistantId: string, source: MemorySource) => void;
  onInvalidateChat: (domains: MobileInvalidateDomain[]) => void;
};

export function AssistantMemoryScreen({
  origin,
  userId,
  assistant,
  onBack,
  onJumpToSource,
  onInvalidateChat,
}: AssistantMemoryScreenProps) {
  const theme = usePikaTheme();
  const { colors } = theme;
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { locale } = useLocale();
  const t = useMessages();
  const mm = t.memory;

  const queryKey = ["memories", origin, userId, assistant.id] as const;

  const memoriesQuery = useQuery({
    queryKey,
    queryFn: () => listMemories(origin, assistant.id),
    staleTime: 0,
    gcTime: 0,
  });

  const [refreshing, setRefreshing] = useState(false);
  const [editingEntry, setEditingEntry] = useState<MemoryEntry | null>(null);
  const [draftContent, setDraftContent] = useState("");
  const [editError, setEditError] = useState<string | null>(null);
  const [verifyingSource, setVerifyingSource] = useState(false);
  const [sourceUnavailable, setSourceUnavailable] = useState(false);
  const [deletingEntry, setDeletingEntry] = useState<MemoryEntry | null>(null);

  const updateMutation = useMutation({
    mutationFn: (input: { id: string; version: number; content: string }) =>
      updateMemory(origin, assistant.id, input.id, {
        version: input.version,
        content: input.content,
      }),
    onSuccess: () => {
      setEditingEntry(null);
      setEditError(null);
      onInvalidateChat(["memories"]);
    },
    onError: (err) => {
      // Keep edit dialog open with user's draft intact on 409 conflict / duplicate / full.
      setEditError(resolveApiErrorMessage(err, mm.saveFailed));
    },
    onSettled: () => {
      // Per assistant-memory.md: invalidate on settlement including conflicts so closing the dialog sees fresh versions.
      void queryClient.invalidateQueries({ queryKey });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (input: { id: string; version: number }) =>
      deleteMemory(origin, assistant.id, input.id, input.version),
    onSuccess: () => {
      onInvalidateChat(["memories"]);
      ToastAndroid.show(mm.deletedToast, ToastAndroid.SHORT);
    },
    onError: (err) => {
      ToastAndroid.show(
        resolveApiErrorMessage(err, mm.deleteFailed),
        ToastAndroid.SHORT,
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey });
    },
  });

  const entries = memoriesQuery.data ?? [];
  const budget = computeMemoryBudget(entries);
  // A failed refetch during source verification keeps the list behind the open edit dialog.
  const showLoadError = memoriesQuery.isError && !editingEntry;

  function openEditor(entry: MemoryEntry) {
    setEditingEntry(entry);
    setDraftContent(entry.content);
    setEditError(null);
    setSourceUnavailable(false);
  }

  async function handlePressSource(entry: MemoryEntry, source: MemorySource) {
    setVerifyingSource(true);
    setSourceUnavailable(false);
    try {
      const fresh = await memoriesQuery.refetch();
      const stillValid =
        fresh.isSuccess &&
        fresh.data.some(
          (row) =>
            row.id === entry.id && row.source?.messageId === source.messageId,
        );
      if (!stillValid) {
        setSourceUnavailable(true);
        return;
      }
      setEditingEntry(null);
      onJumpToSource(assistant.id, source);
    } finally {
      setVerifyingSource(false);
    }
  }

  const trimmedDraft = draftContent.trim();
  const canSaveDraft =
    editingEntry !== null &&
    trimmedDraft.length > 0 &&
    trimmedDraft !== editingEntry.content &&
    !updateMutation.isPending;

  const cardStyle = cardSurface(colors);

  return (
    <View style={[styles.flex1, { backgroundColor: colors.surface }]}>
      <ScreenTopBar
        title={mm.title}
        subtitle={`${assistant.icon} ${assistant.name}`}
        onBack={onBack}
      />

      <FlatList
        data={showLoadError ? [] : entries}
        keyExtractor={(item) => item.id}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={colors.primary}
            colors={[colors.primary]}
            onRefresh={() => {
              setRefreshing(true);
              void memoriesQuery.refetch().finally(() => setRefreshing(false));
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
        ListHeaderComponent={
          memoriesQuery.data && !showLoadError ? (
            <View
              style={[styles.budgetCard, cardStyle, centeredColumnStyle]}
            >
              <Text
                style={[
                  styles.budgetLabel,
                  { color: colors.onSurfaceVariant },
                ]}
              >
                {mm.usageLabel(budget.percentLabel)}
              </Text>
              <Host
                matchContents={{ vertical: true }}
                colorScheme={theme.resolvedScheme}
                colorOverrides={theme.colorOverrides}
              >
                <LinearProgressIndicator
                  progress={budget.percent / 100}
                  color={budget.isFull ? colors.error : colors.primary}
                  trackColor={colors.surfaceContainerHigh}
                  gapSize={0}
                  drawStopIndicator={{ stopSize: 0, color: "transparent" }}
                  modifiers={[fillMaxWidth()]}
                />
              </Host>
              {budget.isFull ? <ErrorBanner text={mm.fullWarning} /> : null}
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          <ListState
            isPending={memoriesQuery.isPending}
            isError={memoriesQuery.isError}
            errorText={mm.loadFailed}
            emptyText={mm.empty}
            onRetry={() => {
              void memoriesQuery.refetch();
            }}
          />
        }
        renderItem={({ item }) => (
          <View style={[styles.entryCard, cardStyle, centeredColumnStyle]}>
            <Text style={[styles.entryText, { color: colors.onSurface }]}>
              {item.content}
            </Text>
            <View style={styles.entryActions}>
              <PressableRipple
                borderless
                accessibilityRole="button"
                accessibilityLabel={t.common.edit}
                onPress={() => openEditor(item)}
                style={styles.iconBtn}
              >
                <EditIcon size={19} color={colors.onSurfaceVariant} />
              </PressableRipple>
              <PressableRipple
                borderless
                accessibilityRole="button"
                accessibilityLabel={t.common.delete}
                onPress={() => setDeletingEntry(item)}
                style={styles.iconBtn}
              >
                <DeleteIcon size={19} color={colors.error} />
              </PressableRipple>
            </View>
          </View>
        )}
      />

      {/* Edit Memory Modal */}
      {editingEntry ? (
        <ModalDialog
          title={mm.editTitle}
          headerRight={
            <Text style={[styles.counter, { color: colors.onSurfaceVariant }]}>
              {`${draftContent.length}/${MEMORY_CONTENT_LIMIT}`}
            </Text>
          }
          confirmDisabled={!canSaveDraft}
          confirmPending={updateMutation.isPending}
          onCancel={() => setEditingEntry(null)}
          onConfirm={() => {
            setEditError(null);
            updateMutation.mutate({
              id: editingEntry.id,
              version: editingEntry.version,
              content: trimmedDraft,
            });
          }}
        >
          <FormField
            autoFocus
            multiline
            value={draftContent}
            onChangeText={setDraftContent}
            maxLength={MEMORY_CONTENT_LIMIT}
            placeholder={mm.contentPlaceholder}
            errorText={editError}
          />

          {editingEntry.source ? (
            <PressableRipple
              accessibilityRole="button"
              disabled={verifyingSource || sourceUnavailable}
              onPress={() => {
                if (editingEntry.source) {
                  void handlePressSource(editingEntry, editingEntry.source);
                }
              }}
              style={[
                styles.sourceCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.cardBorder,
                  opacity: sourceUnavailable ? 0.6 : 1,
                },
              ]}
            >
              <View style={styles.flex1}>
                <Text
                  style={[
                    styles.sourceLabel,
                    { color: colors.onSurfaceVariant },
                  ]}
                >
                  {verifyingSource
                    ? mm.sourceChecking
                    : sourceUnavailable
                      ? mm.sourceUnavailable
                      : mm.sourceLabel}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.sourceTitle, { color: colors.onSurface }]}
                >
                  {editingEntry.source.title}
                </Text>
                <Text
                  style={[
                    styles.sourceMeta,
                    { color: colors.onSurfaceVariant },
                  ]}
                >
                  {`${editingEntry.source.role === "user" ? mm.roleUser : mm.roleAssistant} · ${new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "medium", timeStyle: "short" }).format(new Date(editingEntry.source.createdAt))}`}
                </Text>
              </View>
              {verifyingSource ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <ExternalLinkIcon
                  size={18}
                  color={
                    sourceUnavailable
                      ? colors.onSurfaceVariant
                      : colors.primary
                  }
                />
              )}
            </PressableRipple>
          ) : null}
        </ModalDialog>
      ) : null}

      {deletingEntry ? (
        <ConfirmDialog
          title={mm.deleteTitle}
          message={mm.deleteMessage}
          onCancel={() => setDeletingEntry(null)}
          onConfirm={() => {
            const target = deletingEntry;
            setDeletingEntry(null);
            deleteMutation.mutate({ id: target.id, version: target.version });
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
    gap: 10,
  },
  budgetCard: {
    padding: 16,
    gap: 10,
    marginBottom: 4,
  },
  budgetLabel: {
    fontSize: 13,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  entryCard: {
    paddingLeft: 16,
    paddingRight: 6,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  entryText: {
    flex: 1,
    fontSize: 15,
    lineHeight: 22,
    paddingTop: 4,
  },
  entryActions: {
    flexDirection: "row",
    alignItems: "center",
  },
  iconBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  counter: {
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  sourceCard: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: "hidden",
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  sourceLabel: {
    fontSize: 11,
    fontWeight: "600",
  },
  sourceTitle: {
    fontSize: 14,
    fontWeight: "500",
    marginTop: 2,
  },
  sourceMeta: {
    fontSize: 12,
    marginTop: 2,
  },
});
