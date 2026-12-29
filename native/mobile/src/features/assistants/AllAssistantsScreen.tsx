import { useQuery } from "@tanstack/react-query";
import { FlatList, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { MoreVertIcon } from "../../components/Icons";
import { PressableRipple } from "../../components/PressableRipple";
import { PrimaryFab, useFabCollapse } from "../../components/PrimaryFab";
import { ScreenTopBar } from "../../components/ScreenTopBar";
import { StatusBanner } from "../../components/StatusBanner";
import { useMessages } from "../../i18n";
import { listAssistants, type AssistantSummary } from "../../lib/api";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import { cardSurface, centeredColumnStyle, RADIUS } from "../../theme/tokens";
import { hubKeys } from "../hub/useHubData";

type AllAssistantsScreenProps = {
  origin: string;
  userId: string;
  selectedAssistantId: string | null;
  importing: boolean;
  onBack: () => void;
  onSelectAssistant: (assistantId: string) => void;
  onCreateAssistant: () => void;
  onOpenAssistantActions: (assistant: AssistantSummary) => void;
};

export function AllAssistantsScreen({
  origin,
  userId,
  selectedAssistantId,
  importing,
  onBack,
  onSelectAssistant,
  onCreateAssistant,
  onOpenAssistantActions,
}: AllAssistantsScreenProps) {
  const { colors } = usePikaTheme();
  const insets = useSafeAreaInsets();
  const t = useMessages();
  const fab = useFabCollapse();

  const assistantsQuery = useQuery({
    queryKey: hubKeys.assistants(origin, userId),
    queryFn: () => listAssistants(origin),
    staleTime: 10_000,
  });

  const assistants = assistantsQuery.data?.assistants ?? [];
  const cardStyle = cardSurface(colors);

  return (
    <View style={[styles.flex1, { backgroundColor: colors.surface }]}>
      <ScreenTopBar title={t.assistants.allTitle} onBack={onBack} />

      {importing ? <StatusBanner text={t.hub.importingBanner} /> : null}

      <FlatList
        data={assistants}
        keyExtractor={(item) => item.id}
        onScroll={fab.onScroll}
        scrollEventThrottle={32}
        contentContainerStyle={[
          styles.listContent,
          {
            paddingLeft: 16 + insets.left,
            paddingRight: 16 + insets.right,
            paddingBottom: 92 + insets.bottom,
          },
        ]}
        renderItem={({ item }) => {
          const active = item.id === selectedAssistantId;
          const metaParts = [t.assistants.topicCount(item.topicCount)];
          if (item.defaultModelId) {
            metaParts.push(item.defaultModelId);
          }
          return (
            <PressableRipple
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => {
                onSelectAssistant(item.id);
                onBack();
              }}
              onLongPress={() => onOpenAssistantActions(item)}
              style={[
                styles.card,
                centeredColumnStyle,
                active
                  ? {
                      backgroundColor: colors.activeWash,
                      borderWidth: 1,
                      borderColor: colors.primary,
                    }
                  : cardStyle,
              ]}
            >
              <View
                style={[
                  styles.avatarBox,
                  {
                    backgroundColor: active
                      ? colors.surface
                      : colors.surfaceContainerHigh,
                  },
                ]}
              >
                <Text style={styles.emoji}>{item.icon}</Text>
              </View>
              <View style={styles.cardBody}>
                <Text
                  numberOfLines={1}
                  style={[styles.name, { color: colors.onSurface }]}
                >
                  {item.name}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.meta,
                    {
                      color: active
                        ? colors.onSurface
                        : colors.onSurfaceVariant,
                    },
                  ]}
                >
                  {metaParts.join(" · ")}
                </Text>
              </View>
              <PressableRipple
                borderless
                accessibilityRole="button"
                accessibilityLabel={item.name}
                onPress={() => onOpenAssistantActions(item)}
                style={styles.moreBtn}
              >
                <MoreVertIcon
                  size={20}
                  color={
                    active ? colors.onSurface : colors.onSurfaceVariant
                  }
                />
              </PressableRipple>
            </PressableRipple>
          );
        }}
      />

      <View
        pointerEvents="box-none"
        style={[
          styles.fabWrap,
          {
            right: 16 + insets.right,
            bottom: 16 + insets.bottom,
          },
        ]}
      >
        <PrimaryFab
          label={t.hub.newAssistant}
          expanded={fab.expanded}
          onPress={onCreateAssistant}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex1: {
    flex: 1,
  },
  listContent: {
    paddingTop: 12,
    gap: 10,
  },
  card: {
    borderRadius: RADIUS.lg,
    overflow: "hidden",
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  avatarBox: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  emoji: {
    fontSize: 22,
  },
  cardBody: {
    flex: 1,
    gap: 3,
  },
  name: {
    fontSize: 16,
    fontWeight: "600",
  },
  meta: {
    fontSize: 12,
  },
  moreBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  fabWrap: {
    position: "absolute",
    alignItems: "flex-end",
  },
});
