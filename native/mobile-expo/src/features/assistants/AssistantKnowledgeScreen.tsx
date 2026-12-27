import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { File, UploadType } from "expo-file-system";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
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
  DeleteIcon,
  ExternalLinkIcon,
  UploadIcon,
  WarningIcon,
} from "../../components/Icons";
import { ListState } from "../../components/ListState";
import { ScreenTopBar } from "../../components/ScreenTopBar";
import { StatusBanner } from "../../components/StatusBanner";
import { intlLocale, useLocale, useMessages } from "../../i18n";
import {
  deleteKnowledge,
  getFileLimits,
  listKnowledge,
  type AssistantSummary,
  type KnowledgeDocument,
} from "../../lib/api";
import { resolveApiErrorMessage } from "../../lib/api-error-messages";
import {
  formatBytes,
  uploadKnowledgeDocument,
  type KnowledgeUploadPhase,
} from "../../lib/knowledge-upload";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import { ConfirmDialog } from "../hub/HubSheets";

type AssistantKnowledgeScreenProps = {
  origin: string;
  userId: string;
  assistant: AssistantSummary;
  onBack: () => void;
  onInvalidateChat: (domains: MobileInvalidateDomain[]) => void;
  backGuardRef: React.MutableRefObject<(() => boolean) | null>;
};

