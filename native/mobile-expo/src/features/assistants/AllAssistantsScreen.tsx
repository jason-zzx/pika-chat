import { useQuery } from "@tanstack/react-query";
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { MoreHorizIcon, PlusIcon } from "../../components/Icons";
import { ScreenTopBar } from "../../components/ScreenTopBar";
import { StatusBanner } from "../../components/StatusBanner";
import { useMessages } from "../../i18n";
import { listAssistants, type AssistantSummary } from "../../lib/api";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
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

  const assistantsQuery = useQuery({
    queryKey: hubKeys.assistants(origin, userId),
    queryFn: () => listAssistants(origin),
    staleTime: 10_000,
  });

  const assistants = assistantsQuery.data?.assistants ?? [];

  return (
    <View style={[styles.flex1, { backgroundColor: colors.surface }]}>
      <ScreenTopBar
        title={t.assistants.allTitle}
        onBack={onBack}
        right={
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t.hub.newAssistant}
            onPress={onCreateAssistant}
            style={({ pressed }) => [
              styles.topActionBtn,
              pressed && { opacity: 0.72 },
            ]}
          >
            <PlusIcon size={22} color={colors.onSurface} />
          </Pressable>
        }
      />

      {importing ? <StatusBanner text={t.hub.importingBanner} /> : null}

      <FlatList
        data={assistants}
        keyExtractor={(item) => item.id}
        contentContainerStyle={[
          styles.listContent,
          {
            paddingLeft: 16 + insets.left,
            paddingRight: 16 + insets.right,
          },
        ]}
        renderItem={({ item }) => {
          const active = item.id === selectedAssistantId;
          const metaParts = [t.assistants.topicCount(item.topicCount)];
          if (item.defaultModelId) {
            metaParts.push(item.defaultModelId);
          }
          return (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                onSelectAssistant(item.id);
                onBack();
              }}
              onLongPress={() => onOpenAssistantActions(item)}
              style={({ pressed }) => [
                styles.card,
                {
                  backgroundColor: active
                    ? colors.primaryContainer
                    : colors.surfaceContainerLow,
                  opacity: pressed ? 0.85 : 1,
                },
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
                  style={[
                    styles.name,
                    {
                      color: active
                        ? colors.onPrimaryContainer
                        : colors.onSurface,
                    },
                  ]}
                >
                  {item.name}
                </Text>
                <Text
                  numberOfLines={1}
                  style={[
                    styles.meta,
                    {
                      color: active
                        ? colors.onPrimaryContainer
                        : colors.onSurfaceVariant,
                    },
                  ]}
                >
                  {metaParts.join(" · ")}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={item.name}
                onPress={() => onOpenAssistantActions(item)}
                style={styles.moreBtn}
              >
                <MoreHorizIcon
                  size={20}
                  color={
                    active ? colors.onPrimaryContainer : colors.onSurfaceVariant
                  }
                />
              </Pressable>
            </Pressable>
          );
        }}
      />

      <View
        style={[
          styles.bottomBar,
          {
            paddingLeft: 16 + insets.left,
            paddingRight: 16 + insets.right,
            paddingBottom: 14 + insets.bottom,
            backgroundColor: colors.surface,
            borderTopColor: colors.outlineVariant,
          },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          onPress={onCreateAssistant}
          style={({ pressed }) => [
            styles.createBtn,
            {
              backgroundColor: colors.primary,
              opacity: pressed ? 0.86 : 1,
            },
          ]}
        >
          <PlusIcon size={20} color={colors.onPrimary} />
          <Text style={[styles.createBtnText, { color: colors.onPrimary }]}>
            {t.hub.newAssistant}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex1: {
    flex: 1,
  },
  topActionBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  listContent: {
    paddingTop: 12,
    paddingBottom: 16,
    gap: 10,
  },
  card: {
    borderRadius: 20,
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
  bottomBar: {
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  createBtn: {
    minHeight: 48,
    borderRadius: 999,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  createBtnText: {
    fontSize: 15,
    fontWeight: "600",
  },
});
