import {
  Column,
  HorizontalDivider,
  Icon,
  ListItem,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import {
  clickable,
  padding,
  verticalScroll,
} from "@expo/ui/jetpack-compose/modifiers";
import Constants from "expo-constants";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  ArrowBackIcon,
  COMPOSE_ICONS,
  DeleteIcon,
  EditIcon,
  PikaLogoMark,
  PlusIcon,
  RefreshIcon,
  WarningIcon,
} from "../../components/Icons";
import { useMessages } from "../../i18n";
import {
  checkServerHealth,
  CONNECT_TIMEOUT_MS,
  isServerCompatible,
} from "../../lib/api";
import { ensureLanPermission } from "../../lib/lan-permission";
import { normalizeOrigin, type ServerEntry } from "../../lib/storage";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import { ConfirmDialog } from "../hub/HubSheets";
import { BottomSheet } from "../sheets/sheet-layout";

const APP_VERSION = Constants.expoConfig?.version ?? "1.3.0";

function TopBar({ title, onBack }: { title: string; onBack?: () => void }) {
  const { colors } = usePikaTheme();
  const insets = useSafeAreaInsets();
  const t = useMessages();
  return (
    <View
      style={[
        styles.topBar,
        {
          paddingTop: insets.top,
          paddingLeft: 8 + insets.left,
          paddingRight: 8 + insets.right,
          height: 60 + insets.top,
          backgroundColor: colors.surface,
        },
      ]}
    >
      {onBack ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.common.back}
          onPress={onBack}
          style={styles.iconHit}
        >
          <ArrowBackIcon size={22} color={colors.onSurface} />
        </Pressable>
      ) : (
        <View style={styles.topBarSpacer} />
      )}
      <Text
        numberOfLines={1}
        style={[styles.topBarTitle, { color: colors.onSurface }]}
      >
        {title}
      </Text>
    </View>
  );
}

