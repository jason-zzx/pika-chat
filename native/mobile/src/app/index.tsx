import { useQueryClient } from "@tanstack/react-query";
import Constants from "expo-constants";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Appearance,
  AppState,
  BackHandler,
  StyleSheet,
  Text,
  ToastAndroid,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import PikaWebViewModule, {
  PikaSwipeDeck,
  PikaWebView,
  type AttachmentMode,
  type FileChooserRequestEvent,
  type NotificationTap,
  type PikaWebViewRef,
} from "../../modules/pika-webview";
import { AttachmentMenuSheet } from "../components/AttachmentMenuSheet";
import { EmptyStateView } from "../components/EmptyStateView";
import {
  RefreshIcon,
  ServerIcon,
  WarningIcon,
} from "../components/Icons";
import { OverlayStackHost } from "../components/OverlayStackHost";
import { PillButton } from "../components/PillButton";
import { PressableRipple } from "../components/PressableRipple";
import { AllAssistantsScreen } from "../features/assistants/AllAssistantsScreen";
import { AssistantEditorScreen } from "../features/assistants/AssistantEditorScreen";
import { AssistantKnowledgeScreen } from "../features/assistants/AssistantKnowledgeScreen";
import { AssistantMemoryScreen } from "../features/assistants/AssistantMemoryScreen";
import { useAssistantActions } from "../features/assistants/useAssistantActions";
import { EmbedSettingsOverlay } from "../features/embed/EmbedSettingsOverlay";
import { hubKeys } from "../features/hub/useHubData";
import { WorkspaceHub } from "../features/hub/WorkspaceHub";
import { GlobalSearchScreen } from "../features/search/GlobalSearchScreen";
import {
  ConnectingScreen,
  ServerFormScreen,
  ServerListScreen,
  ServerSwitcherSheet,
  WelcomeScreen,
  type IncompatibleReason,
} from "../features/servers/ServerScreens";
import { SettingsAboutScreen } from "../features/settings/SettingsAboutScreen";
import { SettingsAccountScreen } from "../features/settings/SettingsAccountScreen";
import { SettingsGeneralScreen } from "../features/settings/SettingsGeneralScreen";
import { SettingsModelsScreen } from "../features/settings/SettingsModelsScreen";
import { SettingsRootScreen } from "../features/settings/SettingsRootScreen";
import { SettingsSharesScreen } from "../features/settings/SettingsSharesScreen";
import { ImageParamsSheet } from "../features/sheets/ImageParamsSheet";
import { ImagePreviewOverlay } from "../features/sheets/ImagePreviewOverlay";
import { ListSheet } from "../features/sheets/ListSheet";
import { ToolsSheet } from "../features/sheets/ToolsSheet";
import {
  getMessages,
  getStoredLocale,
  useLocale,
  useMessages,
} from "../i18n";
import {
  checkServerHealth,
  CONNECT_TIMEOUT_MS,
  getAccountPreferences,
  getSession,
  isServerCompatible,
  MOBILE_EMBED_COOKIE,
  setUnauthorizedHandler,
  signOutServer,
  updateAccountPreferences,
  type SessionUser,
} from "../lib/api";
import {
  buildBridgeScript,
  type NativeToWebMessage,
  type WebToNativeMessage,
} from "../lib/bridge-script";
import {
  assistantIdOfPath,
  isAuthPath,
  resolveColdStartPath,
} from "../lib/cold-start";
import {
  getEmbedInvalidation,
  resolveWorkspaceOverlayForHref,
  type WorkspaceOverlay,
} from "../lib/embed-invalidation";
import { ensureLanPermission } from "../lib/lan-permission";
import {
  buildLocaleCookie,
  buildThemeCookie,
  parseAppLocale,
  parseCookieValue,
  readAppearance,
  readConnectedSince,
  readLastAssistant,
  readResumeTopic,
  readServerState,
  writeConnectedSince,
  writeLastAssistant,
  writeResumeTopic,
  writeServerState,
  type ServerEntry,
  type StoredServerState,
  type ThemeMode,
} from "../lib/storage";
import { usePikaTheme } from "../theme/PikaThemeProvider";
import { RADIUS } from "../theme/tokens";

const APP_VERSION = Constants.expoConfig?.version ?? "1.3.0";

type AppPhase =
  | { kind: "booting" }
  | { kind: "welcome" }
  | { kind: "servers" }
  | { kind: "connecting"; server: ServerEntry }
  | {
      kind: "incompatible";
      server: ServerEntry;
      reason: IncompatibleReason;
      version?: string;
    }
  | { kind: "lan-denied"; server: ServerEntry }
  | { kind: "failed"; server: ServerEntry; detail?: string }
  | { kind: "auth"; server: ServerEntry; connectedSince: number }
  | {
      kind: "workspace";
      server: ServerEntry;
      user: SessionUser;
      connectedSince: number;
      initialPath: string;
    };

type ServerOverlayItem =
  | { kind: "list" }
  | { kind: "form"; editing?: ServerEntry };

type ServerOverlayEntry = {
  id: number;
  overlay: ServerOverlayItem;
};

type WorkspaceOverlayEntry = {
  id: number;
  overlay: WorkspaceOverlay;
  backGuardRef: React.MutableRefObject<(() => boolean) | null>;
  embedBackRef: React.MutableRefObject<(() => boolean) | null>;
};

