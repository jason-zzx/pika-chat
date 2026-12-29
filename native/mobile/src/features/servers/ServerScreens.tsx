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
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EmptyStateView } from "../../components/EmptyStateView";
import { FormField } from "../../components/FormField";
import {
  COMPOSE_ICONS,
  MoreVertIcon,
  PikaLogoMark,
  PlusIcon,
  RefreshIcon,
  ServerIcon,
  WarningIcon,
} from "../../components/Icons";
import { PillButton } from "../../components/PillButton";
import { PressableRipple } from "../../components/PressableRipple";
import { ScreenTopBar } from "../../components/ScreenTopBar";
import { useMessages } from "../../i18n";
import {
  checkServerHealth,
  CONNECT_TIMEOUT_MS,
  isServerCompatible,
} from "../../lib/api";
import { ensureLanPermission } from "../../lib/lan-permission";
import { normalizeOrigin, type ServerEntry } from "../../lib/storage";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import { cardSurface, centeredColumnStyle, RADIUS } from "../../theme/tokens";
import { ConfirmDialog } from "../hub/HubSheets";
import { BottomSheet } from "../sheets/sheet-layout";

const APP_VERSION = Constants.expoConfig?.version ?? "1.3.0";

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
        <PillButton
          label={t.servers.addServer}
          icon={PlusIcon}
          onPress={onAddServer}
        />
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
  const [menuTarget, setMenuTarget] = useState<ServerEntry | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ServerEntry | null>(null);
  const cardStyle = cardSurface(colors);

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
      <ScreenTopBar title={t.servers.manageServers} onBack={onBack} />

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
        <View style={[styles.inner, centeredColumnStyle]}>
          {servers.length === 0 ? (
            <EmptyStateView
              icon={<ServerIcon size={26} color={colors.onSurfaceVariant} />}
              title={t.servers.emptyList}
            />
          ) : (
            <View style={[styles.cardGroup, cardStyle]}>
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
                    <PressableRipple
                      onPress={() => onSelect(server)}
                      style={[
                        styles.serverRow,
                        isCurrent && { backgroundColor: colors.activeWash },
                      ]}
                    >
                      <View style={styles.serverInfo}>
                        <View style={styles.serverNameRow}>
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.serverName,
                              { color: colors.onSurface },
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
                                ? colors.onSurface
                                : colors.onSurfaceVariant,
                            },
                          ]}
                        >
                          {server.url}
                        </Text>
                      </View>
                      <PressableRipple
                        borderless
                        accessibilityRole="button"
                        accessibilityLabel={t.servers.moreActions}
                        onPress={() => setMenuTarget(server)}
                        style={styles.iconHit}
                      >
                        <MoreVertIcon
                          size={20}
                          color={
                            isCurrent
                              ? colors.onSurface
                              : colors.onSurfaceVariant
                          }
                        />
                      </PressableRipple>
                    </PressableRipple>
                  </View>
                );
              })}
            </View>
          )}

          <PillButton
            label={t.servers.addServer}
            icon={PlusIcon}
            onPress={onAdd}
          />

          <Text
            style={[styles.footerVersion, { color: colors.onSurfaceVariant }]}
          >
            {t.common.version(APP_VERSION)}
          </Text>
        </View>
      </ScrollView>

      {menuTarget ? (
        <BottomSheet onDismiss={() => setMenuTarget(null)}>
          <Column modifiers={[verticalScroll(), padding(0, 0, 0, 24)]}>
            <ComposeText
              modifiers={[padding(20, 4, 20, 8)]}
              style={{ typography: "titleMedium" }}
              maxLines={1}
            >
              {menuTarget.name}
            </ComposeText>
            <ListItem
              colors={{ containerColor: colors.sheetBg }}
              modifiers={[
                clickable(() => {
                  const target = menuTarget;
                  setMenuTarget(null);
                  onEdit(target);
                }),
              ]}
            >
              <ListItem.LeadingContent>
                <Icon source={COMPOSE_ICONS.edit} size={22} />
              </ListItem.LeadingContent>
              <ListItem.HeadlineContent>
                <ComposeText>{t.common.edit}</ComposeText>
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
                  const target = menuTarget;
                  setMenuTarget(null);
                  setConfirmDelete(target);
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
      ) : null}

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

  const cardStyle = cardSurface(colors);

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
      <ScreenTopBar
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
        <View style={[styles.inner, centeredColumnStyle]}>
          <View style={[styles.formCard, cardStyle]}>
            <FormField
              label={t.servers.nameLabel}
              value={name}
              onChangeText={setName}
              placeholder={t.servers.namePlaceholder}
            />

            <FormField
              label={t.servers.urlLabel}
              value={urlInput}
              onChangeText={(next) => {
                setUrlInput(next);
                submitSeqRef.current++;
                if (checkState.kind !== "idle") {
                  setCheckState({ kind: "idle" });
                }
              }}
              placeholder={t.servers.urlPlaceholder}
              errorText={urlInvalid ? t.servers.invalidUrl : null}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="go"
              onSubmitEditing={() => {
                void handleSubmit();
              }}
            />
          </View>

          {alert ? (
            <View
              style={[
                styles.alertCard,
                { backgroundColor: colors.errorContainer },
              ]}
            >
              <WarningIcon size={22} color={colors.onErrorContainer} />
              <View style={styles.flex1}>
                <Text
                  style={[styles.alertTitle, { color: colors.onErrorContainer }]}
                >
                  {alert.title}
                </Text>
                <Text
                  style={[styles.alertBody, { color: colors.onErrorContainer }]}
                >
                  {alert.body}
                </Text>
              </View>
            </View>
          ) : null}

          <PillButton
            label={
              checkState.kind === "checking"
                ? t.servers.checking
                : checkState.kind === "unreachable" ||
                    checkState.kind === "lan-denied"
                  ? t.common.retry
                  : t.servers.connectAndSave
            }
            pending={checkState.kind === "checking"}
            disabled={!canSubmit}
            onPress={() => {
              void handleSubmit();
            }}
          />

          {checkState.kind === "unreachable" ? (
            <PillButton
              label={t.servers.saveAnyway}
              variant="outlined"
              onPress={() => {
                void handleSaveAnyway();
              }}
            />
          ) : null}

          {checkState.kind === "lan-denied" ? <AppSettingsButton /> : null}
        </View>
      </ScrollView>
    </View>
  );
}

