import {
  AnimatedVisibility,
  BackHandler as ComposeBackHandler,
  Box,
  Column,
  EnterTransition,
  ExitTransition,
  HorizontalDivider,
  Icon,
  IconButton,
  ListItem,
  RadioButton,
  RNHostView,
  Row,
  Switch as ComposeSwitch,
  Text as ComposeText,
  TextButton,
} from "@expo/ui/jetpack-compose";
import {
  animateContentSize,
  clickable,
  fillMaxWidth,
  imePadding,
  padding,
  tween,
  verticalScroll,
  weight,
} from "@expo/ui/jetpack-compose/modifiers";
import { useEffect, useState } from "react";
import {
  AccessibilityInfo,
  FlatList,
  Pressable,
  StyleSheet,
  Switch as RNSwitch,
  Text,
  View,
} from "react-native";

import {
  ChevronRightIcon,
  COMPOSE_ICONS,
  WarningIcon,
} from "../../components/Icons";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import { BottomSheet, SheetSearchBar, useSheetLayout } from "./sheet-layout";

type ToolsRoute =
  | { kind: "root" }
  | { kind: "web" }
  | { kind: "skills" }
  | { kind: "mcp" }
  | { kind: "mcp-server"; serverId: string };

type ToolsSheetProps = {
  snapshot: MobileToolsSnapshot | null;
  onAction: (action: MobileToolsAction) => void;
  onOpenEmbed: (href: string) => void;
  onClose: () => void;
};

const MCP_SEARCH_THRESHOLD = 6;

function SubStatus({
  error,
  retryLabel,
  onRetry,
  errorColor,
  mutedColor,
}: {
  error?: string;
  retryLabel: string;
  onRetry: () => void;
  errorColor: string;
  mutedColor: string;
}) {
  if (error) {
    return (
      <Column modifiers={[padding(20, 8, 20, 8)]}>
        <ComposeText color={errorColor}>{error}</ComposeText>
        <TextButton onClick={onRetry}>
          <ComposeText>{retryLabel}</ComposeText>
        </TextButton>
      </Column>
    );
  }
  return (
    <ComposeText modifiers={[padding(20, 16, 20, 16)]} color={mutedColor}>
      …
    </ComposeText>
  );
}

function ToggleRow({
  title,
  subtitle,
  value,
  disabled,
  onToggle,
}: {
  title: string;
  subtitle?: string;
  value: boolean;
  disabled: boolean;
  onToggle: (next: boolean) => void;
}) {
  const { colors } = usePikaTheme();
  return (
    <Pressable
      disabled={disabled}
      onPress={() => onToggle(!value)}
      style={({ pressed }) => [styles.listRow, pressed && { opacity: 0.8 }]}
    >
      <View style={styles.rowTextWrap}>
        <Text
          numberOfLines={1}
          style={[styles.rowTitle, { color: colors.onSurface }]}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text
            numberOfLines={2}
            style={[styles.rowSubtitle, { color: colors.onSurfaceVariant }]}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>
      <RNSwitch
        value={value}
        disabled={disabled}
        trackColor={{
          false: colors.surfaceContainerHighest,
          true: colors.primary,
        }}
        thumbColor={value ? colors.onPrimary : colors.outline}
        onValueChange={onToggle}
      />
    </Pressable>
  );
}

