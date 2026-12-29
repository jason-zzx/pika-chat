import {
  AlertDialog,
  Column,
  HorizontalDivider,
  Host,
  Icon,
  ListItem,
  Text as ComposeText,
  TextButton,
} from "@expo/ui/jetpack-compose";
import {
  clickable,
  padding,
  verticalScroll,
} from "@expo/ui/jetpack-compose/modifiers";
import { useEffect, useState } from "react";

import { FormField } from "../../components/FormField";
import { COMPOSE_ICONS } from "../../components/Icons";
import { ModalDialog } from "../../components/ModalDialog";
import { useMessages } from "../../i18n";
import type {
  AssistantSummary,
  SessionUser,
  TopicSummary,
} from "../../lib/api";
import type { ServerEntry } from "../../lib/storage";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import { BottomSheet } from "../sheets/sheet-layout";

export function TopicActionSheet({
  topic,
  onClose,
  onToggleFavorite,
  onRename,
  onDelete,
}: {
  topic: TopicSummary | null;
  onClose: () => void;
  onToggleFavorite: (topic: TopicSummary) => void;
  onRename: (topic: TopicSummary) => void;
  onDelete: (topic: TopicSummary) => void;
}) {
  const { colors } = usePikaTheme();
  const t = useMessages();
  if (!topic) return null;

  return (
    <BottomSheet onDismiss={onClose}>
      <Column modifiers={[verticalScroll(), padding(0, 0, 0, 24)]}>
        <ComposeText
          modifiers={[padding(20, 4, 20, 8)]}
          style={{ typography: "titleMedium" }}
          maxLines={1}
        >
          {topic.title}
        </ComposeText>
        <ListItem
          colors={{ containerColor: colors.sheetBg }}
          modifiers={[
            clickable(() => {
              onClose();
              onToggleFavorite(topic);
            }),
          ]}
        >
          <ListItem.LeadingContent>
            <Icon
              source={
                topic.isFavorite
                  ? COMPOSE_ICONS.starFilled
                  : COMPOSE_ICONS.star
              }
              size={22}
            />
          </ListItem.LeadingContent>
          <ListItem.HeadlineContent>
            <ComposeText>
              {topic.isFavorite ? t.hub.unfavorite : t.hub.favorite}
            </ComposeText>
          </ListItem.HeadlineContent>
        </ListItem>
        <ListItem
          colors={{ containerColor: colors.sheetBg }}
          modifiers={[
            clickable(() => {
              onClose();
              onRename(topic);
            }),
          ]}
        >
          <ListItem.LeadingContent>
            <Icon source={COMPOSE_ICONS.edit} size={22} />
          </ListItem.LeadingContent>
          <ListItem.HeadlineContent>
            <ComposeText>{t.hub.rename}</ComposeText>
          </ListItem.HeadlineContent>
        </ListItem>
        <ListItem
          colors={{
            containerColor: colors.sheetBg,
            contentColor: colors.error,
            leadingContentColor: colors.error,
          }}
          modifiers={[
            clickable(() => {
              onClose();
              onDelete(topic);
            }),
          ]}
        >
          <ListItem.LeadingContent>
            <Icon source={COMPOSE_ICONS.delete} size={22} />
          </ListItem.LeadingContent>
          <ListItem.HeadlineContent>
            <ComposeText>{t.common.delete}</ComposeText>
          </ListItem.HeadlineContent>
        </ListItem>
      </Column>
    </BottomSheet>
  );
}

export function RenameTopicDialog({
  topic,
  onClose,
  onSubmit,
}: {
  topic: TopicSummary | null;
  onClose: () => void;
  onSubmit: (topic: TopicSummary, title: string) => void;
}) {
  const t = useMessages();
  const [title, setTitle] = useState(topic?.title ?? "");

  useEffect(() => {
    if (topic) setTitle(topic.title);
  }, [topic]);

  if (!topic) return null;
  const trimmed = title.trim();

  function handleSave() {
    if (!topic || !trimmed) return;
    onSubmit(topic, trimmed);
    onClose();
  }

  return (
    <ModalDialog
      title={t.hub.renameTitle}
      confirmDisabled={!trimmed}
      dismissOnBackdrop
      onCancel={onClose}
      onConfirm={handleSave}
    >
      <FormField
        autoFocus
        value={title}
        onChangeText={setTitle}
        placeholder={t.hub.renamePlaceholder}
        returnKeyType="done"
        onSubmitEditing={handleSave}
      />
    </ModalDialog>
  );
}

