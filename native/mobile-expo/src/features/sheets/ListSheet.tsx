import {
  Column,
  Icon,
  ListItem,
  RNHostView,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import {
  clickable,
  fillMaxWidth,
  imePadding,
  padding,
  verticalScroll,
} from "@expo/ui/jetpack-compose/modifiers";
import { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";

import {
  COMPOSE_ICONS,
  EyeIcon,
  ImageIcon,
  LightbulbIcon,
} from "../../components/Icons";
import { useMessages } from "../../i18n";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import { BottomSheet, SheetSearchBar, useSheetLayout } from "./sheet-layout";
import { VendorMark } from "./VendorMarks";

type ListSheetProps = {
  request: MobileListSheetRequest | null;
  onResolve: (result: { value: string | null } | null) => void;
};

type ModelFlatRow =
  | { kind: "clear"; id: string; label: string }
  | { kind: "group"; id: string; heading: string }
  | { kind: "item"; id: string; item: MobileModelListItem };

export function ListSheet({ request, onResolve }: ListSheetProps) {
  const { colors } = usePikaTheme();
  const { maxContentHeight } = useSheetLayout();
  const t = useMessages();
  const [query, setQuery] = useState("");

  useEffect(() => {
    setQuery("");
  }, [request]);

  const modelRows = useMemo<ModelFlatRow[]>(() => {
    if (!request || request.kind !== "models") return [];
    const needle = query.trim().toLowerCase();
    const out: ModelFlatRow[] = [];
    if (request.allowClear && request.clearLabel && !needle) {
      out.push({ kind: "clear", id: "__clear__", label: request.clearLabel });
    }
    for (const group of request.groups) {
      const matchedItems =
        !needle || group.heading.toLowerCase().includes(needle)
          ? group.items
          : group.items.filter((m) => m.modelId.toLowerCase().includes(needle));
      if (matchedItems.length === 0) continue;
      out.push({
        kind: "group",
        id: `g:${group.configId}`,
        heading: group.heading,
      });
      for (const item of matchedItems) {
        out.push({ kind: "item", id: `i:${item.value}`, item });
      }
    }
    return out;
  }, [request, query]);

  if (!request) return null;

  const maxModelListHeight = Math.max(140, maxContentHeight - 108);
  const maxMapListHeight = Math.max(140, maxContentHeight - 72);

  return (
    <BottomSheet onDismiss={() => onResolve(null)}>
      {request.kind === "select" ? (
        <Column modifiers={[verticalScroll(), padding(0, 0, 0, 24)]}>
          <ComposeText
            modifiers={[padding(20, 4, 20, 8)]}
            style={{ typography: "titleMedium" }}
          >
            {request.title}
          </ComposeText>
          {request.items.map((item) => {
            const active = request.selectedValue === item.value;
            return (
              <ListItem
                key={item.value}
                colors={
                  active
                    ? {
                        containerColor: colors.primaryContainer,
                        contentColor: colors.onPrimaryContainer,
                        trailingContentColor: colors.onPrimaryContainer,
                      }
                    : undefined
                }
                modifiers={[clickable(() => onResolve({ value: item.value }))]}
              >
                <ListItem.HeadlineContent>
                  <ComposeText>{item.label}</ComposeText>
                </ListItem.HeadlineContent>
                {active || item.checked === true ? (
                  <ListItem.TrailingContent>
                    <Icon source={COMPOSE_ICONS.check} size={20} />
                  </ListItem.TrailingContent>
                ) : null}
              </ListItem>
            );
          })}
        </Column>
      ) : request.kind === "models" ? (
        <RNHostView
          matchContents={{ vertical: true }}
          modifiers={[fillMaxWidth(), imePadding()]}
        >
          <View style={[styles.rnSheetBody, { maxHeight: maxContentHeight }]}>
            <Text style={[styles.sheetTitle, { color: colors.onSurface }]}>
              {request.title}
            </Text>
            <SheetSearchBar
              value={query}
              placeholder={request.searchPlaceholder}
              onChangeText={setQuery}
            />
            {modelRows.length === 0 ? (
              <Text
                style={[styles.emptyText, { color: colors.onSurfaceVariant }]}
              >
                {request.groups.some((g) => g.items.length > 0)
                  ? request.noMatchLabel
                  : request.emptyLabel}
              </Text>
            ) : (
              <FlatList
                data={modelRows}
                keyExtractor={(row) => row.id}
                keyboardShouldPersistTaps="handled"
                style={{
                  flexGrow: 0,
                  flexShrink: 1,
                  maxHeight: maxModelListHeight,
                }}
                contentContainerStyle={styles.modelListContent}
                renderItem={({ item: row }) => {
                  if (row.kind === "clear") {
                    const active = request.selectedValue === null;
                    return (
                      <Pressable
                        onPress={() => onResolve({ value: null })}
                        style={({ pressed }) => [
                          styles.modelRow,
                          active && {
                            backgroundColor: colors.primaryContainer,
                          },
                          pressed && { opacity: 0.85 },
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.modelName,
                            {
                              color: active
                                ? colors.onPrimaryContainer
                                : colors.onSurface,
                              fontWeight: active ? "600" : "400",
                            },
                          ]}
                        >
                          {row.label}
                        </Text>
                      </Pressable>
                    );
                  }
                  if (row.kind === "group") {
                    return (
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.groupHeading,
                          { color: colors.onSurfaceVariant },
                        ]}
                      >
                        {row.heading}
                      </Text>
                    );
                  }
                  const m = row.item;
                  const active = request.selectedValue === m.value;
                  const fg = active
                    ? colors.onPrimaryContainer
                    : colors.onSurface;
                  const sub = active
                    ? colors.onPrimaryContainer
                    : colors.onSurfaceVariant;
                  return (
                    <Pressable
                      onPress={() => onResolve({ value: m.value })}
                      style={({ pressed }) => [
                        styles.modelRow,
                        active && {
                          backgroundColor: colors.primaryContainer,
                        },
                        pressed && { opacity: 0.85 },
                      ]}
                    >
                      <VendorMark
                        vendorKey={m.vendorKey}
                        size={18}
                        color={fg}
                      />
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.modelName,
                          {
                            color: fg,
                            fontWeight: active ? "600" : "400",
                          },
                        ]}
                      >
                        {m.modelId}
                      </Text>
                      <View style={styles.cuesRow}>
                        {m.contextLabel ? (
                          <Text style={[styles.contextText, { color: sub }]}>
                            {m.contextLabel}
                          </Text>
                        ) : null}
                        {m.hasVision ? <EyeIcon size={15} color={sub} /> : null}
                        {m.reasoning ? (
                          <LightbulbIcon size={15} color={sub} />
                        ) : null}
                        {m.generatesImages ? (
                          <ImageIcon size={15} color={sub} />
                        ) : null}
                      </View>
                    </Pressable>
                  );
                }}
              />
            )}
          </View>
        </RNHostView>
      ) : (
        <RNHostView
          matchContents={{ vertical: true }}
          modifiers={[fillMaxWidth()]}
        >
          <View style={[styles.rnSheetBody, { maxHeight: maxContentHeight }]}>
            <View style={styles.mapHeader}>
              <Text style={[styles.sheetTitle, { color: colors.onSurface }]}>
                {request.title}
              </Text>
              <View
                style={[
                  styles.countBadge,
                  { backgroundColor: colors.surfaceContainerHigh },
                ]}
              >
                <Text
                  style={[
                    styles.countBadgeText,
                    { color: colors.onSurfaceVariant },
                  ]}
                >
                  {t.sheets.messageCount(request.items.length)}
                </Text>
              </View>
            </View>
            <FlatList
              data={request.items}
              keyExtractor={(item, idx) => `${item.value}-${idx}`}
              style={{
                flexGrow: 0,
                flexShrink: 1,
                maxHeight: maxMapListHeight,
              }}
              contentContainerStyle={styles.mapListContent}
              renderItem={({ item }) => {
                const isUser = item.role === "user";
                return (
                  <Pressable
                    onPress={() => onResolve({ value: item.value })}
                    style={[
                      styles.mapRowWrap,
                      isUser ? styles.mapRowRight : styles.mapRowLeft,
                    ]}
                  >
                    <View
                      style={[
                        styles.mapBubble,
                        isUser
                          ? { backgroundColor: colors.surfaceContainerHigh }
                          : {
                              backgroundColor: colors.surfaceContainerLow,
                              borderWidth: StyleSheet.hairlineWidth,
                              borderColor: colors.outlineVariant,
                            },
                      ]}
                    >
                      <Text
                        numberOfLines={2}
                        style={[
                          styles.mapBubbleText,
                          {
                            color: item.empty
                              ? colors.onSurfaceVariant
                              : colors.onSurface,
                            fontStyle: item.empty ? "italic" : "normal",
                            fontWeight: isUser ? "500" : "400",
                          },
                        ]}
                      >
                        {item.preview}
                      </Text>
                    </View>
                  </Pressable>
                );
              }}
            />
          </View>
        </RNHostView>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  rnSheetBody: {
    width: "100%",
    paddingHorizontal: 16,
    paddingBottom: 20,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: "600",
    paddingHorizontal: 4,
    paddingBottom: 10,
  },
  emptyText: {
    fontSize: 14,
    textAlign: "center",
    paddingVertical: 28,
  },
  modelListContent: {
    paddingBottom: 8,
  },
  groupHeading: {
    fontSize: 12,
    fontWeight: "600",
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 4,
  },
  modelRow: {
    minHeight: 48,
    borderRadius: 12,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  modelName: {
    flex: 1,
    fontSize: 15,
  },
  cuesRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 0,
  },
  contextText: {
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  mapHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingBottom: 6,
  },
  countBadge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
    marginBottom: 8,
  },
  countBadgeText: {
    fontSize: 12,
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
  },
  mapListContent: {
    gap: 8,
    paddingBottom: 8,
  },
  mapRowWrap: {
    width: "100%",
    flexDirection: "row",
  },
  mapRowRight: {
    justifyContent: "flex-end",
  },
  mapRowLeft: {
    justifyContent: "flex-start",
  },
  mapBubble: {
    maxWidth: "85%",
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  mapBubbleText: {
    fontSize: 14,
    lineHeight: 20,
  },
});
