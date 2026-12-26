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
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { COMPOSE_ICONS } from "../../components/Icons";
import { getMessages, resolveEmbedTitle } from "../../i18n";
import type {
  AssistantSummary,
  SessionUser,
  TopicSummary,
} from "../../lib/api";
import type { ServerEntry, ThemeMode } from "../../lib/storage";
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
  const t = getMessages();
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
  const { colors } = usePikaTheme();
  const t = getMessages();
  const [title, setTitle] = useState(topic?.title ?? "");

  useEffect(() => {
    if (topic) setTitle(topic.title);
  }, [topic]);

  if (!topic) return null;
  const trimmed = title.trim();

  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.dialogBackdrop} onPress={onClose}>
        <Pressable
          style={[
            styles.dialogCard,
            { backgroundColor: colors.surfaceContainerHigh },
          ]}
          onPress={(e) => e.stopPropagation()}
        >
          <Text style={[styles.dialogTitle, { color: colors.onSurface }]}>
            {t.hub.renameTitle}
          </Text>
          <TextInput
            autoFocus
            value={title}
            onChangeText={setTitle}
            placeholder={t.hub.renamePlaceholder}
            placeholderTextColor={colors.onSurfaceVariant}
            returnKeyType="done"
            onSubmitEditing={() => {
              if (trimmed) {
                onSubmit(topic, trimmed);
                onClose();
              }
            }}
            style={[
              styles.dialogInput,
              {
                color: colors.onSurface,
                backgroundColor: colors.surface,
                borderColor: colors.outline,
              },
            ]}
          />
          <View style={styles.dialogActions}>
            <Pressable onPress={onClose} style={styles.dialogBtn}>
              <Text style={[styles.dialogBtnText, { color: colors.primary }]}>
                {t.common.cancel}
              </Text>
            </Pressable>
            <Pressable
              disabled={!trimmed}
              onPress={() => {
                if (!trimmed) return;
                onSubmit(topic, trimmed);
                onClose();
              }}
              style={[styles.dialogBtn, !trimmed && { opacity: 0.45 }]}
            >
              <Text style={[styles.dialogBtnText, { color: colors.primary }]}>
                {t.common.save}
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export function ConfirmDeleteDialog({
  title,
  message,
  onCancel,
  onConfirm,
}: {
  title: string;
  message: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const theme = usePikaTheme();
  const t = getMessages();
  return (
    <Host
      matchContents
      colorScheme={theme.resolvedScheme}
      colorOverrides={theme.colorOverrides}
    >
      <AlertDialog onDismissRequest={onCancel}>
        <AlertDialog.Title>
          <ComposeText>{title}</ComposeText>
        </AlertDialog.Title>
        <AlertDialog.Text>
          <ComposeText>{message}</ComposeText>
        </AlertDialog.Text>
        <AlertDialog.DismissButton>
          <TextButton onClick={onCancel}>
            <ComposeText>{t.common.cancel}</ComposeText>
          </TextButton>
        </AlertDialog.DismissButton>
        <AlertDialog.ConfirmButton>
          <TextButton onClick={onConfirm}>
            <ComposeText>{t.common.delete}</ComposeText>
          </TextButton>
        </AlertDialog.ConfirmButton>
      </AlertDialog>
    </Host>
  );
}

export function AssistantActionSheet({
  assistant,
  isLastAssistant,
  onClose,
  onDelete,
}: {
  assistant: AssistantSummary | null;
  isLastAssistant: boolean;
  onClose: () => void;
  onDelete: (assistant: AssistantSummary) => void;
}) {
  const { colors } = usePikaTheme();
  const t = getMessages();
  if (!assistant) return null;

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
        <ListItem
          colors={
            isLastAssistant
              ? undefined
              : {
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
  const t = getMessages();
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
        {!user.isGuest ? (
          <ListItem
            colors={{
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
        ) : null}
      </Column>
    </BottomSheet>
  );
}

export function QuickThemeSheet({
  open,
  currentMode,
  onClose,
  onSelectMode,
}: {
  open: boolean;
  currentMode: ThemeMode;
  onClose: () => void;
  onSelectMode: (mode: ThemeMode) => void;
}) {
  const { colors } = usePikaTheme();
  const t = getMessages();
  if (!open) return null;

  const options = [
    {
      mode: "light" as const,
      label: t.hub.themeLight,
      icon: COMPOSE_ICONS.lightMode,
    },
    {
      mode: "dark" as const,
      label: t.hub.themeDark,
      icon: COMPOSE_ICONS.darkMode,
    },
    {
      mode: "system" as const,
      label: t.hub.themeSystem,
      icon: COMPOSE_ICONS.contrast,
    },
  ];

  return (
    <BottomSheet onDismiss={onClose}>
      <Column modifiers={[verticalScroll(), padding(0, 0, 0, 24)]}>
        <ComposeText
          modifiers={[padding(20, 4, 20, 8)]}
          style={{ typography: "titleMedium" }}
        >
          {t.hub.themeTitle}
        </ComposeText>
        {options.map((opt) => {
          const active = currentMode === opt.mode;
          return (
            <ListItem
              key={opt.mode}
              colors={
                active
                  ? {
                      containerColor: colors.primaryContainer,
                      contentColor: colors.onPrimaryContainer,
                      leadingContentColor: colors.onPrimaryContainer,
                      trailingContentColor: colors.onPrimaryContainer,
                    }
                  : undefined
              }
              modifiers={[
                clickable(() => {
                  onClose();
                  onSelectMode(opt.mode);
                }),
              ]}
            >
              <ListItem.LeadingContent>
                <Icon source={opt.icon} size={22} />
              </ListItem.LeadingContent>
              <ListItem.HeadlineContent>
                <ComposeText>{opt.label}</ComposeText>
              </ListItem.HeadlineContent>
              {active ? (
                <ListItem.TrailingContent>
                  <Icon source={COMPOSE_ICONS.check} size={20} />
                </ListItem.TrailingContent>
              ) : null}
            </ListItem>
          );
        })}
      </Column>
    </BottomSheet>
  );
}

/**
 * Lightweight P2 settings menu routing directly into the basic `embed`
 * container (replaced by the full native Settings Center in P4).
 */
export function TempSettingsMenuSheet({
  open,
  user,
  onClose,
  onOpenEmbed,
}: {
  open: boolean;
  user: SessionUser;
  onClose: () => void;
  onOpenEmbed: (href: string) => void;
}) {
  const t = getMessages();
  if (!open) return null;

  const isAdmin = user.role === "admin" || user.role === "super_admin";
  const entries = [
    { href: "/settings/general", icon: COMPOSE_ICONS.tune },
    { href: "/settings/providers", icon: COMPOSE_ICONS.sparkles },
    { href: "/settings/search", icon: COMPOSE_ICONS.globe },
    ...(!user.isGuest
      ? [{ href: "/settings/extensions", icon: COMPOSE_ICONS.extension }]
      : []),
    { href: "/settings/files", icon: COMPOSE_ICONS.folder },
    ...(isAdmin ? [{ href: "/settings/users", icon: COMPOSE_ICONS.group }] : []),
  ];

  return (
    <BottomSheet onDismiss={onClose}>
      <Column modifiers={[verticalScroll(), padding(0, 0, 0, 24)]}>
        <ComposeText
          modifiers={[padding(20, 4, 20, 8)]}
          style={{ typography: "titleMedium" }}
        >
          {t.hub.settingsTitle}
        </ComposeText>
        {entries.map((entry) => (
          <ListItem
            key={entry.href}
            modifiers={[
              clickable(() => {
                onClose();
                onOpenEmbed(entry.href);
              }),
            ]}
          >
            <ListItem.LeadingContent>
              <Icon source={entry.icon} size={22} />
            </ListItem.LeadingContent>
            <ListItem.HeadlineContent>
              <ComposeText>{resolveEmbedTitle(entry.href)}</ComposeText>
            </ListItem.HeadlineContent>
            <ListItem.TrailingContent>
              <Icon source={COMPOSE_ICONS.chevronRight} size={20} />
            </ListItem.TrailingContent>
          </ListItem>
        ))}
      </Column>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  dialogBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  dialogCard: {
    borderRadius: 24,
    padding: 20,
    gap: 16,
  },
  dialogTitle: {
    fontSize: 18,
    fontWeight: "600",
  },
  dialogInput: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 16,
  },
  dialogActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
  },
  dialogBtn: {
    minHeight: 48,
    paddingHorizontal: 14,
    justifyContent: "center",
  },
  dialogBtnText: {
    fontSize: 15,
    fontWeight: "600",
  },
});