export function AssistantKnowledgeScreen({
  origin,
  userId,
  assistant,
  onBack,
  onInvalidateChat,
  backGuardRef,
}: AssistantKnowledgeScreenProps) {
  const { colors } = usePikaTheme();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { locale } = useLocale();
  const t = useMessages();
  const kn = t.knowledge;

  const docsKey = ["knowledge", origin, userId, assistant.id] as const;

  const docsQuery = useQuery({
    queryKey: docsKey,
    queryFn: () => listKnowledge(origin, assistant.id),
    staleTime: 0,
    gcTime: 0,
  });

  const [refreshing, setRefreshing] = useState(false);
  const [uploadPhase, setUploadPhase] = useState<KnowledgeUploadPhase | null>(
    null,
  );
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [deletingDoc, setDeletingDoc] = useState<KnowledgeDocument | null>(
    null,
  );
  const [confirmCancelUpload, setConfirmCancelUpload] = useState(false);
  const uploadAbortRef = useRef<AbortController | null>(null);

  useEffect(
    () => () => {
      uploadAbortRef.current?.abort();
    },
    [],
  );

  const isUploading = uploadPhase?.stage === "uploading";

  useEffect(() => {
    if (!isUploading) return;
    backGuardRef.current = () => {
      setConfirmCancelUpload(true);
      return true;
    };
    return () => {
      backGuardRef.current = null;
      setConfirmCancelUpload(false);
    };
  }, [isUploading, backGuardRef]);

  const deleteMutation = useMutation({
    mutationFn: (documentId: string) =>
      deleteKnowledge(origin, assistant.id, documentId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: docsKey });
      onInvalidateChat(["knowledge", "files"]);
    },
    onError: (err) => {
      ToastAndroid.show(
        resolveApiErrorMessage(err, kn.deleteFailed),
        ToastAndroid.SHORT,
      );
    },
  });

  async function handleUpload() {
    if (uploadPhase) return;
    const picked = await File.pickFileAsync();
    if (picked.canceled) return;

    setUploadError(null);
    setUploadPhase({ stage: "uploading", progress: 0 });
    const controller = new AbortController();
    uploadAbortRef.current = controller;

    try {
      const meta = await PikaWebViewModule.resolveContentUriMeta(
        picked.result.uri,
      );
      await uploadKnowledgeDocument({
        origin,
        assistantId: assistant.id,
        file: meta,
        limits: await getFileLimits(origin),
        onPhase: setUploadPhase,
        uploadMultipart: ({ url, ...options }) =>
          picked.result
            .createUploadTask(url, {
              ...options,
              httpMethod: "POST",
              uploadType: UploadType.MULTIPART,
              fieldName: "file",
              signal: controller.signal,
            })
            .uploadAsync(),
      });
      void queryClient.invalidateQueries({ queryKey: docsKey });
      onInvalidateChat(["knowledge", "files"]);
    } catch (err) {
      if (!controller.signal.aborted) {
        setUploadError(resolveApiErrorMessage(err, kn.uploadFailed));
      }
    } finally {
      uploadAbortRef.current = null;
      setUploadPhase(null);
    }
  }

  const uploadStatusText =
    uploadPhase === null
      ? null
      : uploadPhase.stage === "extracting"
        ? kn.extracting
        : uploadPhase.progress !== null
          ? kn.uploadingProgress(uploadPhase.progress)
          : kn.uploading;

  return (
    <View style={[styles.flex1, { backgroundColor: colors.surface }]}>
      <ScreenTopBar
        title={kn.title}
        subtitle={`${assistant.icon} ${assistant.name}`}
        onBack={onBack}
        right={
          <Pressable
            accessibilityRole="button"
            hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
            disabled={uploadPhase !== null}
            onPress={() => {
              void handleUpload();
            }}
            style={({ pressed }) => [
              styles.uploadBtn,
              {
                backgroundColor: colors.primary,
                opacity: uploadPhase !== null ? 0.55 : pressed ? 0.85 : 1,
              },
            ]}
          >
            <UploadIcon size={16} color={colors.onPrimary} />
            <Text style={[styles.uploadBtnText, { color: colors.onPrimary }]}>
              {kn.upload}
            </Text>
          </Pressable>
        }
      />

      {uploadStatusText ? <StatusBanner text={uploadStatusText} /> : null}

      {uploadError ? (
        <View
          style={[
            styles.errorBanner,
            {
              backgroundColor: colors.surfaceContainerHigh,
              marginLeft: 16 + insets.left,
              marginRight: 16 + insets.right,
            },
          ]}
        >
          <Text style={[styles.errorText, { color: colors.error }]}>
            {uploadError}
          </Text>
        </View>
      ) : null}

      <FlatList
        data={docsQuery.isError ? [] : docsQuery.data}
        keyExtractor={(item) => item.id}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={colors.primary}
            colors={[colors.primary]}
            onRefresh={() => {
              setRefreshing(true);
              void docsQuery.refetch().finally(() => setRefreshing(false));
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
            isPending={docsQuery.isPending}
            isError={docsQuery.isError}
            errorText={kn.loadFailed}
            emptyText={kn.empty}
            onRetry={() => {
              void docsQuery.refetch();
            }}
          />
        }
        renderItem={({ item }) => {
          const originalUrl = `${origin}/api/assistants/${encodeURIComponent(assistant.id)}/knowledge/${encodeURIComponent(item.id)}/file`;
          const coverageText =
            item.coverage === "blankPages"
              ? kn.coverageBlankPages
              : item.coverage === "missingSections"
                ? kn.coverageMissingSections
                : null;

          return (
            <View
              style={[
                styles.card,
                { backgroundColor: colors.surfaceContainerLow },
              ]}
            >
              <View style={styles.docHeader}>
                <View style={styles.docInfo}>
                  <Text
                    style={[styles.docName, { color: colors.onSurface }]}
                  >
                    {item.filename}
                  </Text>
                  <Text
                    style={[styles.docMeta, { color: colors.onSurfaceVariant }]}
                  >
                    {`${formatBytes(item.sizeBytes)} · ${new Intl.DateTimeFormat(intlLocale(locale), { dateStyle: "short", timeStyle: "short" }).format(new Date(item.createdAt))}`}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={kn.viewOriginal}
                  onPress={() => {
                    void PikaWebViewModule.openAuthenticatedFile(
                      origin,
                      originalUrl,
                    );
                  }}
                  style={({ pressed }) => [
                    styles.iconBtn,
                    pressed && { opacity: 0.72 },
                  ]}
                >
                  <ExternalLinkIcon
                    size={19}
                    color={colors.onSurfaceVariant}
                  />
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t.common.delete}
                  disabled={deleteMutation.isPending}
                  onPress={() => setDeletingDoc(item)}
                  style={({ pressed }) => [
                    styles.iconBtn,
                    pressed && { opacity: 0.72 },
                  ]}
                >
                  <DeleteIcon size={19} color={colors.error} />
                </Pressable>
              </View>

              {coverageText ? (
                <View
                  style={[
                    styles.coverageRow,
                    { backgroundColor: colors.surfaceContainerHigh },
                  ]}
                >
                  <WarningIcon size={16} color={colors.error} />
                  <Text style={[styles.coverageText, { color: colors.error }]}>
                    {coverageText}
                  </Text>
                </View>
              ) : null}
            </View>
          );
        }}
      />

      {deletingDoc ? (
        <ConfirmDialog
          title={kn.deleteTitle}
          message={kn.deleteMessage(deletingDoc.filename)}
          onCancel={() => setDeletingDoc(null)}
          onConfirm={() => {
            const target = deletingDoc;
            setDeletingDoc(null);
            deleteMutation.mutate(target.id);
          }}
        />
      ) : null}

      {confirmCancelUpload ? (
        <ConfirmDialog
          title={kn.cancelUploadTitle}
          message={kn.cancelUploadMessage}
          cancelLabel={t.common.stay}
          confirmLabel={t.common.leave}
          onCancel={() => setConfirmCancelUpload(false)}
          onConfirm={() => {
            backGuardRef.current = null;
            onBack();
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
  uploadBtn: {
    minHeight: 40,
    borderRadius: 999,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  uploadBtnText: {
    fontSize: 13,
    fontWeight: "600",
  },
  errorBanner: {
    marginTop: 10,
    borderRadius: 14,
    padding: 12,
  },
  errorText: {
    fontSize: 13,
    lineHeight: 18,
  },
  listContent: {
    paddingTop: 12,
    gap: 10,
  },
  card: {
    borderRadius: 20,
    paddingLeft: 16,
    paddingRight: 6,
    paddingVertical: 12,
    gap: 10,
  },
  docHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  docInfo: {
    flex: 1,
    gap: 3,
    paddingRight: 6,
  },
  docName: {
    fontSize: 15,
    fontWeight: "600",
  },
  docMeta: {
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  iconBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  coverageRow: {
    marginRight: 10,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  coverageText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
  },
});