export function WelcomeScreen({ onAddServer }: { onAddServer: () => void }) {
  const { colors } = usePikaTheme();
  const insets = useSafeAreaInsets();
  const t = useMessages();

  return (
    <View
      style={[
        styles.flex1,
        {
          backgroundColor: colors.surface,
          paddingTop: insets.top + 24,
          paddingBottom: insets.bottom + 24,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}
    >
      <View style={styles.centerBlock}>
        <PikaLogoMark size={72} />
        <Text style={[styles.welcomeTitle, { color: colors.onSurface }]}>
          {t.servers.welcomeTitle}
        </Text>
        <Text
          style={[styles.welcomeSubtitle, { color: colors.onSurfaceVariant }]}
        >
          {t.servers.welcomeSubtitle}
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={onAddServer}
          style={({ pressed }) => [
            styles.primaryButton,
            {
              backgroundColor: colors.primary,
              opacity: pressed ? 0.88 : 1,
            },
          ]}
        >
          <PlusIcon size={20} color={colors.onPrimary} />
          <Text style={[styles.primaryButtonText, { color: colors.onPrimary }]}>
            {t.servers.addServer}
          </Text>
        </Pressable>
      </View>
      <Text style={[styles.footerVersion, { color: colors.onSurfaceVariant }]}>
        {t.common.version(APP_VERSION)}
      </Text>
    </View>
  );
}

export function ServerListScreen({
  servers,
  activeServerId,
  onBack,
  onSelect,
  onAdd,
  onEdit,
  onDelete,
}: {
  servers: ServerEntry[];
  activeServerId: string | null;
  onBack?: () => void;
  onSelect: (server: ServerEntry) => void;
  onAdd: () => void;
  onEdit: (server: ServerEntry) => void;
  onDelete: (server: ServerEntry) => void;
}) {
  const { colors } = usePikaTheme();
  const insets = useSafeAreaInsets();
  const t = useMessages();
  const [confirmDelete, setConfirmDelete] = useState<ServerEntry | null>(null);

  return (
    <View
      style={[
        styles.flex1,
        {
          backgroundColor: colors.surface,
          paddingBottom: insets.bottom,
        },
      ]}
    >
      <TopBar title={t.servers.manageServers} onBack={onBack} />

      <ScrollView
        style={styles.flex1}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingLeft: 16 + insets.left,
            paddingRight: 16 + insets.right,
          },
        ]}
      >
        {servers.length === 0 ? (
          <View style={styles.emptyBox}>
            <Text style={[styles.bodyText, { color: colors.onSurfaceVariant }]}>
              {t.servers.emptyList}
            </Text>
          </View>
        ) : (
          <View
            style={[
              styles.cardGroup,
              { backgroundColor: colors.surfaceContainerLow },
            ]}
          >
            {servers.map((server, idx) => {
              const isCurrent = server.id === activeServerId;
              return (
                <View key={server.id}>
                  {idx > 0 ? (
                    <View
                      style={[
                        styles.rowDivider,
                        { backgroundColor: colors.outlineVariant },
                      ]}
                    />
                  ) : null}
                  <Pressable
                    onPress={() => onSelect(server)}
                    style={({ pressed }) => [
                      styles.serverRow,
                      isCurrent && {
                        backgroundColor: colors.primaryContainer,
                      },
                      pressed && { opacity: 0.85 },
                    ]}
                  >
                    <View style={styles.serverInfo}>
                      <View style={styles.serverNameRow}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.serverName,
                            {
                              color: isCurrent
                                ? colors.onPrimaryContainer
                                : colors.onSurface,
                            },
                          ]}
                        >
                          {server.name}
                        </Text>
                        {isCurrent ? (
                          <View
                            style={[
                              styles.badge,
                              { backgroundColor: colors.primary },
                            ]}
                          >
                            <Text
                              style={[
                                styles.badgeText,
                                { color: colors.onPrimary },
                              ]}
                            >
                              {t.servers.currentBadge}
                            </Text>
                          </View>
                        ) : null}
                      </View>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.serverUrl,
                          {
                            color: isCurrent
                              ? colors.onPrimaryContainer
                              : colors.onSurfaceVariant,
                          },
                        ]}
                      >
                        {server.url}
                      </Text>
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t.common.edit}
                      onPress={() => onEdit(server)}
                      style={styles.iconHit}
                    >
                      <EditIcon
                        size={19}
                        color={
                          isCurrent
                            ? colors.onPrimaryContainer
                            : colors.onSurfaceVariant
                        }
                      />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={t.common.delete}
                      onPress={() => setConfirmDelete(server)}
                      style={styles.iconHit}
                    >
                      <DeleteIcon size={19} color={colors.error} />
                    </Pressable>
                  </Pressable>
                </View>
              );
            })}
          </View>
        )}

        <Pressable
          accessibilityRole="button"
          onPress={onAdd}
          style={({ pressed }) => [
            styles.primaryButton,
            styles.addServerBtn,
            {
              backgroundColor: colors.primary,
              opacity: pressed ? 0.88 : 1,
            },
          ]}
        >
          <PlusIcon size={20} color={colors.onPrimary} />
          <Text style={[styles.primaryButtonText, { color: colors.onPrimary }]}>
            {t.servers.addServer}
          </Text>
        </Pressable>

        <Text style={[styles.footerVersion, { color: colors.onSurfaceVariant }]}>
          {t.common.version(APP_VERSION)}
        </Text>
      </ScrollView>

      {confirmDelete ? (
        <ConfirmDialog
          title={t.servers.deleteTitle}
          message={t.servers.deleteMessage(confirmDelete.name)}
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => {
            const target = confirmDelete;
            setConfirmDelete(null);
            onDelete(target);
          }}
        />
      ) : null}
    </View>
  );
}

export type IncompatibleReason = "demo" | "outdated";

type FormCheckState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "lan-denied" }
  | { kind: "incompatible"; reason: IncompatibleReason; version?: string }
  | { kind: "unreachable"; message: string };