export function ConfirmDialog({
  title,
  message,
  cancelLabel,
  confirmLabel,
  onCancel,
  onConfirm,
}: {
  title: string;
  message: string;
  /** Defaults to "Cancel". */
  cancelLabel?: string;
  /** Defaults to "Delete". */
  confirmLabel?: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const theme = usePikaTheme();
  const { colors } = theme;
  const t = useMessages();
  return (
    <Host
      matchContents
      colorScheme={theme.resolvedScheme}
      colorOverrides={theme.colorOverrides}
    >
      <AlertDialog
        colors={{
          containerColor: colors.sheetBg,
          titleContentColor: colors.onSurface,
          textContentColor: colors.onSurfaceVariant,
        }}
        onDismissRequest={onCancel}
      >
        <AlertDialog.Title>
          <ComposeText style={{ fontSize: 20, fontWeight: "600" }}>
            {title}
          </ComposeText>
        </AlertDialog.Title>
        <AlertDialog.Text>
          <ComposeText>{message}</ComposeText>
        </AlertDialog.Text>
        <AlertDialog.DismissButton>
          <TextButton onClick={onCancel}>
            <ComposeText>{cancelLabel ?? t.common.cancel}</ComposeText>
          </TextButton>
        </AlertDialog.DismissButton>
        <AlertDialog.ConfirmButton>
          <TextButton onClick={onConfirm}>
            <ComposeText>{confirmLabel ?? t.common.delete}</ComposeText>
          </TextButton>
        </AlertDialog.ConfirmButton>
      </AlertDialog>
    </Host>
  );
}

export function AssistantActionSheet({
  assistant,
  isLastAssistant,
  importing,
  onClose,
  onEdit,
  onMemory,
  onKnowledge,
  onImportZip,
  onDelete,
}: {
  assistant: AssistantSummary | null;
  isLastAssistant: boolean;
  importing: boolean;
  onClose: () => void;
  onEdit: (assistant: AssistantSummary) => void;
  onMemory: (assistant: AssistantSummary) => void;
  onKnowledge: (assistant: AssistantSummary) => void;
  onImportZip: (assistant: AssistantSummary) => void;
  onDelete: (assistant: AssistantSummary) => void;
}) {
  const { colors } = usePikaTheme();
  const t = useMessages();
  if (!assistant) return null;

  const screens = [
    { icon: COMPOSE_ICONS.edit, label: t.hub.editAssistant, open: onEdit },
    { icon: COMPOSE_ICONS.memory, label: t.hub.manageMemory, open: onMemory },
    { icon: COMPOSE_ICONS.book, label: t.hub.manageKnowledge, open: onKnowledge },
  ];

  return (
    <BottomSheet onDismiss={onClose}>
      <Column modifiers={[verticalScroll(), padding(0, 0, 0, 24)]}>
        <ComposeText
          modifiers={[padding(20, 4, 20, 8)]}
          style={{ typography: "titleMedium" }}
          maxLines={1}
        >
          {`${assistant.icon} ${assistant.name}`}
        </ComposeText>
        {screens.map((screen) => (
          <ListItem
            key={screen.label}
            colors={{ containerColor: colors.sheetBg }}
            modifiers={[
              clickable(() => {
                onClose();
                screen.open(assistant);
              }),
            ]}
          >
            <ListItem.LeadingContent>
              <Icon source={screen.icon} size={22} />
            </ListItem.LeadingContent>
            <ListItem.HeadlineContent>
              <ComposeText>{screen.label}</ComposeText>
            </ListItem.HeadlineContent>
          </ListItem>
        ))}
        <ListItem
          colors={
            importing
              ? {
                  containerColor: colors.sheetBg,
                  contentColor: colors.outline,
                  leadingContentColor: colors.outline,
                  supportingContentColor: colors.outline,
                }
              : { containerColor: colors.sheetBg }
          }
          modifiers={
            importing
              ? []
              : [
                  clickable(() => {
                    onClose();
                    onImportZip(assistant);
                  }),
                ]
          }
        >
          <ListItem.LeadingContent>
            <Icon source={COMPOSE_ICONS.upload} size={22} />
          </ListItem.LeadingContent>
          <ListItem.HeadlineContent>
            <ComposeText>{t.hub.importConversation}</ComposeText>
          </ListItem.HeadlineContent>
          {importing ? (
            <ListItem.SupportingContent>
              <ComposeText>{t.hub.importingBanner}</ComposeText>
            </ListItem.SupportingContent>
          ) : null}
        </ListItem>
        <HorizontalDivider modifiers={[padding(16, 4, 16, 4)]} />
        <ListItem
          colors={
            isLastAssistant
              ? { containerColor: colors.sheetBg }
              : {
                  containerColor: colors.sheetBg,
                  contentColor: colors.error,
                  leadingContentColor: colors.error,
                }
          }
          modifiers={
            isLastAssistant
              ? []
              : [
                  clickable(() => {
                    onClose();
                    onDelete(assistant);
                  }),
                ]
          }
        >
          <ListItem.LeadingContent>
            <Icon source={COMPOSE_ICONS.delete} size={22} />
          </ListItem.LeadingContent>
          <ListItem.HeadlineContent>
            <ComposeText>{t.hub.deleteAssistant}</ComposeText>
          </ListItem.HeadlineContent>
          {isLastAssistant ? (
            <ListItem.SupportingContent>
              <ComposeText>{t.hub.deleteAssistantLastHint}</ComposeText>
            </ListItem.SupportingContent>
          ) : null}
        </ListItem>
      </Column>
    </BottomSheet>
  );
}

export function AccountSheet({
  open,
  user,
  roleLabel,
  server,
  onClose,
  onSwitchServer,
  onSignOut,
}: {
  open: boolean;
  user: SessionUser;
  roleLabel: string;
  server: ServerEntry;
  onClose: () => void;
  onSwitchServer: () => void;
  onSignOut: () => void;
}) {
  const { colors } = usePikaTheme();
  const t = useMessages();
  if (!open) return null;

  return (
    <BottomSheet onDismiss={onClose}>
      <Column modifiers={[verticalScroll(), padding(0, 0, 0, 24)]}>
        <ComposeText
          modifiers={[padding(20, 4, 20, 2)]}
          style={{ typography: "titleMedium" }}
        >
          {user.name}
        </ComposeText>
        <ComposeText
          modifiers={[padding(20, 0, 20, 12)]}
          style={{ typography: "bodyMedium" }}
          color={colors.onSurfaceVariant}
        >
          {`${roleLabel} · ${server.name} (${server.url})`}
        </ComposeText>
        <HorizontalDivider modifiers={[padding(16, 4, 16, 4)]} />
        <ListItem
          colors={{ containerColor: colors.sheetBg }}
          modifiers={[
            clickable(() => {
              onClose();
              onSwitchServer();
            }),
          ]}
        >
          <ListItem.LeadingContent>
            <Icon source={COMPOSE_ICONS.dns} size={22} />
          </ListItem.LeadingContent>
          <ListItem.HeadlineContent>
            <ComposeText>{t.servers.switchServer}</ComposeText>
          </ListItem.HeadlineContent>
        </ListItem>
        <ListItem
          colors={{
            containerColor: colors.sheetBg,
            contentColor: colors.error,
            leadingContentColor: colors.error,
          }}
          modifiers={[
            clickable(() => {
              onClose();
              onSignOut();
            }),
          ]}
        >
          <ListItem.LeadingContent>
            <Icon source={COMPOSE_ICONS.logout} size={22} />
          </ListItem.LeadingContent>
          <ListItem.HeadlineContent>
            <ComposeText>{t.hub.signOut}</ComposeText>
          </ListItem.HeadlineContent>
        </ListItem>
      </Column>
    </BottomSheet>
  );
}
