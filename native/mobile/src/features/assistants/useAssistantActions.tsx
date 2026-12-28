import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { File } from "expo-file-system";
import { useCallback, useState } from "react";
import { ToastAndroid } from "react-native";

import PikaWebViewModule from "../../../modules/pika-webview";
import { getMessages, useMessages } from "../../i18n";
import {
  deleteAssistant,
  listAssistants,
  notifyUnauthorized,
  parseApiErrorBody,
  type AssistantSummary,
} from "../../lib/api";
import { resolveApiErrorMessage } from "../../lib/api-error-messages";
import type { WorkspaceOverlay } from "../../lib/embed-invalidation";
import type { ServerEntry } from "../../lib/storage";
import { AssistantActionSheet, ConfirmDialog } from "../hub/HubSheets";
import { hubKeys } from "../hub/useHubData";

type UseAssistantActionsParams = {
  server: ServerEntry | null;
  userId: string | null;
  effectiveAssistantId: string | null;
  activeAssistantId: string | null;
  isSameWorkspaceServer: (targetServerId: string) => boolean;
  canAutoNavigateImport: () => boolean;
  onOpenOverlay: (overlay: WorkspaceOverlay) => void;
  onSelectAssistant: (assistantId: string) => void;
  onCurrentAssistantDeleted: (fallbackAssistantId: string | null) => void;
  onNavigateImportedTopic: (assistantId: string, topicId: string) => void;
  onInvalidateChat: (domains: MobileInvalidateDomain[]) => void;
};

export function useAssistantActions({
  server,
  userId,
  effectiveAssistantId,
  activeAssistantId,
  isSameWorkspaceServer,
  canAutoNavigateImport,
  onOpenOverlay,
  onSelectAssistant,
  onCurrentAssistantDeleted,
  onNavigateImportedTopic,
  onInvalidateChat,
}: UseAssistantActionsParams) {
  const queryClient = useQueryClient();
  const t = useMessages();

  const [actionAssistant, setActionAssistant] =
    useState<AssistantSummary | null>(null);
  const [deletingAssistant, setDeletingAssistant] =
    useState<AssistantSummary | null>(null);
  const [importing, setImporting] = useState(false);

  const origin = server?.url ?? "";
  const uid = userId ?? "";
  const assistantsQuery = useQuery({
    queryKey: hubKeys.assistants(origin, uid),
    queryFn: () => listAssistants(origin),
    enabled: Boolean(server && userId),
    staleTime: 10_000,
  });

  const assistants = assistantsQuery.data?.assistants ?? [];

  const deleteMutation = useMutation({
    mutationFn: (assistantId: string) => deleteAssistant(origin, assistantId),
  });

  const dismissAssistantSheets = useCallback(() => {
    setActionAssistant(null);
    setDeletingAssistant(null);
  }, []);

  const handleImportZip = useCallback(
    async (assistant: AssistantSummary) => {
      if (importing || !server || !userId) return;
      const picked = await File.pickFileAsync({
        mimeTypes: ["application/zip"],
      });
      if (picked.canceled) return;

      const targetServerId = server.id;
      const targetOrigin = server.url;
      setImporting(true);
      try {
        const result = await PikaWebViewModule.importConversationZip(
          targetOrigin,
          assistant.id,
          picked.result.uri,
        );
        if (!result) {
          ToastAndroid.show(
            getMessages().errors.importInvalidFile,
            ToastAndroid.SHORT,
          );
          return;
        }
        if (result.status === 401) {
          notifyUnauthorized(targetOrigin);
          return;
        }
        if (result.status < 200 || result.status >= 300) {
          const err = parseApiErrorBody(
            result.status,
            result.body,
            `/api/assistants/${assistant.id}/topics/import`,
          );
          ToastAndroid.show(
            resolveApiErrorMessage(err, getMessages().hub.actionFailed),
            ToastAndroid.SHORT,
          );
          return;
        }

        const { topic } = JSON.parse(result.body) as {
          topic: { id: string; assistantId: string };
        };
        void queryClient.invalidateQueries({
          queryKey: hubKeys.all(targetOrigin, userId),
        });

        if (!isSameWorkspaceServer(targetServerId)) {
          return;
        }
        onInvalidateChat(["assistants", "topics"]);

        if (canAutoNavigateImport()) {
          onNavigateImportedTopic(topic.assistantId, topic.id);
          return;
        }
        ToastAndroid.show(
          getMessages().hub.importSuccessToast,
          ToastAndroid.SHORT,
        );
      } catch {
        ToastAndroid.show(getMessages().hub.actionFailed, ToastAndroid.SHORT);
      } finally {
        setImporting(false);
      }
    },
    [
      importing,
      server,
      userId,
      queryClient,
      isSameWorkspaceServer,
      canAutoNavigateImport,
      onInvalidateChat,
      onNavigateImportedTopic,
    ],
  );

  const sheets = (
    <>
      <AssistantActionSheet
        assistant={actionAssistant}
        isLastAssistant={assistants.length <= 1}
        importing={importing}
        onClose={() => setActionAssistant(null)}
        onEdit={(assistant) =>
          onOpenOverlay({ kind: "assistant-editor", editing: assistant })
        }
        onMemory={(assistant) =>
          onOpenOverlay({ kind: "assistant-memory", assistant })
        }
        onKnowledge={(assistant) =>
          onOpenOverlay({ kind: "assistant-knowledge", assistant })
        }
        onImportZip={(assistant) => {
          void handleImportZip(assistant);
        }}
        onDelete={(assistant) => setDeletingAssistant(assistant)}
      />

      {deletingAssistant ? (
        <ConfirmDialog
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
              assistants.find((a) => a.id !== target.id)?.id ?? null;
            const chatFallback =
              effectiveAssistantId && effectiveAssistantId !== target.id
                ? effectiveAssistantId
                : fallback;
            deleteMutation.mutate(target.id, {
              onSuccess: () => {
                void queryClient.invalidateQueries({
                  queryKey: hubKeys.assistants(origin, uid),
                });
                onInvalidateChat(["assistants"]);
                if (target.id === effectiveAssistantId && fallback) {
                  onSelectAssistant(fallback);
                }
                if (target.id === activeAssistantId) {
                  onCurrentAssistantDeleted(chatFallback);
                }
              },
              onError: (err) =>
                ToastAndroid.show(
                  resolveApiErrorMessage(err, t.hub.actionFailed),
                  ToastAndroid.SHORT,
                ),
            });
          }}
        />
      ) : null}
    </>
  );

  return {
    importing,
    openAssistantActions: setActionAssistant,
    dismissAssistantSheets,
    sheets,
  };
}