export function ServerFormScreen({
  initial,
  onBack,
  onSaveAndConnect,
  onSaveOnly,
}: {
  initial?: ServerEntry;
  onBack: () => void;
  onSaveAndConnect: (input: {
    id?: string;
    name: string;
    url: string;
  }) => Promise<void> | void;
  onSaveOnly: (input: {
    id?: string;
    name: string;
    url: string;
  }) => Promise<void> | void;
}) {
  const { colors } = usePikaTheme();
  const insets = useSafeAreaInsets();
  const t = useMessages();
  const [name, setName] = useState(initial?.name ?? "");
  const [urlInput, setUrlInput] = useState(initial?.url ?? "");
  const [checkState, setCheckState] = useState<FormCheckState>({
    kind: "idle",
  });

  // A check that the user has left, or changed the URL of, must not save anything.
  const submitSeqRef = useRef(0);
  useEffect(
    () => () => {
      submitSeqRef.current++;
    },
    [],
  );

  const normalized = normalizeOrigin(urlInput);
  const urlInvalid = urlInput.trim().length > 0 && normalized === null;
  const canSubmit = normalized !== null && checkState.kind !== "checking";

  async function handleSubmit() {
    if (!normalized) return;
    const seq = ++submitSeqRef.current;
    setCheckState({ kind: "checking" });
    const canReachLan = await ensureLanPermission(normalized);
    if (seq !== submitSeqRef.current) return;
    if (!canReachLan) {
      setCheckState({ kind: "lan-denied" });
      return;
    }
    try {
      const health = await checkServerHealth(normalized, {
        timeoutMs: CONNECT_TIMEOUT_MS,
      });
      if (seq !== submitSeqRef.current) return;
      if (!health.ok) {
        setCheckState({
          kind: "unreachable",
          message: t.servers.notPikaError,
        });
        return;
      }
      if (health.demo) {
        setCheckState({ kind: "incompatible", reason: "demo" });
        return;
      }
      if (!isServerCompatible(health)) {
        setCheckState({
          kind: "incompatible",
          reason: "outdated",
          version: health.version,
        });
        return;
      }
      await onSaveAndConnect({
        id: initial?.id,
        name: name.trim() || new URL(normalized).host,
        url: normalized,
      });
    } catch (err) {
      if (seq !== submitSeqRef.current) return;
      setCheckState({
        kind: "unreachable",
        message:
          err instanceof Error && err.name === "AbortError"
            ? t.servers.connectFailedHint
            : t.servers.connectFailedTitle,
      });
    }
  }

  async function handleSaveAnyway() {
    if (!normalized) return;
    await onSaveOnly({
      id: initial?.id,
      name: name.trim() || new URL(normalized).host,
      url: normalized,
    });
  }

  const alert =
    checkState.kind === "incompatible"
      ? checkState.reason === "demo"
        ? {
            title: t.servers.demoUnsupportedTitle,
            body: t.servers.demoUnsupportedBody,
          }
        : {
            title: t.servers.incompatibleTitle,
            body: t.servers.incompatibleBody(checkState.version),
          }
      : checkState.kind === "unreachable"
        ? {
            title: checkState.message,
            body: t.servers.connectFailedHint,
          }
        : checkState.kind === "lan-denied"
          ? { title: t.servers.lanDeniedTitle, body: t.servers.lanDeniedBody }
          : null;

  return (
    <View
      style={[
        styles.flex1,
        {
          backgroundColor: colors.surface,
          paddingBottom: insets.bottom,
        },
      ]}
    >
      <TopBar
        title={initial ? t.servers.editServer : t.servers.addServer}
        onBack={onBack}
      />

      <ScrollView
        style={styles.flex1}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingLeft: 16 + insets.left,
            paddingRight: 16 + insets.right,
          },
        ]}
      >
        <View
          style={[
            styles.formCard,
            { backgroundColor: colors.surfaceContainerLow },
          ]}
        >
          <Text style={[styles.fieldLabel, { color: colors.onSurfaceVariant }]}>
            {t.servers.nameLabel}
          </Text>
          <TextInput
            value={name}
            onChangeText={setName}
            placeholder={t.servers.namePlaceholder}
            placeholderTextColor={colors.onSurfaceVariant}
            style={[
              styles.textInput,
              {
                color: colors.onSurface,
                backgroundColor: colors.surface,
                borderColor: colors.outline,
              },
            ]}
          />

          <Text
            style={[
              styles.fieldLabel,
              styles.fieldGap,
              { color: colors.onSurfaceVariant },
            ]}
          >
            {t.servers.urlLabel}
          </Text>
          <TextInput
            value={urlInput}
            onChangeText={(next) => {
              setUrlInput(next);
              submitSeqRef.current++;
              if (checkState.kind !== "idle") {
                setCheckState({ kind: "idle" });
              }
            }}
            placeholder={t.servers.urlPlaceholder}
            placeholderTextColor={colors.onSurfaceVariant}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            returnKeyType="go"
            onSubmitEditing={() => {
              void handleSubmit();
            }}
            style={[
              styles.textInput,
              {
                color: colors.onSurface,
                backgroundColor: colors.surface,
                borderColor: urlInvalid ? colors.error : colors.outline,
              },
            ]}
          />
          {urlInvalid ? (
            <Text style={[styles.errorHint, { color: colors.error }]}>
              {t.servers.invalidUrl}
            </Text>
          ) : null}
        </View>

        {alert ? (
          <View
            style={[
              styles.alertCard,
              {
                backgroundColor: colors.surfaceContainerHigh,
                borderColor: colors.error,
              },
            ]}
          >
            <WarningIcon size={22} color={colors.error} />
            <View style={styles.flex1}>
              <Text style={[styles.alertTitle, { color: colors.error }]}>
                {alert.title}
              </Text>
              <Text
                style={[styles.alertBody, { color: colors.onSurfaceVariant }]}
              >
                {alert.body}
              </Text>
            </View>
          </View>
        ) : null}

        <Pressable
          accessibilityRole="button"
          disabled={!canSubmit}
          onPress={() => {
            void handleSubmit();
          }}
          style={({ pressed }) => [
            styles.primaryButton,
            {
              backgroundColor: colors.primary,
              opacity: !canSubmit ? 0.45 : pressed ? 0.88 : 1,
            },
          ]}
        >
          {checkState.kind === "checking" ? (
            <ActivityIndicator size="small" color={colors.onPrimary} />
          ) : null}
          <Text style={[styles.primaryButtonText, { color: colors.onPrimary }]}>
            {checkState.kind === "checking"
              ? t.servers.checking
              : checkState.kind === "unreachable" ||
                  checkState.kind === "lan-denied"
                ? t.common.retry
                : t.servers.connectAndSave}
          </Text>
        </Pressable>

        {checkState.kind === "unreachable" ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void handleSaveAnyway();
            }}
            style={({ pressed }) => [
              styles.secondaryButton,
              {
                borderColor: colors.outline,
                opacity: pressed ? 0.75 : 1,
              },
            ]}
          >
            <Text
              style={[styles.secondaryButtonText, { color: colors.onSurface }]}
            >
              {t.servers.saveAnyway}
            </Text>
          </Pressable>
        ) : null}

        {checkState.kind === "lan-denied" ? <AppSettingsButton /> : null}
      </ScrollView>
    </View>
  );
}