function createServerId(): string {
  return `srv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function getPhaseServer(phase: AppPhase): ServerEntry | null {
  switch (phase.kind) {
    case "connecting":
    case "incompatible":
    case "lan-denied":
    case "failed":
    case "auth":
    case "workspace":
      return phase.server;
    default:
      return null;
  }
}

function WebViewFailOverlay({
  reason,
  hint,
  onRetry,
  secondaryAction,
}: {
  reason: string;
  hint?: string;
  onRetry: () => void;
  secondaryAction?: { label: string; onPress: () => void };
}) {
  const { colors } = usePikaTheme();
  const insets = useSafeAreaInsets();
  const t = useMessages();
  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        styles.failOverlay,
        {
          backgroundColor: colors.surface,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}
    >
      <EmptyStateView
        tone="error"
        icon={<WarningIcon size={28} color={colors.onErrorContainer} />}
        title={
          reason === "renderer"
            ? t.chat.rendererCrashedTitle
            : t.chat.loadFailedTitle
        }
        description={hint}
        action={
          <View style={styles.failActions}>
            <PillButton
              label={t.common.retry}
              icon={RefreshIcon}
              onPress={onRetry}
            />
            {secondaryAction ? (
              <PillButton
                label={secondaryAction.label}
                variant="outlined"
                onPress={secondaryAction.onPress}
              />
            ) : null}
          </View>
        }
      />
    </View>
  );
}

export default function AppShell() {
  const theme = usePikaTheme();
  const { colors } = theme;
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { setAppLocale } = useLocale();
  const t = useMessages();

  const [serverState, setServerState] = useState<StoredServerState>({
    servers: [],
    lastServerId: null,
  });
  const serverStateRef = useRef(serverState);
  serverStateRef.current = serverState;

  const [phase, setPhase] = useState<AppPhase>({ kind: "booting" });
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  const [serverOverlayStack, setServerOverlayStack] = useState<
    ServerOverlayEntry[]
  >([]);
  const serverOverlayStackRef = useRef(serverOverlayStack);
  serverOverlayStackRef.current = serverOverlayStack;
  const [serverClearToken, setServerClearToken] = useState(0);
  const [serverSwitcherOpen, setServerSwitcherOpen] = useState(false);

  // Workspace state
  const [hubOpen, setHubOpen] = useState(false);
  const hubOpenRef = useRef(hubOpen);
  hubOpenRef.current = hubOpen;
  const [selectedAssistantId, setSelectedAssistantId] = useState<string | null>(
    null,
  );
  const [chatState, setChatState] = useState<MobileChatState>({
    assistantId: null,
    topicId: null,
    topicTitle: null,
    isTemporary: false,
  });
  const chatStateRef = useRef(chatState);
  chatStateRef.current = chatState;
  const [draftKeys, setDraftKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [chatReady, setChatReady] = useState(false);
  const [chatFailed, setChatFailed] = useState<string | null>(null);
  const [chatCanGoBack, setChatCanGoBack] = useState(false);
  const [authCanGoBack, setAuthCanGoBack] = useState(false);
  const [authFailed, setAuthFailed] = useState<string | null>(null);

  // Unified workspace overlay stack & Plan C native sheets
  const nextOverlayIdRef = useRef(1);
  const [overlayStack, setOverlayStack] = useState<WorkspaceOverlayEntry[]>([]);
  const overlayStackRef = useRef(overlayStack);
  overlayStackRef.current = overlayStack;
  const [overlayClearToken, setOverlayClearToken] = useState(0);
  const [fileChooser, setFileChooser] =
    useState<FileChooserRequestEvent | null>(null);
  const fileChooserSourceRef = useRef<"chat" | "embed" | "auth" | null>(null);

  const [listSheet, setListSheet] = useState<{
    reqId: number;
    payload: MobileListSheetRequest;
  } | null>(null);
  const [toolsSession, setToolsSession] = useState<{
    sessionId: number;
    snapshot: MobileToolsSnapshot;
  } | null>(null);
  const [imageParamsSheet, setImageParamsSheet] = useState<{
    reqId: number;
    payload: MobileImageParamsRequest;
  } | null>(null);
  const [imagePreview, setImagePreview] = useState<{
    reqId: number;
    payload: MobileImagePreviewRequest;
  } | null>(null);

  const chatRef = useRef<PikaWebViewRef>(null);
  const authRef = useRef<PikaWebViewRef>(null);
  const connectSeqRef = useRef(0);
  const chatBootedOnceRef = useRef(false);
  const authCompletingRef = useRef(false);
  const pendingNotificationRef = useRef<NotificationTap | null>(null);
  // The bridge has one modal request open at a time.
  const openSheets = {
    modalReqId: (listSheet ?? imageParamsSheet ?? imagePreview)?.reqId,
    toolsSessionId: toolsSession?.sessionId,
  };
  const openSheetsRef = useRef(openSheets);
  openSheetsRef.current = openSheets;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const appearanceQueueRef = useRef<{
    target: { mode: ThemeMode; preset: string } | null;
    confirmed: { mode: ThemeMode; preset: string };
    writing: boolean;
  }>({
    target: null,
    confirmed: { mode: theme.mode, preset: theme.preset },
    writing: false,
  });

  const sendToChat = useCallback((msg: NativeToWebMessage) => {
    void chatRef.current?.postMessage(JSON.stringify(msg));
  }, []);

  const pushServerOverlay = useCallback((overlay: ServerOverlayItem) => {
    const id = nextOverlayIdRef.current++;
    setServerOverlayStack((prev) => [...prev, { id, overlay }]);
  }, []);

  // Overlays close by id: a screen on its way out still calls back, and must not close the next one.
  const closeServerOverlay = useCallback((id: number) => {
    setServerOverlayStack((prev) => prev.filter((entry) => entry.id !== id));
  }, []);

  const clearServerOverlays = useCallback((immediate = false) => {
    if (immediate) {
      setServerClearToken((t) => t + 1);
    }
    setServerOverlayStack([]);
  }, []);

  const pushOverlay = useCallback((overlay: WorkspaceOverlay) => {
    const entry: WorkspaceOverlayEntry = {
      id: nextOverlayIdRef.current++,
      overlay,
      backGuardRef: { current: null },
      embedBackRef: { current: null },
    };
    setOverlayStack((prev) => [...prev, entry]);
  }, []);

  const closeOverlay = useCallback((id: number) => {
    setOverlayStack((prev) => prev.filter((entry) => entry.id !== id));
  }, []);

  const selectAssistant = useCallback((assistantId: string) => {
    const current = phaseRef.current;
    if (current.kind !== "workspace") return;
    setSelectedAssistantId(assistantId);
    void writeLastAssistant(current.server.id, assistantId);
  }, []);

  /** Back button and hardware back: the entry's own guard may keep it open. */
  const backFromOverlay = useCallback(
    (entry: WorkspaceOverlayEntry) => {
      if (!entry.backGuardRef.current?.()) closeOverlay(entry.id);
    },
    [closeOverlay],
  );

  const openSettingsHref = useCallback(
    (href: string) => {
      pushOverlay(resolveWorkspaceOverlayForHref(href));
    },
    [pushOverlay],
  );

  const dismissAssistantSheetsRef = useRef<() => void>(() => {});

  const dismissOverlays = useCallback((all = false) => {
    if (all) {
      setOverlayClearToken((t) => t + 1);
      setOverlayStack([]);
      setServerSwitcherOpen(false);
      dismissAssistantSheetsRef.current();
    }
    setListSheet(null);
    setToolsSession(null);
    setImageParamsSheet(null);
    setImagePreview(null);
    setFileChooser((prev) => {
      if (prev && (all || fileChooserSourceRef.current === "chat")) {
        fileChooserSourceRef.current = null;
        void PikaWebViewModule.cancelFileChooser(prev.requestId);
        return null;
      }
      return prev;
    });
  }, []);

  const resetChatRuntime = useCallback(() => {
    chatBootedOnceRef.current = false;
    setChatReady(false);
    setChatFailed(null);
    setChatCanGoBack(false);
    setHubOpen(false);
    setDraftKeys(new Set());
    setChatState({
      assistantId: null,
      topicId: null,
      topicTitle: null,
      isTemporary: false,
    });
    appearanceQueueRef.current = {
      target: null,
      confirmed: {
        mode: themeRef.current.mode,
        preset: themeRef.current.preset,
      },
      writing: false,
    };
  }, []);

  const syncAccountThemeInBackground = useCallback(
    (origin: string) => {
      const q = appearanceQueueRef.current;
      void getAccountPreferences(origin)
        .then(async (prefs) => {
          if (
            appearanceQueueRef.current !== q ||
            q.writing ||
            q.target !== null
          ) {
            return;
          }
          const currentTheme = themeRef.current;
          q.confirmed = { mode: prefs.themeMode, preset: prefs.themePreset };
          if (
            prefs.themeMode !== currentTheme.mode ||
            prefs.themePreset !== currentTheme.preset
          ) {
            await currentTheme.setPreference({
              mode: prefs.themeMode,
              preset: prefs.themePreset,
            });
            if (appearanceQueueRef.current === q) {
              sendToChat({ type: "hostEvent", event: { type: "refresh" } });
            }
          }
        })
        .catch(() => {
          // Background theme sync is best-effort.
        });
    },
    [sendToChat],
  );

  const enterWorkspace = useCallback(
    async (
      server: ServerEntry,
      user: SessionUser,
      connectedSince: number,
      explicitPath?: string,
    ) => {
      const [resumeTopic, lastAssistantId] = await Promise.all([
        readResumeTopic(),
        readLastAssistant(server.id),
      ]);
      const initialPath = resolveColdStartPath({
        serverId: server.id,
        notificationTarget: pendingNotificationRef.current,
        explicitPath,
        resumeTopic,
        lastAssistantId,
        now: Date.now(),
      });
      // Dropped even if it belongs to another server, so it cannot open much later when switching back.
      pendingNotificationRef.current = null;
      resetChatRuntime();
      setSelectedAssistantId(assistantIdOfPath(initialPath));
      setPhase({
        kind: "workspace",
        server,
        user,
        connectedSince,
        initialPath,
      });
      syncAccountThemeInBackground(server.url);
    },
    [resetChatRuntime, syncAccountThemeInBackground],
  );

  const connectToServer = useCallback(
    async (
      server: ServerEntry,
      options?: {
        closeExistingChat?: boolean;
      },
    ) => {
      const seq = ++connectSeqRef.current;
      dismissOverlays(true);
      clearServerOverlays(true);
      // Without profiles the first cookie write would fail and leave the app connecting forever.
      if (!PikaWebViewModule.isWebViewSupported()) {
        setPhase({
          kind: "failed",
          server,
          detail: getMessages().servers.webviewUnsupported,
        });
        return;
      }
      setPhase({ kind: "connecting", server });

      if (options?.closeExistingChat) {
        await PikaWebViewModule.closeChatPage();
        queryClient.clear();
        resetChatRuntime();
      }

      if (seq !== connectSeqRef.current) return;

      const canReachLan = await ensureLanPermission(server.url);
      if (seq !== connectSeqRef.current) return;
      if (!canReachLan) {
        setPhase({ kind: "lan-denied", server });
        return;
      }

      // Embed, locale and theme cookies must be in the profile before any WebView mounts.
      // The appearance comes from storage: on a cold start PikaThemeProvider may not have loaded it yet.
      const [cookie, appearance] = await Promise.all([
        PikaWebViewModule.getCookie(server.url),
        readAppearance(),
      ]);
      if (seq !== connectSeqRef.current) return;
      const storedLocale = getStoredLocale();
      await PikaWebViewModule.setCookies(server.url, [
        MOBILE_EMBED_COOKIE,
        ...(storedLocale ? [buildLocaleCookie(storedLocale)] : []),
        // Only for the first sign-in page; afterwards the account preference owns this cookie.
        ...(parseCookieValue(cookie, "pika_theme") === null
          ? [
              buildThemeCookie(
                appearance,
                Appearance.getColorScheme() === "dark",
              ),
            ]
          : []),
      ]);
      if (seq !== connectSeqRef.current) return;
      const cookieLocale = parseAppLocale(
        parseCookieValue(cookie, "NEXT_LOCALE"),
      );
      if (!storedLocale && cookieLocale) {
        await setAppLocale(cookieLocale);
        if (seq !== connectSeqRef.current) return;
      }

      const [healthRes, sessionRes] = await Promise.allSettled([
        checkServerHealth(server.url, { timeoutMs: CONNECT_TIMEOUT_MS }),
        getSession(server.url, { timeoutMs: CONNECT_TIMEOUT_MS }),
      ]);

      if (seq !== connectSeqRef.current) return;

      if (healthRes.status === "fulfilled") {
        if (!healthRes.value.ok) {
          setPhase({
            kind: "failed",
            server,
            detail: getMessages().servers.notPikaError,
          });
          return;
        }
        if (healthRes.value.demo) {
          setPhase({
            kind: "incompatible",
            server,
            reason: "demo",
          });
          return;
        }
        if (!isServerCompatible(healthRes.value)) {
          setPhase({
            kind: "incompatible",
            server,
            reason: "outdated",
            version: healthRes.value.version,
          });
          return;
        }
      }

      if (
        healthRes.status === "rejected" ||
        sessionRes.status === "rejected"
      ) {
        setPhase({ kind: "failed", server });
        return;
      }

      // Only update connected_since when switching to a different server or reconnecting after an origin change.
      const prevState = serverStateRef.current;
      const isServerSwitch = prevState.lastServerId !== server.id;
      if (isServerSwitch) {
        const nextState: StoredServerState = {
          servers: prevState.servers,
          lastServerId: server.id,
        };
        setServerState(nextState);
        await writeServerState(nextState);
      }

      const connectedSince = isServerSwitch
        ? Date.now()
        : await readConnectedSince();
      if (isServerSwitch) {
        await writeConnectedSince(connectedSince);
      }

      if (seq !== connectSeqRef.current) return;

      const user = sessionRes.value;
      if (!user) {
        authCompletingRef.current = false;
        setAuthCanGoBack(false);
        setAuthFailed(null);
        setPhase({ kind: "auth", server, connectedSince });
        return;
      }

      await enterWorkspace(server, user, connectedSince);
    },
    [
      clearServerOverlays,
      dismissOverlays,
      enterWorkspace,
      queryClient,
      resetChatRuntime,
      setAppLocale,
    ],
  );

  // Boot once from SharedPreferences("pika").
  useEffect(() => {
    let active = true;
    void readServerState().then((stored) => {
      if (!active) return;
      setServerState(stored);
      if (stored.servers.length === 0) {
        setPhase({ kind: "welcome" });
        return;
      }
      const target = stored.lastServerId
        ? stored.servers.find((s) => s.id === stored.lastServerId) ?? null
        : null;
      if (!target) {
        setPhase({ kind: "servers" });
        return;
      }
      void connectToServer(target);
    });
    return () => {
      active = false;
    };
  }, [connectToServer]);

  // Unified 3-way unauthorized handler (native 401, Chat WebView /sign-in, Embed WebView /sign-in).
  const handleUnauthorized = useCallback(
    async (origin: string) => {
      const current = phaseRef.current;
      if (current.kind !== "workspace" || current.server.url !== origin) {
        return;
      }
      const { server, connectedSince } = current;
      dismissOverlays(true);
      authCompletingRef.current = false;
      setAuthCanGoBack(false);
      setAuthFailed(null);
      setPhase({ kind: "auth", server, connectedSince });
      await PikaWebViewModule.closeChatPage();
      queryClient.clear();
      resetChatRuntime();
    },
    [dismissOverlays, queryClient, resetChatRuntime],
  );

  useEffect(() => {
    setUnauthorizedHandler((origin) => {
      void handleUnauthorized(origin);
    });
    return () => {
      setUnauthorizedHandler(null);
    };
  }, [handleUnauthorized]);

  // Persist resume_topic when app backgrounds during a non-temporary chat topic.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState !== "background") return;
      const current = phaseRef.current;
      if (current.kind !== "workspace") return;
      const cs = chatStateRef.current;
      if (!cs.isTemporary && cs.assistantId && cs.topicId) {
        void writeResumeTopic({
          serverId: current.server.id,
          assistantId: cs.assistantId,
          topicId: cs.topicId,
          backgroundedAt: Date.now(),
        });
      } else {
        void writeResumeTopic(null);
      }
    });
    return () => sub.remove();
  }, []);

  // Native sign-out: revoke session via API without clearing pika_embed cookie.
  const handleSignOut = useCallback(async () => {
    const current = phaseRef.current;
    if (current.kind !== "workspace") return;
    // The request needs the session that signing out ends.
    await PikaWebViewModule.flushTemporaryTopic();
    try {
      await signOutServer(current.server.url);
    } catch {
      ToastAndroid.show(getMessages().hub.signOutFailed, ToastAndroid.SHORT);
      return;
    }
    await writeResumeTopic(null);
    await handleUnauthorized(current.server.url);
  }, [handleUnauthorized]);

  const handleSelectServer = useCallback(
    (server: ServerEntry) => {
      const currentServer = getPhaseServer(phaseRef.current);
      if (
        phaseRef.current.kind === "workspace" &&
        currentServer?.id === server.id
      ) {
        clearServerOverlays();
        setServerSwitcherOpen(false);
        return;
      }
      void writeResumeTopic(null);
      void connectToServer(server, {
        closeExistingChat: phaseRef.current.kind === "workspace",
      });
    },
    [clearServerOverlays, connectToServer],
  );

  const handleSaveServer = useCallback(
    async (
      input: { id?: string; name: string; url: string },
      connectAfter: boolean,
    ) => {
      const prev = serverStateRef.current;
      const existing = input.id
        ? prev.servers.find((s) => s.id === input.id)
        : undefined;
      const entry: ServerEntry = existing
        ? { id: existing.id, name: input.name, url: input.url }
        : { id: createServerId(), name: input.name, url: input.url };

      const nextServers = existing
        ? prev.servers.map((s) => (s.id === entry.id ? entry : s))
        : [...prev.servers, entry];

      const activeServer = getPhaseServer(phaseRef.current);
      const isEditingActive = activeServer?.id === entry.id;
      const originChanged = existing ? existing.url !== entry.url : true;

      if (isEditingActive && originChanged) {
        // Unmount WorkspaceHub first to avoid refetches, then close chat page BEFORE clearing old profile.
        clearServerOverlays(true);
        setPhase(
          connectAfter
            ? { kind: "connecting", server: entry }
            : { kind: "servers" },
        );
        dismissOverlays(true);
        await PikaWebViewModule.closeChatPage();
        queryClient.clear();
        await writeResumeTopic(null);
        resetChatRuntime();
      }
      if (
        existing &&
        originChanged &&
        !nextServers.some((s) => s.url === existing.url)
      ) {
        await PikaWebViewModule.clearProfile(existing.url);
      }

      // Clear lastServerId only when the previously connected server's origin changed so retries still refresh connected_since.
      const nextLastServerId =
        prev.lastServerId === entry.id && originChanged
          ? null
          : prev.lastServerId;
      const nextState: StoredServerState = {
        servers: nextServers,
        lastServerId: nextLastServerId,
      };
      setServerState(nextState);
      await writeServerState(nextState);

      if (isEditingActive && !originChanged) {
        // Name-only edit on active server: keep WebView & session alive.
        setPhase((cur) =>
          getPhaseServer(cur)?.id === entry.id
            ? { ...cur, server: entry }
            : cur,
        );
        clearServerOverlays();
        return;
      }

      if (connectAfter) {
        await connectToServer(entry, {
          closeExistingChat:
            phaseRef.current.kind === "workspace" && !isEditingActive,
        });
        return;
      }

      // Saved offline without connecting.
      clearServerOverlays();
      if (phaseRef.current.kind === "welcome") {
        setPhase({ kind: "servers" });
      }
    },
    [
      clearServerOverlays,
      connectToServer,
      dismissOverlays,
      queryClient,
      resetChatRuntime,
    ],
  );

  const handleDeleteServer = useCallback(
    async (target: ServerEntry) => {
      const prev = serverStateRef.current;
      const nextServers = prev.servers.filter((s) => s.id !== target.id);
      const activeServer = getPhaseServer(phaseRef.current);
      const isDeletingActive = activeServer?.id === target.id;

      if (isDeletingActive) {
        // Cancel in-flight connects and unmount Hub first so clearing cache/profile triggers zero 401 refetches.
        connectSeqRef.current++;
        clearServerOverlays(true);
        setPhase(
          nextServers.length === 0 ? { kind: "welcome" } : { kind: "servers" },
        );
        dismissOverlays(true);
        await PikaWebViewModule.closeChatPage();
        queryClient.clear();
        await writeResumeTopic(null);
        resetChatRuntime();
      } else if (
        nextServers.length === 0 &&
        phaseRef.current.kind === "servers"
      ) {
        setPhase({ kind: "welcome" });
      }

      if (!nextServers.some((s) => s.url === target.url)) {
        await PikaWebViewModule.clearProfile(target.url);
      }

      const nextLastId =
        prev.lastServerId === target.id ? null : prev.lastServerId;
      const nextState: StoredServerState = {
        servers: nextServers,
        lastServerId: nextLastId,
      };
      setServerState(nextState);
      await writeServerState(nextState);
    },
    [clearServerOverlays, dismissOverlays, queryClient, resetChatRuntime],
  );

  // Navigate ChatPage imperatively (handles closed, loading, and booted states).
  const navigateChat = useCallback(
    (
      path: string,
      searchHitQueue?: MobileSearchHitQueue,
      options?: { closeHub?: boolean },
    ) => {
      setChatFailed(null);
      if (options?.closeHub !== false) {
        setHubOpen(false);
      }
      void chatRef.current?.navigate(
        path,
        searchHitQueue ? JSON.stringify(searchHitQueue) : null,
      );
    },
    [],
  );

  const handleNotificationTap = useCallback(async () => {
    const tap = await PikaWebViewModule.takePendingNotification();
    if (!tap) return;
    const current = phaseRef.current;
    if (current.kind !== "workspace") {
      pendingNotificationRef.current = tap;
      return;
    }
    if (tap.serverId !== current.server.id) return;
    // The page lives on, so it must hear that its sheets are closed; it opens no other one before that.
    const { modalReqId, toolsSessionId } = openSheetsRef.current;
    if (modalReqId !== undefined) {
      sendToChat({ type: "rpcResult", reqId: modalReqId, result: null });
    }
    if (toolsSessionId !== undefined) {
      sendToChat({ type: "toolsSheetClosed", sessionId: toolsSessionId });
    }
    dismissOverlays(true);
    clearServerOverlays(true);
    const assistantId = assistantIdOfPath(tap.path);
    if (assistantId) {
      selectAssistant(assistantId);
    }
    navigateChat(tap.path);
  }, [clearServerOverlays, dismissOverlays, navigateChat, selectAssistant, sendToChat]);

  // Subscribe first, then pull: a tap that started the app came before any listener.
  useEffect(() => {
    const sub = PikaWebViewModule.addListener("onNotificationTap", () => {
      void handleNotificationTap();
    });
    void handleNotificationTap();
    return () => sub.remove();
  }, [handleNotificationTap]);

  // Chat WebView message dispatcher.
  const handleChatMessage = useCallback(
    (raw: string) => {
      const msg = JSON.parse(raw) as WebToNativeMessage;
      switch (msg.type) {
        case "ready": {
          setChatReady(true);
          setChatFailed(null);
          if (chatBootedOnceRef.current) {
            dismissOverlays();
          }
          chatBootedOnceRef.current = true;
          break;
        }
        case "canGoBack":
          setChatCanGoBack(msg.value);
          break;
        case "openHub":
          setHubOpen(true);
          break;
        case "openNativeRoute":
          if (msg.href) {
            openSettingsHref(msg.href);
          }
          break;
        case "openServers":
          pushServerOverlay(
            msg.screen === "add" ? { kind: "form" } : { kind: "list" },
          );
          break;
        case "showServerMenu":
          setServerSwitcherOpen(true);
          break;
        case "chatState": {
          const prev = chatStateRef.current;
          const next = msg.state;
          setChatState(next);
          const currentPhase = phaseRef.current;
          if (currentPhase.kind === "workspace") {
            const { server, user } = currentPhase;
            if (next.assistantId && next.assistantId !== prev.assistantId) {
              selectAssistant(next.assistantId);
            }
            const topicCreatedOrRenamed =
              !next.isTemporary &&
              next.topicId !== null &&
              (prev.topicId !== next.topicId ||
                prev.topicTitle !== next.topicTitle);
            if (topicCreatedOrRenamed && next.assistantId) {
              void queryClient.invalidateQueries({
                queryKey: hubKeys.topics(server.url, user.id, next.assistantId),
              });
              void queryClient.invalidateQueries({
                queryKey: hubKeys.favorites(
                  server.url,
                  user.id,
                  next.assistantId,
                ),
              });
              if (prev.topicId !== next.topicId) {
                void queryClient.invalidateQueries({
                  queryKey: hubKeys.assistants(server.url, user.id),
                });
              }
            }
          }
          break;
        }
        case "draftKeys":
          setDraftKeys(new Set(msg.keys));
          break;
        case "listSheet":
          setListSheet({ reqId: msg.reqId, payload: msg.payload });
          break;
        case "toolsSheetOpen":
          setToolsSession({ sessionId: msg.sessionId, snapshot: msg.snapshot });
          break;
        case "toolsSheetUpdate":
          setToolsSession((prev) =>
            prev && prev.sessionId === msg.sessionId
              ? { sessionId: msg.sessionId, snapshot: msg.snapshot }
              : prev,
          );
          break;
        case "toolsSheetClose":
          setToolsSession((prev) =>
            prev && prev.sessionId === msg.sessionId ? null : prev,
          );
          break;
        case "imageParamsSheet":
          setImageParamsSheet({ reqId: msg.reqId, payload: msg.payload });
          break;
        case "previewImage":
          setImagePreview({ reqId: msg.reqId, payload: msg.payload });
          break;
      }
    },
    [dismissOverlays, openSettingsHref, pushServerOverlay, queryClient, selectAssistant],
  );

  const handleInvalidateChat = useCallback(
    (domains: MobileInvalidateDomain[]) => {
      sendToChat({
        type: "hostEvent",
        event: { type: "invalidate", domains },
      });
    },
    [sendToChat],
  );

  const handleEmbedUnmount = useCallback(
    (href: string) => {
      const current = phaseRef.current;
      const invalidation = getEmbedInvalidation(href);
      if (current.kind !== "workspace" || !invalidation) return;
      handleInvalidateChat(invalidation.chatDomains);
      for (const name of invalidation.nativeQueries) {
        void queryClient.invalidateQueries({
          queryKey: [name, current.server.url, current.user.id],
        });
      }
    },
    [handleInvalidateChat, queryClient],
  );

  // Single layered hardware BackHandler for RN layers.
  // (Compose ModalBottomSheets & AlertDialogs handle back via their own Dialog window.)
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (imagePreview) {
        const reqId = imagePreview.reqId;
        setImagePreview(null);
        sendToChat({ type: "rpcResult", reqId, result: null });
        return true;
      }
      const topServerOverlay = serverOverlayStackRef.current.at(-1);
      if (topServerOverlay) {
        closeServerOverlay(topServerOverlay.id);
        return true;
      }
      const topOverlay = overlayStackRef.current.at(-1);
      if (topOverlay) {
        if (topOverlay.overlay.kind === "embed") {
          return topOverlay.embedBackRef.current
            ? topOverlay.embedBackRef.current()
            : (closeOverlay(topOverlay.id), true);
        }
        backFromOverlay(topOverlay);
        return true;
      }
      if (phase.kind === "workspace" && hubOpen) {
        setHubOpen(false);
        return true;
      }
      if (phase.kind === "auth" && authCanGoBack) {
        void authRef.current?.postMessage(JSON.stringify({ type: "back" }));
        return true;
      }
      if (phase.kind === "workspace" && chatCanGoBack) {
        sendToChat({ type: "back" });
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [
    imagePreview,
    closeServerOverlay,
    backFromOverlay,
    closeOverlay,
    phase.kind,
    hubOpen,
    authCanGoBack,
    chatCanGoBack,
    sendToChat,
  ]);

  const drainAppearanceQueue = useCallback(
    async (origin: string) => {
      const q = appearanceQueueRef.current;
      q.writing = true;
      let wrote = false;
      for (;;) {
        if (appearanceQueueRef.current !== q) break;
        const target = q.target;
        const confirmed = q.confirmed;
        if (
          !target ||
          (target.mode === confirmed.mode && target.preset === confirmed.preset)
        ) {
          break;
        }
        try {
          await updateAccountPreferences(origin, target);
          if (appearanceQueueRef.current !== q) break;
          q.confirmed = target;
          wrote = true;
        } catch {
          if (appearanceQueueRef.current !== q) break;
          if (
            q.target &&
            (q.target.mode !== target.mode || q.target.preset !== target.preset)
          ) {
            continue;
          }
          q.target = confirmed;
          await themeRef.current.setPreference(confirmed);
          if (appearanceQueueRef.current !== q) break;
          ToastAndroid.show(
            getMessages().settings.generalScreen.themeUpdateFailed,
            ToastAndroid.SHORT,
          );
        }
      }
      if (appearanceQueueRef.current === q) {
        q.writing = false;
        q.target = null;
        if (wrote) {
          sendToChat({ type: "hostEvent", event: { type: "refresh" } });
        }
      }
    },
    [sendToChat],
  );

  const handleUpdateAppearance = useCallback(
    async (next: { mode?: ThemeMode; preset?: string }) => {
      const current = phaseRef.current;
      const q = appearanceQueueRef.current;
      const base = q.target ?? {
        mode: themeRef.current.mode,
        preset: themeRef.current.preset,
      };
      const target = {
        mode: next.mode ?? base.mode,
        preset: next.preset ?? base.preset,
      };
      if (target.mode === base.mode && target.preset === base.preset) return;
      if (current.kind === "workspace") {
        q.target = target;
      }
      await themeRef.current.setPreference(target);
      if (
        phaseRef.current.kind !== "workspace" ||
        appearanceQueueRef.current !== q
      ) {
        return;
      }
      if (!q.writing) {
        void drainAppearanceQueue(phaseRef.current.server.url);
      }
    },
    [drainAppearanceQueue],
  );

  const isSameWorkspaceServer = useCallback((targetServerId: string) => {
    const current = phaseRef.current;
    return current.kind === "workspace" && current.server.id === targetServerId;
  }, []);

  const canAutoNavigateImport = useCallback(() => {
    const stack = overlayStackRef.current;
    return (
      (hubOpenRef.current && stack.length === 0) ||
      (stack.length === 1 && stack[0]?.overlay.kind === "assistants-all")
    );
  }, []);

  const workspaceServer = phase.kind === "workspace" ? phase.server : null;
  const workspaceUserId = phase.kind === "workspace" ? phase.user.id : null;

  const assistantActions = useAssistantActions({
    server: workspaceServer,
    userId: workspaceUserId,
    effectiveAssistantId: selectedAssistantId,
    activeAssistantId: chatState.assistantId,
    isSameWorkspaceServer,
    canAutoNavigateImport,
    onOpenOverlay: pushOverlay,
    onSelectAssistant: selectAssistant,
    onCurrentAssistantDeleted: (fallbackAid) => {
      if (phaseRef.current.kind === "workspace") {
        void writeLastAssistant(phaseRef.current.server.id, fallbackAid);
      }
      navigateChat(
        fallbackAid ? `/assistant/${encodeURIComponent(fallbackAid)}` : "/",
        undefined,
        { closeHub: false },
      );
    },
    onNavigateImportedTopic: (aid, tid) => {
      dismissOverlays(true);
      selectAssistant(aid);
      navigateChat(
        `/assistant/${encodeURIComponent(aid)}/${encodeURIComponent(tid)}`,
      );
    },
    onInvalidateChat: handleInvalidateChat,
  });
  dismissAssistantSheetsRef.current = assistantActions.dismissAssistantSheets;

  const initialDynamicCssRef = useRef(theme.dynamicCss);
  initialDynamicCssRef.current = theme.dynamicCss;

  const activeServer = getPhaseServer(phase);

  const bridgeScript = useMemo(() => {
    if (phase.kind !== "workspace" && phase.kind !== "auth") return "";
    return buildBridgeScript({
      role: phase.kind === "workspace" ? "chat" : "auth",
      serverName: phase.server.name,
      appVersion: APP_VERSION,
      connectedSince: phase.connectedSince,
      initialDynamicCss: initialDynamicCssRef.current,
    });
  }, [
    phase.kind,
    phase.kind === "workspace" || phase.kind === "auth"
      ? phase.server.name
      : "",
    phase.kind === "workspace" || phase.kind === "auth"
      ? phase.connectedSince
      : 0,
  ]);

  const handleAttachmentSelect = useCallback(
    (requestId: number, mode: AttachmentMode) => {
      fileChooserSourceRef.current = null;
      setFileChooser(null);
      void PikaWebViewModule.resolveFileChooser(requestId, mode);
    },
    [],
  );

  const handleAttachmentCancel = useCallback((requestId: number) => {
    fileChooserSourceRef.current = null;
    setFileChooser(null);
    void PikaWebViewModule.cancelFileChooser(requestId);
  }, []);

  const swipeBlocked =
    overlayStack.length > 0 ||
    serverOverlayStack.length > 0 ||
    serverSwitcherOpen ||
    imagePreview !== null;

  const phaseScreen = (
    <>
      {phase.kind === "booting" ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      ) : null}

      {phase.kind === "welcome" ? (
        <WelcomeScreen
          onAddServer={() => pushServerOverlay({ kind: "form" })}
        />
      ) : null}

      {phase.kind === "servers" ? (
        <ServerListScreen
          servers={serverState.servers}
          activeServerId={null}
          onSelect={handleSelectServer}
          onAdd={() => pushServerOverlay({ kind: "form" })}
          onEdit={(srv) => pushServerOverlay({ kind: "form", editing: srv })}
          onDelete={(srv) => {
            void handleDeleteServer(srv);
          }}
        />
      ) : null}

      {phase.kind === "connecting" ||
      phase.kind === "incompatible" ||
      phase.kind === "lan-denied" ||
      phase.kind === "failed" ? (
        <ConnectingScreen
          mode={phase.kind}
          server={phase.server}
          incompatibleReason={
            phase.kind === "incompatible" ? phase.reason : undefined
          }
          version={phase.kind === "incompatible" ? phase.version : undefined}
          errorDetail={phase.kind === "failed" ? phase.detail : undefined}
          onRetry={() => {
            void connectToServer(phase.server);
          }}
          onManageServers={() => pushServerOverlay({ kind: "list" })}
        />
      ) : null}

      {phase.kind === "auth" ? (
        <View style={styles.root}>
          <PikaWebView
            ref={authRef}
            style={StyleSheet.absoluteFill}
            pageRole="auth"
            origin={phase.server.url}
            path="/sign-in"
            script={bridgeScript}
            topInsetColor={colors.surface}
            dynamicCss={theme.dynamicCss}
            onMessage={(e) => {
              const msg = JSON.parse(e.nativeEvent.data) as {
                type?: string;
                value?: boolean;
              };
              if (msg.type === "canGoBack") {
                setAuthCanGoBack(Boolean(msg.value));
              }
            }}
            onLocation={(e) => {
              const loc = e.nativeEvent.path;
              setAuthFailed(null);
              if (isAuthPath(loc) || authCompletingRef.current) return;
              authCompletingRef.current = true;
              const { server, connectedSince } = phase;
              void getSession(server.url, { timeoutMs: CONNECT_TIMEOUT_MS })
                .then(async (user) => {
                  const cur = phaseRef.current;
                  if (cur.kind !== "auth" || cur.server.id !== server.id) {
                    return;
                  }
                  if (!user) {
                    authCompletingRef.current = false;
                    return;
                  }
                  await enterWorkspace(server, user, connectedSince, loc);
                })
                .catch(() => {
                  authCompletingRef.current = false;
                });
            }}
            onFail={(e) => {
              setAuthCanGoBack(false);
              setAuthFailed(e.nativeEvent.reason);
            }}
            onFileChooserRequest={(e) => {
              fileChooserSourceRef.current = "auth";
              setFileChooser(e.nativeEvent);
            }}
          />

          <PressableRipple
            accessibilityRole="button"
            hitSlop={6}
            onPress={() => setServerSwitcherOpen(true)}
            style={[
              styles.authSwitchPill,
              {
                top: insets.top + 8,
                right: 12 + insets.right,
                backgroundColor: colors.surfaceContainerHigh,
                borderColor: colors.cardBorder,
              },
            ]}
          >
            <ServerIcon size={16} color={colors.onSurface} />
            <Text style={[styles.authSwitchText, { color: colors.onSurface }]}>
              {t.servers.switchServer}
            </Text>
          </PressableRipple>

          {authFailed ? (
            <WebViewFailOverlay
              reason={authFailed}
              onRetry={() => {
                setAuthFailed(null);
                void authRef.current?.reload();
              }}
              secondaryAction={{
                label: t.servers.manageServers,
                onPress: () => pushServerOverlay({ kind: "list" }),
              }}
            />
          ) : null}
        </View>
      ) : null}

      {phase.kind === "workspace" ? (
        <View style={styles.root}>
          <OverlayStackHost
            items={overlayStack}
            clearToken={overlayClearToken}
            renderItem={(entry) => {
              const { id, overlay, backGuardRef, embedBackRef } = entry;
              const onBack = () => backFromOverlay(entry);
              switch (overlay.kind) {
                case "search":
                  return (
                    <GlobalSearchScreen
                      origin={phase.server.url}
                      userId={phase.user.id}
                      onClose={onBack}
                      onSelectTopic={(aid, tid) => {
                        dismissOverlays(true);
                        selectAssistant(aid);
                        navigateChat(
                          `/assistant/${encodeURIComponent(aid)}/${encodeURIComponent(tid)}`,
                        );
                      }}
                      onSelectMessage={(aid, tid, groupId, hitQueue) => {
                        dismissOverlays(true);
                        selectAssistant(aid);
                        navigateChat(
                          `/assistant/${encodeURIComponent(aid)}/${encodeURIComponent(tid)}?m=${encodeURIComponent(groupId)}`,
                          hitQueue,
                        );
                      }}
                    />
                  );
                case "settings-root":
                  return (
                    <SettingsRootScreen
                      origin={phase.server.url}
                      user={phase.user}
                      appVersion={APP_VERSION}
                      onBack={onBack}
                      onOpenOverlay={pushOverlay}
                    />
                  );
                case "settings-general":
                  return (
                    <SettingsGeneralScreen
                      origin={phase.server.url}
                      onBack={onBack}
                      onUpdateAppearance={handleUpdateAppearance}
                      onRefreshChat={() =>
                        sendToChat({
                          type: "hostEvent",
                          event: { type: "refresh" },
                        })
                      }
                    />
                  );
                case "settings-models":
                  return (
                    <SettingsModelsScreen
                      origin={phase.server.url}
                      userId={phase.user.id}
                      onBack={onBack}
                      onInvalidateChat={handleInvalidateChat}
                    />
                  );
                case "settings-shares":
                  return (
                    <SettingsSharesScreen
                      origin={phase.server.url}
                      userId={phase.user.id}
                      onBack={onBack}
                      onInvalidateChat={handleInvalidateChat}
                    />
                  );
                case "settings-account":
                  return (
                    <SettingsAccountScreen
                      origin={phase.server.url}
                      onBack={onBack}
                      backGuardRef={backGuardRef}
                    />
                  );
                case "settings-about":
                  return (
                    <SettingsAboutScreen
                      origin={phase.server.url}
                      appVersion={APP_VERSION}
                      onBack={onBack}
                    />
                  );
                case "assistants-all":
                  return (
                    <AllAssistantsScreen
                      origin={phase.server.url}
                      userId={phase.user.id}
                      selectedAssistantId={selectedAssistantId}
                      importing={assistantActions.importing}
                      onBack={onBack}
                      onSelectAssistant={selectAssistant}
                      onCreateAssistant={() =>
                        pushOverlay({ kind: "assistant-editor" })
                      }
                      onOpenAssistantActions={
                        assistantActions.openAssistantActions
                      }
                    />
                  );
                case "assistant-editor":
                  return (
                    <AssistantEditorScreen
                      origin={phase.server.url}
                      userId={phase.user.id}
                      editing={overlay.editing}
                      onBack={onBack}
                      backGuardRef={backGuardRef}
                      onSaved={(saved, isCreate) => {
                        handleInvalidateChat(["assistants"]);
                        if (isCreate) {
                          selectAssistant(saved.id);
                        }
                        closeOverlay(id);
                      }}
                    />
                  );
                case "assistant-memory":
                  return (
                    <AssistantMemoryScreen
                      origin={phase.server.url}
                      userId={phase.user.id}
                      assistant={overlay.assistant}
                      onBack={onBack}
                      onInvalidateChat={handleInvalidateChat}
                      onJumpToSource={(aid, source) => {
                        dismissOverlays(true);
                        selectAssistant(aid);
                        navigateChat(
                          `/assistant/${encodeURIComponent(aid)}/${encodeURIComponent(source.topicId)}?m=${encodeURIComponent(source.groupId)}&v=${encodeURIComponent(source.messageId)}`,
                        );
                      }}
                    />
                  );
                case "assistant-knowledge":
                  return (
                    <AssistantKnowledgeScreen
                      origin={phase.server.url}
                      userId={phase.user.id}
                      assistant={overlay.assistant}
                      onBack={onBack}
                      onInvalidateChat={handleInvalidateChat}
                      backGuardRef={backGuardRef}
                    />
                  );
                case "embed":
                  return (
                    <EmbedSettingsOverlay
                      origin={phase.server.url}
                      serverName={phase.server.name}
                      appVersion={APP_VERSION}
                      connectedSince={phase.connectedSince}
                      href={overlay.href}
                      onClose={() => closeOverlay(id)}
                      onUnmount={handleEmbedUnmount}
                      onUnauthorized={() => {
                        void handleUnauthorized(phase.server.url);
                      }}
                      onFileChooserRequest={(ev) => {
                        fileChooserSourceRef.current = "embed";
                        setFileChooser(ev);
                      }}
                      backHandlerRef={embedBackRef}
                    />
                  );
              }
            }}
          >
            <PikaSwipeDeck
              style={StyleSheet.absoluteFill}
              open={hubOpen}
              swipeEnabled={!swipeBlocked}
              requireWebSwipeOptIn={chatReady && !chatFailed}
              onOpenChange={(e) => setHubOpen(e.nativeEvent.open)}
            >
              {/* Child 0: Fullscreen Native Workspace Hub */}
              <WorkspaceHub
                server={phase.server}
                user={phase.user}
                hubOpen={hubOpen}
                selectedAssistantId={selectedAssistantId}
                activeAssistantId={chatState.assistantId}
                activeTopicId={
                  chatState.isTemporary ? null : chatState.topicId
                }
                draftKeys={draftKeys}
                importing={assistantActions.importing}
                onSelectAssistant={selectAssistant}
                onOpenAssistantActions={assistantActions.openAssistantActions}
                onCreateAssistant={() =>
                  pushOverlay({ kind: "assistant-editor" })
                }
                onOpenAllAssistants={() =>
                  pushOverlay({ kind: "assistants-all" })
                }
                onOpenTopic={(aid, tid) => {
                  selectAssistant(aid);
                  navigateChat(
                    `/assistant/${encodeURIComponent(aid)}/${encodeURIComponent(tid)}`,
                  );
                }}
                onNewChat={(aid) => {
                  selectAssistant(aid);
                  navigateChat(`/assistant/${encodeURIComponent(aid)}`);
                }}
                onBackToChat={() => setHubOpen(false)}
                onOpenSearch={() => pushOverlay({ kind: "search" })}
                onOpenServerSwitcher={() => setServerSwitcherOpen(true)}
                onOpenSettings={() => pushOverlay({ kind: "settings-root" })}
                onSignOut={() => {
                  void handleSignOut();
                }}
                onCurrentTopicDeleted={(aid) => {
                  navigateChat(
                    aid ? `/assistant/${encodeURIComponent(aid)}` : "/",
                    undefined,
                    { closeHub: false },
                  );
                }}
                onInvalidateChat={handleInvalidateChat}
              />

              {/* Child 1: Persistent Chat WebView + In-place Failure Retry */}
              <View
                style={[
                  StyleSheet.absoluteFill,
                  { backgroundColor: colors.surface },
                ]}
              >
                <PikaWebView
                  ref={chatRef}
                  style={StyleSheet.absoluteFill}
                  pageRole="chat"
                  origin={phase.server.url}
                  serverId={phase.server.id}
                  path={phase.initialPath}
                  script={bridgeScript}
                  topInsetColor={colors.surface}
                  dynamicCss={theme.dynamicCss}
                  onMessage={(e) => handleChatMessage(e.nativeEvent.data)}
                  onLocation={(e) => {
                    const loc = e.nativeEvent.path;
                    if (isAuthPath(loc)) {
                      void handleUnauthorized(phase.server.url);
                    }
                  }}
                  onFail={(e) => {
                    chatBootedOnceRef.current = false;
                    setChatReady(false);
                    setChatCanGoBack(false);
                    setChatFailed(e.nativeEvent.reason);
                    dismissOverlays();
                  }}
                  onFileChooserRequest={(e) => {
                    fileChooserSourceRef.current = "chat";
                    setFileChooser(e.nativeEvent);
                  }}
                />

                {chatFailed ? (
                  <WebViewFailOverlay
                    reason={chatFailed}
                    hint={t.chat.loadFailedHint}
                    onRetry={() => {
                      setChatFailed(null);
                      void chatRef.current?.reload();
                    }}
                  />
                ) : null}
              </View>
            </PikaSwipeDeck>
          </OverlayStackHost>

          {assistantActions.sheets}

          {/* Plan C Native Sheets & Fullscreen Image Preview */}
          <ListSheet
            request={listSheet?.payload ?? null}
            onResolve={(result) => {
              if (!listSheet) return;
              const reqId = listSheet.reqId;
              setListSheet(null);
              sendToChat({ type: "rpcResult", reqId, result });
            }}
          />

          <ToolsSheet
            snapshot={toolsSession?.snapshot ?? null}
            onAction={(action) => {
              if (!toolsSession) return;
              sendToChat({
                type: "toolsSheetAction",
                sessionId: toolsSession.sessionId,
                action,
              });
            }}
            onOpenEmbed={openSettingsHref}
            onClose={() => {
              if (!toolsSession) return;
              const sid = toolsSession.sessionId;
              setToolsSession(null);
              sendToChat({ type: "toolsSheetClosed", sessionId: sid });
            }}
          />

          <ImageParamsSheet
            request={imageParamsSheet?.payload ?? null}
            onResolve={(result) => {
              if (!imageParamsSheet) return;
              const reqId = imageParamsSheet.reqId;
              setImageParamsSheet(null);
              sendToChat({ type: "rpcResult", reqId, result });
            }}
          />

          <ImagePreviewOverlay
            origin={phase.server.url}
            request={imagePreview?.payload ?? null}
            onResolve={(result) => {
              if (!imagePreview) return;
              const reqId = imagePreview.reqId;
              setImagePreview(null);
              sendToChat({ type: "rpcResult", reqId, result });
            }}
          />
        </View>
      ) : null}
    </>
  );

  return (
    <View style={[styles.root, { backgroundColor: colors.surface }]}>
      {/* Fullscreen Server Management Overlay Stack (accessible from any phase) */}
      <OverlayStackHost
        items={serverOverlayStack}
        clearToken={serverClearToken}
        renderItem={({ id, overlay }) =>
          overlay.kind === "list" ? (
            <ServerListScreen
              servers={serverState.servers}
              activeServerId={activeServer?.id ?? null}
              onBack={() => closeServerOverlay(id)}
              onSelect={handleSelectServer}
              onAdd={() => pushServerOverlay({ kind: "form" })}
              onEdit={(srv) =>
                pushServerOverlay({ kind: "form", editing: srv })
              }
              onDelete={(srv) => {
                void handleDeleteServer(srv);
              }}
            />
          ) : (
            <ServerFormScreen
              initial={overlay.editing}
              onBack={() => closeServerOverlay(id)}
              onSaveAndConnect={(input) => {
                // The check can still succeed while the form that was left slides out.
                if (serverOverlayStackRef.current.at(-1)?.id !== id) return;
                return handleSaveServer(input, true);
              }}
              onSaveOnly={(input) => handleSaveServer(input, false)}
            />
          )
        }
      >
        {phaseScreen}
      </OverlayStackHost>

      <ServerSwitcherSheet
        open={serverSwitcherOpen}
        servers={serverState.servers}
        activeServerId={activeServer?.id ?? null}
        onClose={() => setServerSwitcherOpen(false)}
        onSelect={handleSelectServer}
        onAddServer={() => pushServerOverlay({ kind: "form" })}
        onManageServers={() => pushServerOverlay({ kind: "list" })}
      />

      <AttachmentMenuSheet
        request={fileChooser}
        onSelect={handleAttachmentSelect}
        onCancel={handleAttachmentCancel}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  authSwitchPill: {
    position: "absolute",
    zIndex: 10,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    overflow: "hidden",
    minHeight: 36,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  authSwitchText: {
    fontSize: 13,
    fontWeight: "600",
  },
  failOverlay: {
    alignItems: "center",
    justifyContent: "center",
  },
  failActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 12,
  },
});