function AppSettingsButton() {
  const t = useMessages();
  return (
    <PillButton
      label={t.servers.openAppSettings}
      variant="outlined"
      onPress={() => {
        void Linking.openSettings();
      }}
    />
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
          <View
            style={[
              styles.errorBadge,
              { backgroundColor: colors.errorContainer },
            ]}
          >
            <WarningIcon size={32} color={colors.onErrorContainer} />
          </View>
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
          <PillButton
            label={t.servers.switchServer}
            variant="outlined"
            onPress={onManageServers}
          />
        ) : mode === "incompatible" ? (
          <PillButton
            label={t.servers.manageServers}
            onPress={onManageServers}
          />
        ) : (
          <View style={styles.actionRow}>
            <PillButton
              label={t.common.retry}
              icon={RefreshIcon}
              onPress={onRetry}
            />
            {mode === "lan-denied" ? <AppSettingsButton /> : null}
            <PillButton
              label={t.servers.manageServers}
              variant="outlined"
              onPress={onManageServers}
            />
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
                      containerColor: colors.activeWashOpaque,
                      contentColor: colors.onSurface,
                      supportingContentColor: colors.onSurface,
                      trailingContentColor: colors.primary,
                    }
                  : { containerColor: colors.sheetBg }
              }
              modifiers={[
                clickable(() => {
                  onClose();
                  onSelect(server);
                }),
              ]}
            >
              <ListItem.HeadlineContent>
                <ComposeText
                  maxLines={1}
                  style={{ fontWeight: active ? "600" : "400" }}
                >
                  {server.name}
                </ComposeText>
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
          colors={{ containerColor: colors.sheetBg }}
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
          colors={{ containerColor: colors.sheetBg }}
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
  errorBadge: {
    width: 64,
    height: 64,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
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
  iconHit: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 24,
  },
  scrollContent: {
    paddingVertical: 16,
  },
  inner: {
    gap: 16,
  },
  cardGroup: {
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
    borderRadius: RADIUS.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: "600",
  },
  formCard: {
    padding: 16,
    gap: 14,
  },
  alertCard: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    borderRadius: 16,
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
  actionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 12,
    marginTop: 8,
  },
});
