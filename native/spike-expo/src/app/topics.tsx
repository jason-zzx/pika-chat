import { Box, Host, Icon, IconButton, LazyColumn, ListItem, PullToRefreshBox, Row, Text } from "@expo/ui/jetpack-compose";
import { clickable, fillMaxSize, onVisibilityChanged } from "@expo/ui/jetpack-compose/modifiers";
import { router, Stack, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";

import type { Assistant, AssistantTree } from "@/lib/schemas/assistant";
import type { TopicPage } from "@/lib/schemas/topic";
import { assistantDraftHref, assistantTopicHref } from "../../../../src/lib/assistant-path";
import { PickSheet } from "../PickSheet";
import { api } from "../server";

// Dates arrive as text: the shared types describe them after parsing.
type Row = Pick<TopicPage["topics"][number], "id" | "title"> & { updatedAt: string };
type Page = { topics: Row[]; nextCursor: string | null };

const loadPage = (assistantId: string, cursor?: string | null) =>
  api<Page>(`/api/assistants/${assistantId}/topics${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`);

const openWeb = (path: string) => router.push({ pathname: "/web", params: { path } });

export default function Topics() {
  const [assistants, setAssistants] = useState<Assistant[]>([]);
  const [assistantId, setAssistantId] = useState<string | null>(null);
  const [page, setPage] = useState<Page>({ topics: [], nextCursor: null });
  const [refreshing, setRefreshing] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const assistant = assistants.find(({ id }) => id === assistantId);

  const refresh = useCallback(async () => {
    const tree = await api<AssistantTree>("/api/assistants");
    const current = tree.assistants.find(({ id }) => id === assistantId) ?? tree.assistants[0];
    if (!current) return;
    setPage(await loadPage(current.id));
    setAssistants(tree.assistants);
    setAssistantId(current.id);
  }, [assistantId]);

  // Titles and order change while a chat is open.
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  async function loadMore() {
    if (!assistant || !page.nextCursor) return;
    const next = await loadPage(assistant.id, page.nextCursor);
    setPage((shown) => ({ topics: [...shown.topics, ...next.topics], nextCursor: next.nextCursor }));
  }

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          title: assistant ? `${assistant.icon} ${assistant.name}` : "",
          headerRight: () => (
            <Host matchContents>
              <Row>
                <IconButton onClick={() => setChoosing(true)}>
                  <Icon source={require("../../assets/icons/expand.xml")} contentDescription="Assistants" />
                </IconButton>
                <IconButton onClick={() => assistant && openWeb(assistantDraftHref(assistant.id))}>
                  <Icon source={require("../../assets/icons/add.xml")} contentDescription="New chat" />
                </IconButton>
                <IconButton onClick={() => router.push("/settings")}>
                  <Icon source={require("../../assets/icons/settings.xml")} contentDescription="Settings" />
                </IconButton>
              </Row>
            </Host>
          ),
        }}
      />
      <Host style={{ flex: 1 }}>
        <PullToRefreshBox
          isRefreshing={refreshing}
          onRefresh={() => {
            setRefreshing(true);
            void refresh().finally(() => setRefreshing(false));
          }}
          modifiers={[fillMaxSize()]}
        >
          {/* The list stays anchored to the row it showed first and has no scroll method, so a topic moving to the
              top would land out of sight; a new key starts it at the top again. */}
          <LazyColumn key={page.topics[0]?.id} modifiers={[fillMaxSize()]} contentPadding={{ bottom: 32 }}>
            <LazyColumn.Items data={page.topics} keyExtractor={(topic) => topic.id} estimatedItemSize={72}>
              {({ item }) => (
                <ListItem
                  modifiers={[clickable(() => assistant && openWeb(assistantTopicHref(assistant.id, item.id)))]}
                >
                  <ListItem.HeadlineContent>
                    <Text maxLines={1} overflow="ellipsis">{item.title}</Text>
                  </ListItem.HeadlineContent>
                  <ListItem.SupportingContent>
                    <Text>{new Date(item.updatedAt).toLocaleString()}</Text>
                  </ListItem.SupportingContent>
                </ListItem>
              )}
            </LazyColumn.Items>
            {page.nextCursor ? (
              <Box key={page.nextCursor} modifiers={[onVisibilityChanged((visible) => visible && void loadMore())]}>
                <Text>Loading…</Text>
              </Box>
            ) : null}
          </LazyColumn>
        </PullToRefreshBox>
      </Host>
      {choosing ? (
        <PickSheet
          onClose={() => setChoosing(false)}
          sections={[
            {
              rows: assistants.map(({ id, icon, name }) => ({
                key: id,
                label: `${icon} ${name}`,
                selected: id === assistantId,
                onPick: () => {
                  setAssistantId(id);
                  setChoosing(false);
                },
              })),
            },
          ]}
        />
      ) : null}
    </View>
  );
}
