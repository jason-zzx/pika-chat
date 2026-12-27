import { Host, LinearProgressIndicator } from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  DeleteIcon,
  EditIcon,
  ExternalLinkIcon,
} from "../../components/Icons";
import { ListState } from "../../components/ListState";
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
              style={[
                styles.budgetCard,
                { backgroundColor: colors.surfaceContainerLow },
              ]}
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
              {budget.isFull ? (
                <Text style={[styles.fullWarning, { color: colors.error }]}>
                  {mm.fullWarning}
                </Text>
              ) : null}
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
          <View
            style={[
              styles.entryCard,
              { backgroundColor: colors.surfaceContainerLow },
            ]}
          >
            <Text style={[styles.entryText, { color: colors.onSurface }]}>
              {item.content}
            </Text>
            <View style={styles.entryActions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t.common.edit}
                onPress={() => openEditor(item)}
                style={({ pressed }) => [
                  styles.iconBtn,
                  pressed && { opacity: 0.72 },
                ]}
              >
                <EditIcon size={19} color={colors.onSurfaceVariant} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t.common.delete}
                onPress={() => setDeletingEntry(item)}
                style={({ pressed }) => [
                  styles.iconBtn,
                  pressed && { opacity: 0.72 },
                ]}
              >
                <DeleteIcon size={19} color={colors.error} />
              </Pressable>
            </View>
          </View>
        )}
      />

      {/* Edit Memory Modal */}
      {editingEntry ? (
        <Modal
          transparent
          visible
          animationType="fade"
          onRequestClose={() => setEditingEntry(null)}
        >
          <KeyboardAvoidingView
            style={styles.modalBackdrop}
            behavior="height"
          >
            <View
              style={[
                styles.modalCard,
                { backgroundColor: colors.surfaceContainerHigh },
              ]}
            >
              <View style={styles.modalHeader}>
                <Text style={[styles.modalTitle, { color: colors.onSurface }]}>
                  {mm.editTitle}
                </Text>
                <Text
                  style={[
                    styles.counter,
                    { color: colors.onSurfaceVariant },
                  ]}
                >
                  {`${draftContent.length}/${MEMORY_CONTENT_LIMIT}`}
                </Text>
              </View>

              <TextInput
                autoFocus
                multiline
                value={draftContent}
                onChangeText={setDraftContent}
                maxLength={MEMORY_CONTENT_LIMIT}
                placeholder={mm.contentPlaceholder}
                placeholderTextColor={colors.onSurfaceVariant}
                textAlignVertical="top"
                style={[
                  styles.modalInput,
                  {
                    color: colors.onSurface,
                    backgroundColor: colors.surface,
                    borderColor: colors.outline,
                  },
                ]}
              />

              {editingEntry.source ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={verifyingSource || sourceUnavailable}
                  onPress={() => {
                    if (editingEntry.source) {
                      void handlePressSource(editingEntry, editingEntry.source);
                    }
                  }}
                  style={({ pressed }) => [
                    styles.sourceCard,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.outlineVariant,
                      opacity: sourceUnavailable
                        ? 0.6
                        : pressed
                          ? 0.8
                          : 1,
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
                      style={[
                        styles.sourceTitle,
                        { color: colors.onSurface },
                      ]}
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
                </Pressable>
              ) : null}

              {editError ? (
                <Text style={[styles.errorText, { color: colors.error }]}>
                  {editError}
                </Text>
              ) : null}

              <View style={styles.modalActions}>
                <Pressable
                  accessibilityRole="button"
                  disabled={updateMutation.isPending}
                  onPress={() => setEditingEntry(null)}
                  style={styles.modalBtn}
                >
                  <Text
                    style={[styles.modalBtnText, { color: colors.primary }]}
                  >
                    {t.common.cancel}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={!canSaveDraft}
                  onPress={() => {
                    setEditError(null);
                    updateMutation.mutate({
                      id: editingEntry.id,
                      version: editingEntry.version,
                      content: trimmedDraft,
                    });
                  }}
                  style={[styles.modalBtn, !canSaveDraft && { opacity: 0.45 }]}
                >
                  {updateMutation.isPending ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : (
                    <Text
                      style={[styles.modalBtnText, { color: colors.primary }]}
                    >
                      {t.common.save}
                    </Text>
                  )}
                </Pressable>
              </View>
            </View>
          </KeyboardAvoidingView>
        </Modal>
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
    borderRadius: 20,
    padding: 16,
    gap: 10,
    marginBottom: 4,
  },
  budgetLabel: {
    fontSize: 13,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  fullWarning: {
    fontSize: 13,
    lineHeight: 18,
  },
  entryCard: {
    borderRadius: 20,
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
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  modalCard: {
    borderRadius: 24,
    padding: 20,
    gap: 14,
  },
  modalHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: "600",
  },
  counter: {
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  modalInput: {
    minHeight: 112,
    maxHeight: 220,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    lineHeight: 21,
  },
  sourceCard: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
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
  errorText: {
    fontSize: 13,
    lineHeight: 18,
  },
  modalActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
  },
  modalBtn: {
    minHeight: 48,
    paddingHorizontal: 14,
    justifyContent: "center",
  },
  modalBtnText: {
    fontSize: 15,
    fontWeight: "600",
  },
});