export function ToolsSheet({
  snapshot,
  onAction,
  onOpenEmbed,
  onClose,
}: ToolsSheetProps) {
  const { colors } = usePikaTheme();
  const { maxContentHeight } = useSheetLayout();
  const [stack, setStack] = useState<ToolsRoute[]>([{ kind: "root" }]);
  const [dir, setDir] = useState<1 | -1>(1);
  const [mcpQuery, setMcpQuery] = useState("");
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((enabled) => {
      if (active) setReduceMotion(enabled);
    });
    const sub = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      setReduceMotion,
    );
    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (!snapshot) {
      setStack([{ kind: "root" }]);
      setDir(1);
      setMcpQuery("");
    }
  }, [snapshot]);

  if (!snapshot) return null;

  const current = stack[stack.length - 1] ?? { kind: "root" };
  const skills = snapshot.skills;
  const mcp = snapshot.mcp;

  function pushRoute(next: ToolsRoute) {
    setDir(1);
    setMcpQuery("");
    setStack((prev) => [...prev, next]);
  }

  function popRoute() {
    setDir(-1);
    setMcpQuery("");
    setStack((prev) => (prev.length > 1 ? prev.slice(0, -1) : prev));
  }

  function openRouteDirect(href: string) {
    onClose();
    onOpenEmbed(href);
  }

  const duration = reduceMotion ? 120 : dir > 0 ? 220 : 200;
  const spec = tween({ durationMillis: duration, easing: "fastOutSlowIn" });
  const enterTransition = reduceMotion
    ? EnterTransition.fadeIn({ animationSpec: spec })
    : EnterTransition.fadeIn({ animationSpec: spec }).plus(
        EnterTransition.slideInHorizontally({
          initialOffsetX: dir > 0 ? 0.24 : -0.24,
          animationSpec: spec,
        }),
      );
  const exitTransition = reduceMotion
    ? ExitTransition.fadeOut({ animationSpec: spec })
    : ExitTransition.fadeOut({ animationSpec: spec }).plus(
        ExitTransition.slideOutHorizontally({
          targetOffsetX: dir > 0 ? -0.16 : 0.16,
          animationSpec: spec,
        }),
      );

  const selectedServer =
    current.kind === "mcp-server"
      ? mcp?.servers.find((s) => s.id === current.serverId)
      : undefined;

  const trimmedQuery = mcpQuery.trim().toLowerCase();
  const filteredTools = selectedServer
    ? trimmedQuery
      ? selectedServer.tools.filter(
          (tool) =>
            tool.name.toLowerCase().includes(trimmedQuery) ||
            (tool.description?.toLowerCase().includes(trimmedQuery) ?? false),
        )
      : selectedServer.tools
    : [];

  // Outer Box bottom padding (24dp) + SubHeader (54dp) = 78dp.
  const maxSubBodyHeight = Math.max(160, maxContentHeight - 78);
  const maxSkillsListHeight = Math.max(140, maxSubBodyHeight - 36);
  const maxMcpBodyHeight = Math.max(
    160,
    maxSubBodyHeight - (selectedServer?.needsReauth ? 88 : 0),
  );
  const showMcpSearch =
    (selectedServer?.tools.length ?? 0) > MCP_SEARCH_THRESHOLD;
  const maxMcpToolsListHeight = Math.max(
    120,
    maxMcpBodyHeight - (showMcpSearch ? 164 : 104),
  );

  const rootToggles = [
    ...(snapshot.memory
      ? [
          {
            key: "memory",
            icon: COMPOSE_ICONS.memory,
            item: snapshot.memory,
            onChange: (enabled: boolean) =>
              onAction({ type: "toggleMemory", enabled }),
          },
        ]
      : []),
    ...(snapshot.knowledge
      ? [
          {
            key: "knowledge",
            icon: COMPOSE_ICONS.book,
            item: snapshot.knowledge,
            onChange: (enabled: boolean) =>
              onAction({ type: "toggleKnowledge", enabled }),
          },
        ]
      : []),
  ];

  const rootNavItems = [
    {
      route: "web" as const,
      icon: COMPOSE_ICONS.globe,
      label: snapshot.webSearch.label,
      valueLabel: snapshot.webSearch.valueLabel,
      needsReauth: false,
    },
    ...(skills
      ? [
          {
            route: "skills" as const,
            icon: COMPOSE_ICONS.extension,
            label: skills.label,
            valueLabel: skills.valueLabel,
            needsReauth: false,
          },
        ]
      : []),
    ...(mcp
      ? [
          {
            route: "mcp" as const,
            icon: COMPOSE_ICONS.plug,
            label: mcp.label,
            valueLabel: mcp.valueLabel,
            needsReauth: mcp.needsReauth,
          },
        ]
      : []),
  ];

  function SubHeader({
    title,
    manageLabel,
    manageHref,
  }: {
    title: string;
    manageLabel?: string;
    manageHref?: string;
  }) {
    return (
      <Row
        verticalAlignment="center"
        modifiers={[fillMaxWidth(), padding(4, 0, 8, 6)]}
      >
        <IconButton onClick={popRoute}>
          <Icon source={COMPOSE_ICONS.arrowBack} size={22} />
        </IconButton>
        <ComposeText
          modifiers={[weight(1)]}
          style={{ typography: "titleMedium" }}
          maxLines={1}
        >
          {title}
        </ComposeText>
        {manageHref && manageLabel ? (
          <TextButton onClick={() => openRouteDirect(manageHref)}>
            <ComposeText>{manageLabel}</ComposeText>
          </TextButton>
        ) : null}
      </Row>
    );
  }

  return (
    <BottomSheet onDismiss={onClose}>
      <ComposeBackHandler enabled={stack.length > 1} onBack={popRoute} />
      <Box
        modifiers={[
          fillMaxWidth(),
          animateContentSize(),
          imePadding(),
          padding(0, 0, 0, 24),
        ]}
      >
        {/* Root view */}
        <AnimatedVisibility
          visible={current.kind === "root"}
          enterTransition={enterTransition}
          exitTransition={exitTransition}
        >
          <Column modifiers={[fillMaxWidth(), verticalScroll()]}>
            <ComposeText
              modifiers={[padding(20, 4, 20, 8)]}
              style={{ typography: "titleMedium" }}
            >
              {snapshot.title}
            </ComposeText>
            {rootToggles.map(({ key, icon, item, onChange }) => (
              <ListItem key={key}>
                <ListItem.LeadingContent>
                  <Icon source={icon} size={22} />
                </ListItem.LeadingContent>
                <ListItem.HeadlineContent>
                  <ComposeText>{item.label}</ComposeText>
                </ListItem.HeadlineContent>
                <ListItem.SupportingContent>
                  <ComposeText maxLines={1}>{item.hint}</ComposeText>
                </ListItem.SupportingContent>
                <ListItem.TrailingContent>
                  <ComposeSwitch
                    value={item.enabled}
                    enabled={!item.disabled}
                    onCheckedChange={onChange}
                  />
                </ListItem.TrailingContent>
              </ListItem>
            ))}

            <HorizontalDivider modifiers={[padding(16, 4, 16, 4)]} />

            {rootNavItems.map((entry) => (
              <ListItem
                key={entry.route}
                modifiers={[clickable(() => pushRoute({ kind: entry.route }))]}
              >
                <ListItem.LeadingContent>
                  <Icon source={entry.icon} size={22} />
                </ListItem.LeadingContent>
                <ListItem.HeadlineContent>
                  <ComposeText>{entry.label}</ComposeText>
                </ListItem.HeadlineContent>
                <ListItem.TrailingContent>
                  <Row verticalAlignment="center">
                    {entry.needsReauth ? (
                      <Icon
                        source={COMPOSE_ICONS.warning}
                        size={16}
                        tint={colors.error}
                      />
                    ) : null}
                    <ComposeText
                      style={{ typography: "bodyMedium" }}
                      color={colors.onSurfaceVariant}
                    >
                      {entry.valueLabel}
                    </ComposeText>
                    <Icon source={COMPOSE_ICONS.chevronRight} size={20} />
                  </Row>
                </ListItem.TrailingContent>
              </ListItem>
            ))}
          </Column>
        </AnimatedVisibility>

        {/* Web Search sub-view */}
        <AnimatedVisibility
          visible={current.kind === "web"}
          enterTransition={enterTransition}
          exitTransition={exitTransition}
        >
          <Column modifiers={[fillMaxWidth(), verticalScroll()]}>
            <SubHeader
              title={snapshot.webSearch.label}
              manageLabel={snapshot.webSearch.settingsLabel}
              manageHref={snapshot.webSearch.settingsHref}
            />
            {snapshot.webSearch.options.map((opt) => {
              const selected = snapshot.webSearch.mode === opt.value;
              const selectMode = () =>
                onAction({ type: "selectSearchMode", mode: opt.value });
              return (
                <ListItem
                  key={opt.value}
                  modifiers={opt.disabled ? [] : [clickable(selectMode)]}
                >
                  <ListItem.LeadingContent>
                    <RadioButton
                      selected={selected}
                      enabled={!opt.disabled}
                      onClick={() => {
                        if (!opt.disabled) selectMode();
                      }}
                    />
                  </ListItem.LeadingContent>
                  <ListItem.HeadlineContent>
                    <ComposeText>{opt.label}</ComposeText>
                  </ListItem.HeadlineContent>
                  <ListItem.SupportingContent>
                    <ComposeText>{opt.description}</ComposeText>
                  </ListItem.SupportingContent>
                </ListItem>
              );
            })}
            {!snapshot.webSearch.toolAvailable ? (
              <Column modifiers={[padding(20, 4, 20, 8)]}>
                <ComposeText
                  style={{ typography: "bodySmall" }}
                  color={colors.onSurfaceVariant}
                >
                  {snapshot.webSearch.noProvidersHint}
                </ComposeText>
                {snapshot.webSearch.settingsHref ? (
                  <TextButton
                    onClick={() =>
                      openRouteDirect(snapshot.webSearch.settingsHref ?? "")
                    }
                  >
                    <ComposeText>
                      {snapshot.webSearch.addProviderLabel}
                    </ComposeText>
                  </TextButton>
                ) : null}
              </Column>
            ) : null}
          </Column>
        </AnimatedVisibility>

        {/* Skills sub-view */}
        <AnimatedVisibility
          visible={current.kind === "skills" && Boolean(skills)}
          enterTransition={enterTransition}
          exitTransition={exitTransition}
        >
          {skills ? (
            <Column modifiers={[fillMaxWidth()]}>
              <SubHeader
                title={skills.label}
                manageLabel={skills.manageLabel}
                manageHref={skills.manageHref}
              />
              <ComposeText
                modifiers={[padding(20, 0, 20, 8)]}
                style={{ typography: "bodySmall" }}
                color={colors.onSurfaceVariant}
              >
                {skills.hint}
              </ComposeText>
              {skills.error || skills.loading ? (
                <SubStatus
                  error={skills.error}
                  retryLabel={skills.retryLabel}
                  onRetry={() => onAction({ type: "retrySkills" })}
                  errorColor={colors.error}
                  mutedColor={colors.onSurfaceVariant}
                />
              ) : skills.items.length === 0 ? (
                <ComposeText
                  modifiers={[padding(20, 16, 20, 16)]}
                  color={colors.onSurfaceVariant}
                >
                  {skills.emptyLabel}
                </ComposeText>
              ) : (
                <RNHostView
                  matchContents={{ vertical: true }}
                  modifiers={[fillMaxWidth()]}
                >
                  <View
                    style={[styles.rnBody, { maxHeight: maxSkillsListHeight }]}
                  >
                    <FlatList
                      data={skills.items}
                      keyExtractor={(item) => item.id}
                      style={{
                        flexGrow: 0,
                        flexShrink: 1,
                        maxHeight: maxSkillsListHeight,
                      }}
                      renderItem={({ item: skill }) => (
                        <ToggleRow
                          title={skill.name}
                          subtitle={skill.description || undefined}
                          value={skill.enabled}
                          disabled={skills.toggleDisabled}
                          onToggle={(enabled) =>
                            onAction({
                              type: "toggleSkill",
                              skillId: skill.id,
                              enabled,
                            })
                          }
                        />
                      )}
                    />
                  </View>
                </RNHostView>
              )}
            </Column>
          ) : null}
        </AnimatedVisibility>

        {/* MCP servers sub-view */}
        <AnimatedVisibility
          visible={current.kind === "mcp" && Boolean(mcp)}
          enterTransition={enterTransition}
          exitTransition={exitTransition}
        >
          {mcp ? (
            <Column modifiers={[fillMaxWidth()]}>
              <SubHeader
                title={mcp.label}
                manageLabel={mcp.manageLabel}
                manageHref={mcp.manageHref}
              />
              {mcp.error || mcp.loading ? (
                <SubStatus
                  error={mcp.error}
                  retryLabel={mcp.retryLabel}
                  onRetry={() => onAction({ type: "retryMcp" })}
                  errorColor={colors.error}
                  mutedColor={colors.onSurfaceVariant}
                />
              ) : mcp.servers.length === 0 ? (
                <Column modifiers={[padding(20, 12, 20, 12)]}>
                  <ComposeText color={colors.onSurfaceVariant}>
                    {mcp.emptyLabel}
                  </ComposeText>
                  <TextButton onClick={() => openRouteDirect(mcp.manageHref)}>
                    <ComposeText>{mcp.addLabel}</ComposeText>
                  </TextButton>
                </Column>
              ) : (
                <RNHostView
                  matchContents={{ vertical: true }}
                  modifiers={[fillMaxWidth()]}
                >
                  <View
                    style={[styles.rnBody, { maxHeight: maxSubBodyHeight }]}
                  >
                    <FlatList
                      data={mcp.servers}
                      keyExtractor={(server) => server.id}
                      style={{
                        flexGrow: 0,
                        flexShrink: 1,
                        maxHeight: maxSubBodyHeight,
                      }}
                      renderItem={({ item: server }) => (
                        <Pressable
                          onPress={() =>
                            pushRoute({
                              kind: "mcp-server",
                              serverId: server.id,
                            })
                          }
                          style={({ pressed }) => [
                            styles.listRow,
                            pressed && { opacity: 0.8 },
                          ]}
                        >
                          <View style={styles.rowTextWrap}>
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.rowTitle,
                                { color: colors.onSurface },
                              ]}
                            >
                              {server.name}
                            </Text>
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.rowSubtitle,
                                {
                                  color: server.needsReauth
                                    ? colors.error
                                    : colors.onSurfaceVariant,
                                },
                              ]}
                            >
                              {server.subtitle}
                            </Text>
                          </View>
                          <View style={styles.trailingRow}>
                            {server.needsReauth ? (
                              <WarningIcon size={18} color={colors.error} />
                            ) : null}
                            <ChevronRightIcon
                              size={20}
                              color={colors.onSurfaceVariant}
                            />
                          </View>
                        </Pressable>
                      )}
                    />
                  </View>
                </RNHostView>
              )}
            </Column>
          ) : null}
        </AnimatedVisibility>

        {/* MCP single-server tools sub-view (level 3) */}
        <AnimatedVisibility
          visible={
            current.kind === "mcp-server" &&
            Boolean(mcp) &&
            Boolean(selectedServer)
          }
          enterTransition={enterTransition}
          exitTransition={exitTransition}
        >
          {mcp && selectedServer ? (
            <Column modifiers={[fillMaxWidth()]}>
              <SubHeader
                title={selectedServer.name}
                manageLabel={mcp.manageLabel}
                manageHref={mcp.manageHref}
              />
              {selectedServer.needsReauth ? (
                <Column modifiers={[padding(20, 4, 20, 8)]}>
                  <ComposeText
                    style={{ typography: "bodySmall" }}
                    color={colors.error}
                  >
                    {mcp.reauthorizeHint}
                  </ComposeText>
                  <TextButton onClick={() => openRouteDirect(mcp.manageHref)}>
                    <ComposeText>{mcp.reauthorizeActionLabel}</ComposeText>
                  </TextButton>
                </Column>
              ) : null}
              {selectedServer.grantsPending || selectedServer.grantsError ? (
                <SubStatus
                  error={selectedServer.grantsError}
                  retryLabel={mcp.retryLabel}
                  onRetry={() => onAction({ type: "retryMcp" })}
                  errorColor={colors.error}
                  mutedColor={colors.onSurfaceVariant}
                />
              ) : (
                <RNHostView
                  matchContents={{ vertical: true }}
                  modifiers={[fillMaxWidth()]}
                >
                  <View
                    style={[styles.rnBody, { maxHeight: maxMcpBodyHeight }]}
                  >
                    {showMcpSearch ? (
                      <SheetSearchBar
                        value={mcpQuery}
                        placeholder={mcp.searchPlaceholder}
                        onChangeText={setMcpQuery}
                        marginHorizontal={16}
                      />
                    ) : null}

                    <View style={styles.bulkBar}>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.selectedLabel,
                          { color: colors.onSurfaceVariant },
                        ]}
                      >
                        {selectedServer.selectedLabel}
                      </Text>
                      {[
                        {
                          key: "ro",
                          label: mcp.readOnlyShortLabel,
                          outlined: true,
                          names: () =>
                            selectedServer.tools
                              .filter((tool) => tool.readOnly === true)
                              .map((tool) => tool.name),
                        },
                        {
                          key: "all",
                          label: mcp.allShortLabel,
                          outlined: true,
                          names: () =>
                            selectedServer.tools.map((tool) => tool.name),
                        },
                        {
                          key: "none",
                          label: mcp.noneShortLabel,
                          outlined: false,
                          names: () => [],
                        },
                      ].map((btn) => (
                        <Pressable
                          key={btn.key}
                          accessibilityRole="button"
                          hitSlop={{ top: 6, bottom: 6 }}
                          disabled={mcp.saving}
                          onPress={() =>
                            onAction({
                              type: "setMcpTools",
                              serverId: selectedServer.id,
                              names: btn.names(),
                            })
                          }
                          style={({ pressed }) => [
                            btn.outlined ? styles.bulkBtn : styles.bulkTextBtn,
                            btn.outlined && { borderColor: colors.outline },
                            {
                              opacity: mcp.saving ? 0.45 : pressed ? 0.75 : 1,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.bulkBtnText,
                              {
                                color: btn.outlined
                                  ? colors.onSurface
                                  : colors.primary,
                              },
                            ]}
                          >
                            {btn.label}
                          </Text>
                        </Pressable>
                      ))}
                    </View>

                    <Text
                      style={[
                        styles.hintText,
                        { color: colors.onSurfaceVariant },
                      ]}
                    >
                      {selectedServer.tools.some((tool) => tool.readOnly)
                        ? mcp.autoRunHint
                        : `${mcp.noReadOnlyHint} ${mcp.autoRunHint}`}
                    </Text>

                    {mcp.saveError ? (
                      <Text style={[styles.errorText, { color: colors.error }]}>
                        {mcp.saveError}
                      </Text>
                    ) : null}

                    {filteredTools.length === 0 ? (
                      <Text
                        style={[
                          styles.emptyText,
                          { color: colors.onSurfaceVariant },
                        ]}
                      >
                        {mcp.noMatchLabel}
                      </Text>
                    ) : (
                      <FlatList
                        data={filteredTools}
                        keyExtractor={(tool) => tool.name}
                        keyboardShouldPersistTaps="handled"
                        style={{
                          flexGrow: 0,
                          flexShrink: 1,
                          maxHeight: maxMcpToolsListHeight,
                        }}
                        renderItem={({ item: tool }) => {
                          const subtitle = [
                            tool.accessLabel,
                            tool.description,
                            tool.excludedNote,
                          ]
                            .filter(Boolean)
                            .join(" · ");
                          return (
                            <ToggleRow
                              title={tool.name}
                              subtitle={subtitle || undefined}
                              value={tool.enabled}
                              disabled={mcp.saving}
                              onToggle={(checked) =>
                                onAction({
                                  type: "setMcpTools",
                                  serverId: selectedServer.id,
                                  names: selectedServer.tools
                                    .filter((item) =>
                                      item.name === tool.name
                                        ? checked
                                        : item.enabled,
                                    )
                                    .map((item) => item.name),
                                })
                              }
                            />
                          );
                        }}
                      />
                    )}
                  </View>
                </RNHostView>
              )}
            </Column>
          ) : null}
        </AnimatedVisibility>
      </Box>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  rnBody: {
    width: "100%",
  },
  bulkBar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 4,
    gap: 8,
  },
  selectedLabel: {
    flex: 1,
    fontSize: 12,
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
  },
  bulkBtn: {
    minHeight: 36,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  bulkTextBtn: {
    minHeight: 36,
    paddingHorizontal: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  bulkBtnText: {
    fontSize: 13,
    fontWeight: "600",
  },
  hintText: {
    fontSize: 12,
    lineHeight: 17,
    paddingHorizontal: 16,
    paddingTop: 2,
    paddingBottom: 6,
  },
  errorText: {
    fontSize: 12,
    paddingHorizontal: 16,
    paddingBottom: 4,
  },
  emptyText: {
    fontSize: 14,
    textAlign: "center",
    paddingVertical: 24,
    paddingHorizontal: 20,
  },
  listRow: {
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  rowTextWrap: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    fontSize: 15,
    fontWeight: "500",
  },
  rowSubtitle: {
    fontSize: 13,
    lineHeight: 18,
  },
  trailingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
});
