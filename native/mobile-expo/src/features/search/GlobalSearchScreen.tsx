import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ArrowBackIcon, CloseIcon } from "../../components/Icons";
import { useLocale, useMessages } from "../../i18n";
import {
  listAssistants,
  searchWorkspace,
  type SearchMessageHit,
  type SearchTopicHit,
} from "../../lib/api";
import { formatRelativeTime } from "../../lib/relative-time";
import { buildHighlightSpans } from "../../lib/search-highlight";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import { hubKeys } from "../hub/useHubData";

type SearchRow =
  | { kind: "header"; id: string; label: string }
  | { kind: "topic"; id: string; hit: SearchTopicHit }
  | { kind: "message"; id: string; hit: SearchMessageHit };

export function GlobalSearchScreen({
  origin,
  userId,
  onClose,
  onSelectTopic,
  onSelectMessage,
}: {
  origin: string;
  userId: string;
  onClose: () => void;
  onSelectTopic: (assistantId: string, topicId: string) => void;
  onSelectMessage: (
    assistantId: string,
    topicId: string,
    groupId: string,
    hitQueue?: MobileSearchHitQueue,
  ) => void;
}) {
  const { colors } = usePikaTheme();
  const insets = useSafeAreaInsets();
  const t = useMessages();
  const locale = useLocale().locale === "zh-CN" ? "zh" : "en";
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");

  useEffect(() => {
    const trimmed = query.trim();
    const timer = setTimeout(() => setDebounced(trimmed), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const assistantsQuery = useQuery({
    queryKey: hubKeys.assistants(origin, userId),
    queryFn: () => listAssistants(origin),
    staleTime: 10_000,
  });

  const searchQuery = useQuery({
    queryKey: ["search", origin, userId, debounced],
    queryFn: ({ signal }) => searchWorkspace(origin, debounced, signal),
    enabled: debounced.length > 0,
    placeholderData: keepPreviousData,
  });

  const assistantById = useMemo(
    () =>
      new Map((assistantsQuery.data?.assistants ?? []).map((a) => [a.id, a])),
    [assistantsQuery.data],
  );

  const topics = searchQuery.data?.topics ?? [];
  const messages = searchQuery.data?.messages ?? [];

  const rows = useMemo<SearchRow[]>(() => {
    const out: SearchRow[] = [];
    if (topics.length > 0) {
      out.push({ kind: "header", id: "h-topics", label: t.search.topicsGroup });
      for (const hit of topics) {
        out.push({ kind: "topic", id: `t-${hit.id}`, hit });
      }
    }
    if (messages.length > 0) {
      out.push({
        kind: "header",
        id: "h-messages",
        label: t.search.messagesGroup,
      });
      for (const hit of messages) {
        out.push({ kind: "message", id: `m-${hit.messageId}`, hit });
      }
    }
    return out;
  }, [topics, messages, t.search.topicsGroup, t.search.messagesGroup]);

  function HighlightText({
    text,
    title = false,
    numberOfLines,
    style,
  }: {
    text: string;
    title?: boolean;
    numberOfLines: number;
    style: object;
  }) {
    const spans = buildHighlightSpans(text, debounced, title);
    return (
      <Text numberOfLines={numberOfLines} style={style}>
        {spans.map((span, idx) => (
          <Text
            key={idx}
            style={
              span.highlighted
                ? {
                    backgroundColor: colors.primaryContainer,
                    color: colors.onPrimaryContainer,
                    fontWeight: "600",
                  }
                : undefined
            }
          >
            {span.text}
          </Text>
        ))}
      </Text>
    );
  }

  function handleSelectMessage(hit: SearchMessageHit) {
    Keyboard.dismiss();
    const sameTopicHits = messages
      .filter((m) => m.topicId === hit.topicId)
      .map((m) => m.groupId)
      .reverse();
    const queue: MobileSearchHitQueue | undefined =
      sameTopicHits.length >= 2
        ? {
            topicId: hit.topicId,
            hits: sameTopicHits,
            current: hit.groupId,
          }
        : undefined;
    onSelectMessage(hit.assistantId, hit.topicId, hit.groupId, queue);
  }

  const trimmed = query.trim();
  const searching =
    trimmed.length > 0 && (debounced !== trimmed || searchQuery.isFetching);
  const showStatus =
    trimmed.length === 0 ||
    (searching && rows.length === 0) ||
    searchQuery.isError ||
    rows.length === 0;

  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        {
          backgroundColor: colors.surface,
          paddingBottom: insets.bottom,
          zIndex: 25,
        },
      ]}
    >
      <View
        style={[
          styles.searchBar,
          {
            paddingTop: insets.top,
            paddingLeft: 6 + insets.left,
            paddingRight: 6 + insets.right,
            height: 64 + insets.top,
            backgroundColor: colors.surfaceContainer,
            borderBottomColor: colors.outlineVariant,
          },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.common.back}
          onPress={() => {
            Keyboard.dismiss();
            onClose();
          }}
          style={styles.iconHit}
        >
          <ArrowBackIcon size={22} color={colors.onSurface} />
        </Pressable>
        <TextInput
          autoFocus
          value={query}
          onChangeText={setQuery}
          placeholder={t.search.placeholder}
          placeholderTextColor={colors.onSurfaceVariant}
          returnKeyType="search"
          style={[styles.input, { color: colors.onSurface }]}
        />
        {query.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t.sheets.clearSearch}
            onPress={() => {
              setQuery("");
              setDebounced("");
            }}
            style={styles.iconHit}
          >
            <CloseIcon size={20} color={colors.onSurfaceVariant} />
          </Pressable>
        ) : null}
      </View>

      {showStatus ? (
        <View
          style={[
            styles.emptyBox,
            {
              paddingLeft: 28 + insets.left,
              paddingRight: 28 + insets.right,
            },
          ]}
        >
          {trimmed.length === 0 ? (
            <Text style={[styles.hintText, { color: colors.onSurfaceVariant }]}>
              {t.search.emptyHint}
            </Text>
          ) : searching && rows.length === 0 ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : searchQuery.isError ? (
            <Text style={[styles.hintText, { color: colors.error }]}>
              {t.search.failed}
            </Text>
          ) : (
            <>
              <Text
                style={[styles.hintText, { color: colors.onSurfaceVariant }]}
              >
                {t.search.noResults(trimmed)}
              </Text>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setQuery("");
                  setDebounced("");
                }}
                style={({ pressed }) => [
                  styles.clearResultsBtn,
                  {
                    borderColor: colors.outline,
                    opacity: pressed ? 0.75 : 1,
                  },
                ]}
              >
                <Text
                  style={[styles.clearResultsText, { color: colors.onSurface }]}
                >
                  {t.sheets.clearSearch}
                </Text>
              </Pressable>
            </>
          )}
        </View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(item) => item.id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.listContent,
            {
              paddingLeft: 16 + insets.left,
              paddingRight: 16 + insets.right,
            },
          ]}
          renderItem={({ item }) => {
            if (item.kind === "header") {
              return (
                <Text
                  style={[
                    styles.groupHeader,
                    { color: colors.onSurfaceVariant },
                  ]}
                >
                  {item.label}
                </Text>
              );
            }
            if (item.kind === "topic") {
              const asst = assistantById.get(item.hit.assistantId);
              return (
                <Pressable
                  onPress={() => {
                    Keyboard.dismiss();
                    onSelectTopic(item.hit.assistantId, item.hit.id);
                  }}
                  style={({ pressed }) => [
                    styles.resultCard,
                    {
                      backgroundColor: colors.surfaceContainerLow,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}
                >
                  <View style={styles.resultTop}>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.resultMeta,
                        { color: colors.onSurfaceVariant },
                      ]}
                    >
                      {asst ? `${asst.icon} ${asst.name}` : ""}
                    </Text>
                    <Text
                      style={[
                        styles.resultTime,
                        { color: colors.onSurfaceVariant },
                      ]}
                    >
                      {formatRelativeTime(item.hit.updatedAt, locale)}
                    </Text>
                  </View>
                  <HighlightText
                    text={item.hit.title}
                    title
                    numberOfLines={1}
                    style={[styles.resultTitle, { color: colors.onSurface }]}
                  />
                </Pressable>
              );
            }
            const asst = assistantById.get(item.hit.assistantId);
            return (
              <Pressable
                onPress={() => handleSelectMessage(item.hit)}
                style={({ pressed }) => [
                  styles.resultCard,
                  {
                    backgroundColor: colors.surfaceContainerLow,
                    opacity: pressed ? 0.85 : 1,
                  },
                ]}
              >
                <View style={styles.resultTop}>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.resultMeta,
                      { color: colors.onSurfaceVariant },
                    ]}
                  >
                    {asst ? `${asst.icon} ${asst.name} · ` : ""}
                  </Text>
                  <View style={styles.flex1}>
                    <HighlightText
                      text={item.hit.topicTitle}
                      title
                      numberOfLines={1}
                      style={[
                        styles.resultMetaTitle,
                        { color: colors.onSurfaceVariant },
                      ]}
                    />
                  </View>
                  <Text
                    style={[
                      styles.resultTime,
                      { color: colors.onSurfaceVariant },
                    ]}
                  >
                    {formatRelativeTime(item.hit.createdAt, locale)}
                  </Text>
                </View>
                <HighlightText
                  text={item.hit.snippet}
                  numberOfLines={2}
                  style={[styles.resultSnippet, { color: colors.onSurface }]}
                />
              </Pressable>
            );
          }}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex1: {
    flex: 1,
  },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconHit: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  input: {
    flex: 1,
    fontSize: 16,
    paddingHorizontal: 6,
  },
  emptyBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
  },
  hintText: {
    fontSize: 15,
    textAlign: "center",
  },
  clearResultsBtn: {
    minHeight: 48,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  clearResultsText: {
    fontSize: 14,
    fontWeight: "600",
  },
  listContent: {
    padding: 16,
    gap: 10,
  },
  groupHeader: {
    fontSize: 13,
    fontWeight: "600",
    marginTop: 6,
    marginBottom: 2,
    paddingHorizontal: 4,
  },
  resultCard: {
    borderRadius: 16,
    padding: 14,
    gap: 6,
  },
  resultTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  resultMeta: {
    fontSize: 12,
  },
  resultMetaTitle: {
    fontSize: 12,
    fontWeight: "500",
  },
  resultTime: {
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  resultTitle: {
    fontSize: 16,
    fontWeight: "500",
  },
  resultSnippet: {
    fontSize: 14,
    lineHeight: 20,
  },
});
