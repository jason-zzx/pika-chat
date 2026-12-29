import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  ToastAndroid,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ChevronRightIcon } from "../../components/Icons";
import { ListState } from "../../components/ListState";
import { ModelPill } from "../../components/ModelPill";
import { PillButton } from "../../components/PillButton";
import { PressableRipple } from "../../components/PressableRipple";
import { ScreenTopBar } from "../../components/ScreenTopBar";
import { useMessages } from "../../i18n";
import {
  getModelPreferences,
  listAvailableModels,
  updateModelPreferences,
  type ModelPreferencePurpose,
  type ModelPreferences,
} from "../../lib/api";
import { resolveApiErrorMessage } from "../../lib/api-error-messages";
import {
  buildModelListSheetRequest,
  decodeModelPick,
} from "../../lib/models";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import { cardSurface, centeredColumnStyle } from "../../theme/tokens";
import { ListSheet } from "../sheets/ListSheet";

const SLOTS: readonly ModelPreferencePurpose[] = [
  "chat",
  "title",
  "compression",
  "translation",
];

type SettingsModelsScreenProps = {
  origin: string;
  userId: string;
  onBack: () => void;
  onInvalidateChat: (domains: MobileInvalidateDomain[]) => void;
};

export function SettingsModelsScreen({
  origin,
  userId,
  onBack,
  onInvalidateChat,
}: SettingsModelsScreenProps) {
  const { colors } = usePikaTheme();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const t = useMessages();
  const ms = t.settings.modelsScreen;

  const [activeSlot, setActiveSlot] = useState<ModelPreferencePurpose | null>(
    null,
  );

  const modelsQuery = useQuery({
    queryKey: ["available-models", origin, userId],
    queryFn: () => listAvailableModels(origin),
    staleTime: 30_000,
  });

  const prefsQuery = useQuery({
    queryKey: ["model-preferences", origin, userId],
    queryFn: () => getModelPreferences(origin),
    staleTime: 30_000,
  });

  const saveMutation = useMutation({
    mutationFn: (next: ModelPreferences) =>
      updateModelPreferences(origin, next),
    onSuccess: (saved) => {
      queryClient.setQueryData(["model-preferences", origin, userId], saved);
      onInvalidateChat(["preferences"]);
    },
    onError: (err) => {
      ToastAndroid.show(
        resolveApiErrorMessage(err, ms.saveFailed),
        ToastAndroid.SHORT,
      );
    },
  });

  const models = modelsQuery.data ?? [];
  const prefs = prefsQuery.data ?? {};
  // Per model-preferences.md: lock all pickers and reset while saving.
  const locked = saveMutation.isPending;

  const slotCopy: Record<
    ModelPreferencePurpose,
    { title: string; desc: string }
  > = {
    chat: { title: ms.chatTitle, desc: ms.chatDesc },
    title: { title: ms.titleTitle, desc: ms.titleDesc },
    compression: { title: ms.compressionTitle, desc: ms.compressionDesc },
    translation: { title: ms.translationTitle, desc: ms.translationDesc },
  };

  const pickerRequest = useMemo(() => {
    if (!activeSlot) return null;
    return buildModelListSheetRequest(models, {
      title: slotCopy[activeSlot].title,
      selected: prefs[activeSlot] ?? null,
    });
  }, [activeSlot, models, prefs, t]);

  const hasAnySet = SLOTS.some((slot) => Boolean(prefs[slot]));
  const cardStyle = cardSurface(colors);

  return (
    <View style={[styles.flex1, { backgroundColor: colors.surface }]}>
      <ScreenTopBar title={t.settings.models} onBack={onBack} />
      <ScrollView
        style={styles.flex1}
        contentContainerStyle={[
          styles.content,
          {
            paddingLeft: 16 + insets.left,
            paddingRight: 16 + insets.right,
            paddingBottom: 28 + insets.bottom,
          },
        ]}
      >
        <View style={[styles.inner, centeredColumnStyle]}>
          <Text style={[styles.desc, { color: colors.onSurfaceVariant }]}>
            {ms.description}
          </Text>

          {!prefsQuery.isSuccess || !modelsQuery.isSuccess ? (
            <ListState
              isPending={prefsQuery.isPending || modelsQuery.isPending}
              isError={prefsQuery.isError || modelsQuery.isError}
              errorText={ms.loadFailed}
              onRetry={() => {
                void prefsQuery.refetch();
                void modelsQuery.refetch();
              }}
            />
          ) : (
            <>
              <View style={[styles.card, cardStyle]}>
                {SLOTS.map((slot, idx) => (
                  <View key={slot}>
                    {idx > 0 ? (
                      <View
                        style={[
                          styles.divider,
                          { backgroundColor: colors.outlineVariant },
                        ]}
                      />
                    ) : null}
                    <PressableRipple
                      accessibilityRole="button"
                      disabled={locked}
                      onPress={() => setActiveSlot(slot)}
                      style={[styles.slotRow, locked && { opacity: 0.55 }]}
                    >
                      <View style={styles.slotTextCol}>
                        <Text
                          style={[
                            styles.slotTitle,
                            { color: colors.onSurface },
                          ]}
                        >
                          {slotCopy[slot].title}
                        </Text>
                        <Text
                          style={[
                            styles.slotDesc,
                            { color: colors.onSurfaceVariant },
                          ]}
                        >
                          {slotCopy[slot].desc}
                        </Text>
                        <ModelPill models={models} pair={prefs[slot]} />
                      </View>
                      <ChevronRightIcon
                        size={20}
                        color={colors.onSurfaceVariant}
                      />
                    </PressableRipple>
                  </View>
                ))}
              </View>

              <PillButton
                label={ms.resetAll}
                variant="outlined"
                pending={saveMutation.isPending}
                disabled={locked || !hasAnySet}
                onPress={() => saveMutation.mutate({})}
              />
            </>
          )}
        </View>
      </ScrollView>

      <ListSheet
        request={pickerRequest}
        onResolve={(result) => {
          const slot = activeSlot;
          setActiveSlot(null);
          if (!slot || !result) return;
          saveMutation.mutate({
            ...prefs,
            [slot]: decodeModelPick(result.value),
          });
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex1: {
    flex: 1,
  },
  content: {
    paddingTop: 12,
  },
  inner: {
    gap: 16,
  },
  desc: {
    fontSize: 13,
    lineHeight: 19,
    paddingHorizontal: 4,
  },
  card: {
    overflow: "hidden",
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 16,
    opacity: 0.5,
  },
  slotRow: {
    minHeight: 76,
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  slotTextCol: {
    flex: 1,
    gap: 4,
  },
  slotTitle: {
    fontSize: 15,
    fontWeight: "600",
  },
  slotDesc: {
    fontSize: 13,
    lineHeight: 18,
  },
});