function AppSettingsButton() {
  const { colors } = usePikaTheme();
  const t = useMessages();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => {
        void Linking.openSettings();
      }}
      style={({ pressed }) => [
        styles.secondaryButton,
        { borderColor: colors.outline, opacity: pressed ? 0.75 : 1 },
      ]}
    >
      <Text style={[styles.secondaryButtonText, { color: colors.onSurface }]}>
        {t.servers.openAppSettings}
      </Text>
    </Pressable>
  );
}

export function ConnectingScreen({
  mode,
  server,
  incompatibleReason,
  version,
  errorDetail,
  onRetry,
  onManageServers,
}: {
  mode: "connecting" | "incompatible" | "lan-denied" | "failed";
  server: ServerEntry;
  incompatibleReason?: IncompatibleReason;
  version?: string;
  errorDetail?: string;
  onRetry: () => void;
  onManageServers: () => void;
}) {
  const { colors } = usePikaTheme();
  const insets = useSafeAreaInsets();
  const t = useMessages();

  const title =
    mode === "connecting"
      ? t.servers.connectingTo(server.name)
      : mode === "incompatible"
        ? incompatibleReason === "demo"
          ? t.servers.demoUnsupportedTitle
          : t.servers.incompatibleTitle
        : mode === "lan-denied"
          ? t.servers.lanDeniedTitle
          : t.servers.connectFailedTitle;
  const subtitle =
    mode === "connecting"
      ? server.url
      : mode === "incompatible"
        ? incompatibleReason === "demo"
          ? t.servers.demoUnsupportedBody
          : t.servers.incompatibleBody(version)
        : mode === "lan-denied"
          ? t.servers.lanDeniedBody
          : (errorDetail ?? t.servers.connectFailedHint);

  return (
    <View
      style={[
        styles.flex1,
        {
          backgroundColor: colors.surface,
          paddingTop: insets.top + 24,
          paddingBottom: insets.bottom + 24,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}
    >
      <View style={styles.centerBlock}>
        {mode === "connecting" ? (
          <ActivityIndicator size="large" color={colors.primary} />
        ) : (
          <WarningIcon size={40} color={colors.error} />
        )}
        <Text style={[styles.welcomeTitle, { color: colors.onSurface }]}>
          {title}
        </Text>
        <Text
          style={[styles.welcomeSubtitle, { color: colors.onSurfaceVariant }]}
        >
          {subtitle}
        </Text>
        {mode !== "connecting" ? (
          <Text style={[styles.serverUrl, { color: colors.onSurfaceVariant }]}>
            {server.name} · {server.url}
          </Text>
        ) : null}

        {mode === "connecting" ? (
          <Pressable
            accessibilityRole="button"
            onPress={onManageServers}
            style={({ pressed }) => [
              styles.secondaryButton,
              { borderColor: colors.outline, opacity: pressed ? 0.75 : 1 },
            ]}
          >
            <Text
              style={[styles.secondaryButtonText, { color: colors.onSurface }]}
            >
              {t.servers.switchServer}
            </Text>
          </Pressable>
        ) : mode === "incompatible" ? (
          <Pressable
            accessibilityRole="button"
            onPress={onManageServers}
            style={({ pressed }) => [
              styles.primaryButton,
              { backgroundColor: colors.primary, opacity: pressed ? 0.88 : 1 },
            ]}
          >
            <Text
              style={[styles.primaryButtonText, { color: colors.onPrimary }]}
            >
              {t.servers.manageServers}
            </Text>
          </Pressable>
        ) : (
          <View style={styles.actionRow}>
            <Pressable
              accessibilityRole="button"
              onPress={onRetry}
              style={({ pressed }) => [
                styles.primaryButton,
                {
                  backgroundColor: colors.primary,
                  opacity: pressed ? 0.88 : 1,
                },
              ]}
            >
              <RefreshIcon size={18} color={colors.onPrimary} />
              <Text
                style={[styles.primaryButtonText, { color: colors.onPrimary }]}
              >
                {t.common.retry}
              </Text>
            </Pressable>
            {mode === "lan-denied" ? <AppSettingsButton /> : null}
            <Pressable
              accessibilityRole="button"
              onPress={onManageServers}
              style={({ pressed }) => [
                styles.secondaryButton,
                { borderColor: colors.outline, opacity: pressed ? 0.75 : 1 },
              ]}
            >
              <Text
                style={[
                  styles.secondaryButtonText,
                  { color: colors.onSurface },
                ]}
              >
                {t.servers.manageServers}
              </Text>
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );
}

export function ServerSwitcherSheet({
  open,
  servers,
  activeServerId,
  onClose,
  onSelect,
  onAddServer,
  onManageServers,
}: {
  open: boolean;
  servers: ServerEntry[];
  activeServerId: string | null;
  onClose: () => void;
  onSelect: (server: ServerEntry) => void;
  onAddServer: () => void;
  onManageServers: () => void;
}) {
  const { colors } = usePikaTheme();
  const t = useMessages();

  if (!open) return null;

  return (
    <BottomSheet onDismiss={onClose}>
      <Column modifiers={[verticalScroll(), padding(0, 0, 0, 24)]}>
        <ComposeText
          modifiers={[padding(20, 4, 20, 8)]}
          style={{ typography: "titleMedium" }}
        >
          {t.servers.switchServer}
        </ComposeText>
        {servers.map((server) => {
          const active = server.id === activeServerId;
          return (
            <ListItem
              key={server.id}
              colors={
                active
                  ? {
                      containerColor: colors.primaryContainer,
                      contentColor: colors.onPrimaryContainer,
                      supportingContentColor: colors.onPrimaryContainer,
                      trailingContentColor: colors.onPrimaryContainer,
                    }
                  : undefined
              }
              modifiers={[
                clickable(() => {
                  onClose();
                  onSelect(server);
                }),
              ]}
            >
              <ListItem.HeadlineContent>
                <ComposeText maxLines={1}>{server.name}</ComposeText>
              </ListItem.HeadlineContent>
              <ListItem.SupportingContent>
                <ComposeText maxLines={1}>{server.url}</ComposeText>
              </ListItem.SupportingContent>
              {active ? (
                <ListItem.TrailingContent>
                  <Icon source={COMPOSE_ICONS.check} size={20} />
                </ListItem.TrailingContent>
              ) : null}
            </ListItem>
          );
        })}
        <HorizontalDivider modifiers={[padding(16, 4, 16, 4)]} />
        <ListItem
          modifiers={[
            clickable(() => {
              onClose();
              onAddServer();
            }),
          ]}
        >
          <ListItem.LeadingContent>
            <Icon source={COMPOSE_ICONS.add} size={22} />
          </ListItem.LeadingContent>
          <ListItem.HeadlineContent>
            <ComposeText>{t.servers.addServer}</ComposeText>
          </ListItem.HeadlineContent>
        </ListItem>
        <ListItem
          modifiers={[
            clickable(() => {
              onClose();
              onManageServers();
            }),
          ]}
        >
          <ListItem.LeadingContent>
            <Icon source={COMPOSE_ICONS.dns} size={22} />
          </ListItem.LeadingContent>
          <ListItem.HeadlineContent>
            <ComposeText>{t.servers.manageServers}</ComposeText>
          </ListItem.HeadlineContent>
        </ListItem>
      </Column>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  flex1: {
    flex: 1,
  },
  centerBlock: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    gap: 14,
  },
  welcomeTitle: {
    fontSize: 22,
    fontWeight: "600",
    textAlign: "center",
    marginTop: 8,
  },
  welcomeSubtitle: {
    fontSize: 15,
    lineHeight: 22,
    textAlign: "center",
    maxWidth: 320,
  },
  footerVersion: {
    textAlign: "center",
    fontSize: 12,
    marginTop: 16,
    marginBottom: 8,
    fontVariant: ["tabular-nums"],
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  topBarSpacer: {
    width: 12,
  },
  topBarTitle: {
    flex: 1,
    fontSize: 18,
    fontWeight: "600",
  },
  iconHit: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 24,
  },
  scrollContent: {
    padding: 16,
    gap: 16,
  },
  emptyBox: {
    paddingVertical: 40,
    alignItems: "center",
  },
  bodyText: {
    fontSize: 15,
  },
  cardGroup: {
    borderRadius: 20,
    overflow: "hidden",
  },
  rowDivider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 16,
    opacity: 0.5,
  },
  serverRow: {
    minHeight: 68,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 16,
    paddingRight: 4,
    paddingVertical: 10,
  },
  serverInfo: {
    flex: 1,
    gap: 2,
  },
  serverNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  serverName: {
    fontSize: 16,
    fontWeight: "600",
    flexShrink: 1,
  },
  serverUrl: {
    fontSize: 13,
  },
  badge: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: "600",
  },
  formCard: {
    borderRadius: 20,
    padding: 16,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: "600",
    marginBottom: 6,
  },
  fieldGap: {
    marginTop: 14,
  },
  textInput: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 16,
  },
  errorHint: {
    fontSize: 13,
    marginTop: 6,
  },
  alertCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    borderRadius: 16,
    borderWidth: 1,
    padding: 14,
  },
  alertTitle: {
    fontSize: 15,
    fontWeight: "600",
    marginBottom: 2,
  },
  alertBody: {
    fontSize: 13,
    lineHeight: 19,
  },
  primaryButton: {
    minHeight: 48,
    borderRadius: 999,
    paddingHorizontal: 22,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  primaryButtonText: {
    fontSize: 15,
    fontWeight: "600",
  },
  addServerBtn: {
    alignSelf: "stretch",
  },
  secondaryButton: {
    minHeight: 48,
    borderRadius: 999,
    paddingHorizontal: 22,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryButtonText: {
    fontSize: 15,
    fontWeight: "600",
  },
  actionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 12,
    marginTop: 8,
  },
});
