import { RNHostView } from "@expo/ui/jetpack-compose";
import { fillMaxWidth, imePadding } from "@expo/ui/jetpack-compose/modifiers";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  Collapsible,
  CollapsibleChevron,
} from "../../components/Collapsible";
import { ErrorBanner } from "../../components/ErrorBanner";
import { FormField } from "../../components/FormField";
import { ChevronRightIcon, CloseIcon } from "../../components/Icons";
import { ModelPill } from "../../components/ModelPill";
import { PillButton } from "../../components/PillButton";
import { PressableRipple } from "../../components/PressableRipple";
import { ScreenTopBar } from "../../components/ScreenTopBar";
import { useMessages } from "../../i18n";
import {
  createAssistant,
  getModelPreferences,
  listAvailableModels,
  updateAssistant,
  type AssistantPayload,
  type AssistantSummary,
  type ModelPair,
} from "../../lib/api";
import { resolveApiErrorMessage } from "../../lib/api-error-messages";
import {
  buildModelListSheetRequest,
  decodeModelPick,
  findAvailableModel,
} from "../../lib/models";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import { cardSurface, centeredColumnStyle, RADIUS } from "../../theme/tokens";
import { ConfirmDialog } from "../hub/HubSheets";
import { hubKeys } from "../hub/useHubData";
import { ListSheet } from "../sheets/ListSheet";
import { BottomSheet, useSheetLayout } from "../sheets/sheet-layout";

const DEFAULT_EMOJI = "✨";

const EMOJI_GROUPS = [
  {
    key: "general" as const,
    emojis: ["✨", "🤖", "💡", "🎯", "🧠", "⚡", "🔍", "💬", "📌", "🌟"],
  },
  {
    key: "tech" as const,
    emojis: ["💻", "🛠️", "🧪", "📊", "📈", "🗂️", "🔐", "⚙️", "🚀", "🧩"],
  },
  {
    key: "creative" as const,
    emojis: ["✍️", "📚", "🎨", "🎵", "🎬", "📝", "🎓", "🌐", "🗣️", "📖"],
  },
  {
    key: "life" as const,
    emojis: ["🌿", "☕", "🧭", "🏔️", "🌊", "🔥", "🦊", "🐱", "🦉", "🌈"],
  },
];

type FormSnapshot = {
  icon: string;
  name: string;
  systemPrompt: string;
  modelPair: ModelPair | null;
  temperature: string;
  topP: string;
  contextLimit: string;
};

function initialSnapshotFrom(editing?: AssistantSummary): FormSnapshot {
  return {
    icon: editing?.icon || DEFAULT_EMOJI,
    name: editing?.name ?? "",
    systemPrompt: editing?.systemPrompt ?? "",
    modelPair:
      editing?.defaultProviderConfigId && editing?.defaultModelId
        ? {
            providerConfigId: editing.defaultProviderConfigId,
            modelId: editing.defaultModelId,
          }
        : null,
    temperature: editing?.temperature?.toString() ?? "",
    topP: editing?.topP?.toString() ?? "",
    contextLimit: editing?.contextMessageLimit?.toString() ?? "",
  };
}

function parseOptionalNumber(text: string): number | null {
  return text.trim() ? Number(text) : null;
}

function inRange(value: number | null, max: number): boolean {
  return value === null || (value >= 0 && value <= max);
}

type AssistantEditorScreenProps = {
  origin: string;
  userId: string;
  editing?: AssistantSummary;
  onBack: () => void;
  onSaved: (saved: AssistantSummary, isCreate: boolean) => void;
  backGuardRef: React.MutableRefObject<(() => boolean) | null>;
};

export function AssistantEditorScreen({
  origin,
  userId,
  editing,
  onBack,
  onSaved,
  backGuardRef,
}: AssistantEditorScreenProps) {
  const { colors } = usePikaTheme();
  const insets = useSafeAreaInsets();
  const { maxContentHeight } = useSheetLayout();
  const queryClient = useQueryClient();
  const t = useMessages();
  const as = t.assistants;

  const initialRef = useRef<FormSnapshot>(initialSnapshotFrom(editing));
  const [icon, setIcon] = useState(initialRef.current.icon);
  const [name, setName] = useState(initialRef.current.name);
  const [systemPrompt, setSystemPrompt] = useState(
    initialRef.current.systemPrompt,
  );
  const [modelPair, setModelPair] = useState<ModelPair | null>(
    initialRef.current.modelPair,
  );
  const [temperature, setTemperature] = useState(
    initialRef.current.temperature,
  );
  const [topP, setTopP] = useState(initialRef.current.topP);
  const [contextLimit, setContextLimit] = useState(
    initialRef.current.contextLimit,
  );

  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [emojiSheetOpen, setEmojiSheetOpen] = useState(false);
  const [emojiDraft, setEmojiDraft] = useState(initialRef.current.icon);
  const [modelSheetOpen, setModelSheetOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  /** Set once the default model is prefilled or the user picked one. */
  const modelSettledRef = useRef(Boolean(editing));

  const modelsQuery = useQuery({
    queryKey: ["available-models", origin, userId],
    queryFn: () => listAvailableModels(origin),
    staleTime: 30_000,
  });

  const modelPrefsQuery = useQuery({
    queryKey: ["model-preferences", origin, userId],
    queryFn: () => getModelPreferences(origin),
    enabled: !editing,
    staleTime: 30_000,
  });

  // Prefill default chat model in create mode only when it is still available (per model-preferences.md).
  useEffect(() => {
    if (modelSettledRef.current) return;
    if (!modelPrefsQuery.isSuccess || !modelsQuery.isSuccess) return;
    modelSettledRef.current = true;
    const chatDefault = modelPrefsQuery.data.chat;
    if (chatDefault && findAvailableModel(modelsQuery.data, chatDefault)) {
      initialRef.current = { ...initialRef.current, modelPair: chatDefault };
      setModelPair(chatDefault);
    }
  }, [
    modelPrefsQuery.isSuccess,
    modelPrefsQuery.data,
    modelsQuery.isSuccess,
    modelsQuery.data,
  ]);

  const saveMutation = useMutation({
    mutationFn: (payload: AssistantPayload) =>
      editing
        ? updateAssistant(origin, editing.id, payload)
        : createAssistant(origin, payload),
    onSuccess: (saved) => {
      void queryClient.invalidateQueries({
        queryKey: hubKeys.assistants(origin, userId),
      });
      onSaved(saved, !editing);
    },
    onError: (err) => {
      setErrorMsg(resolveApiErrorMessage(err, as.saveFailed));
    },
  });

  const isDirty =
    icon !== initialRef.current.icon ||
    name !== initialRef.current.name ||
    systemPrompt !== initialRef.current.systemPrompt ||
    modelPair?.modelId !== initialRef.current.modelPair?.modelId ||
    modelPair?.providerConfigId !==
      initialRef.current.modelPair?.providerConfigId ||
    temperature !== initialRef.current.temperature ||
    topP !== initialRef.current.topP ||
    contextLimit !== initialRef.current.contextLimit;

  useEffect(() => {
    if (saveMutation.isPending || isDirty) {
      backGuardRef.current = () => {
        setConfirmDiscard(!saveMutation.isPending);
        return true;
      };
    }
    return () => {
      backGuardRef.current = null;
    };
  }, [isDirty, saveMutation.isPending, backGuardRef]);

  const models = modelsQuery.data ?? [];
  const modelIsStale =
    modelPair !== null &&
    modelsQuery.isSuccess &&
    !findAvailableModel(models, modelPair);

  const modelSheetRequest = useMemo(() => {
    if (!modelSheetOpen) return null;
    return buildModelListSheetRequest(models, {
      title: as.defaultModelLabel,
      selected: modelPair,
    });
  }, [modelSheetOpen, models, modelPair, as.defaultModelLabel]);

  function handleSubmit() {
    setErrorMsg(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMsg(as.nameRequired);
      return;
    }

    const parsedTemperature = parseOptionalNumber(temperature);
    const parsedTopP = parseOptionalNumber(topP);
    const invalid = !inRange(parsedTemperature, 2)
      ? as.temperatureInvalid
      : !inRange(parsedTopP, 1)
        ? as.topPInvalid
        : !/^\d*$/.test(contextLimit.trim())
          ? as.contextLimitInvalid
          : null;
    if (invalid) {
      setErrorMsg(invalid);
      setAdvancedOpen(true);
      return;
    }

    saveMutation.mutate({
      name: trimmedName,
      icon,
      systemPrompt: systemPrompt.trim() || null,
      defaultProviderConfigId: modelPair?.providerConfigId ?? null,
      defaultModelId: modelPair?.modelId ?? null,
      temperature: parsedTemperature,
      topP: parsedTopP,
      contextMessageLimit: parseOptionalNumber(contextLimit),
    });
  }

  const hasAdvancedValues =
    temperature.trim().length > 0 ||
    topP.trim().length > 0 ||
    contextLimit.trim().length > 0;
  const cardStyle = cardSurface(colors);

  return (
    <View style={[styles.flex1, { backgroundColor: colors.surface }]}>
      <ScreenTopBar
        title={editing ? as.editTitle : as.createTitle}
        onBack={onBack}
        backLabel={t.common.cancel}
        backIcon={<CloseIcon size={22} color={colors.onSurface} />}
        right={
          <PillButton
            label={t.common.save}
            compact
            pending={saveMutation.isPending}
            onPress={handleSubmit}
          />
        }
      />

      <KeyboardAvoidingView style={styles.flex1} behavior="height">
        <ScrollView
          style={styles.flex1}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.content,
            {
              paddingLeft: 16 + insets.left,
              paddingRight: 16 + insets.right,
              paddingBottom: 32 + insets.bottom,
            },
          ]}
        >
          <View style={[styles.inner, centeredColumnStyle]}>
            {errorMsg ? <ErrorBanner text={errorMsg} /> : null}

            {/* Core Identity Card */}
            <View style={[styles.card, cardStyle]}>
              <PressableRipple
                accessibilityRole="button"
                onPress={() => {
                  setEmojiDraft(icon);
                  setEmojiSheetOpen(true);
                }}
                style={[styles.cardRow, styles.avatarRow]}
              >
                <View
                  style={[
                    styles.avatarCircle,
                    { backgroundColor: colors.primaryContainer },
                  ]}
                >
                  <Text style={styles.avatarEmoji}>{icon}</Text>
                </View>
                <View style={styles.flex1}>
                  <Text
                    style={[styles.fieldTitle, { color: colors.onSurface }]}
                  >
                    {as.avatarLabel}
                  </Text>
                  <Text
                    style={[
                      styles.fieldHint,
                      { color: colors.onSurfaceVariant },
                    ]}
                  >
                    {as.chooseEmoji}
                  </Text>
                </View>
                <ChevronRightIcon size={20} color={colors.onSurfaceVariant} />
              </PressableRipple>

              <FormField
                label={as.nameLabel}
                value={name}
                onChangeText={setName}
                placeholder={as.namePlaceholder}
                maxLength={80}
              />
              <FormField
                label={as.promptLabel}
                value={systemPrompt}
                onChangeText={setSystemPrompt}
                placeholder={as.promptPlaceholder}
                multiline
              />
            </View>

            {/* Default Model Card */}
            <View style={[styles.card, cardStyle]}>
              <PressableRipple
                accessibilityRole="button"
                onPress={() => setModelSheetOpen(true)}
                style={[styles.cardRow, styles.modelRow]}
              >
                <View style={styles.flex1}>
                  <Text
                    style={[styles.fieldTitle, { color: colors.onSurface }]}
                  >
                    {as.defaultModelLabel}
                  </Text>
                  <ModelPill models={models} pair={modelPair} />
                </View>
                <ChevronRightIcon size={20} color={colors.onSurfaceVariant} />
              </PressableRipple>
              {modelIsStale ? (
                <Text style={[styles.staleHint, { color: colors.error }]}>
                  {as.staleModelHint}
                </Text>
              ) : null}
            </View>

            {/* Collapsible Advanced Parameters */}
            <View style={[styles.card, styles.advancedCard, cardStyle]}>
              <PressableRipple
                accessibilityRole="button"
                accessibilityState={{ expanded: advancedOpen }}
                onPress={() => setAdvancedOpen((v) => !v)}
                style={[styles.cardRow, styles.advancedHeader]}
              >
                <Text
                  style={[styles.fieldTitle, { color: colors.onSurface }]}
                >
                  {as.advancedSection}
                </Text>
                <View style={styles.flex1} />
                {hasAdvancedValues ? (
                  <View
                    style={[
                      styles.customBadge,
                      { backgroundColor: colors.primaryContainer },
                    ]}
                  >
                    <Text
                      style={[
                        styles.customBadgeText,
                        { color: colors.onPrimaryContainer },
                      ]}
                    >
                      {as.advancedConfigured}
                    </Text>
                  </View>
                ) : null}
                <CollapsibleChevron
                  open={advancedOpen}
                  size={18}
                  color={colors.onSurfaceVariant}
                />
              </PressableRipple>

              <Collapsible open={advancedOpen}>
                <View style={styles.advancedBody}>
                  <FormField
                    label={as.temperatureLabel}
                    value={temperature}
                    onChangeText={setTemperature}
                    keyboardType="decimal-pad"
                    placeholder="0.7"
                  />
                  <FormField
                    label={as.topPLabel}
                    value={topP}
                    onChangeText={setTopP}
                    keyboardType="decimal-pad"
                    placeholder="1.0"
                  />
                  <FormField
                    label={as.contextLimitLabel}
                    value={contextLimit}
                    onChangeText={setContextLimit}
                    keyboardType="number-pad"
                    placeholder={as.contextLimitPlaceholder}
                  />
                </View>
              </Collapsible>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {/* Emoji Picker Sheet */}
      {emojiSheetOpen ? (
        <BottomSheet onDismiss={() => setEmojiSheetOpen(false)}>
          <RNHostView
            matchContents={{ vertical: true }}
            modifiers={[fillMaxWidth(), imePadding()]}
          >
            <View
              style={[styles.emojiSheetBody, { maxHeight: maxContentHeight }]}
            >
              <Text style={[styles.sheetTitle, { color: colors.onSurface }]}>
                {as.emojiSheetTitle}
              </Text>
              <View style={styles.emojiInputRow}>
                <TextInput
                  value={emojiDraft}
                  onChangeText={setEmojiDraft}
                  maxLength={32}
                  placeholder={as.emojiInputPlaceholder}
                  placeholderTextColor={colors.onSurfaceVariant}
                  style={[
                    styles.emojiInput,
                    {
                      color: colors.onSurface,
                      backgroundColor: colors.surfaceContainerHigh,
                      borderColor: colors.cardBorder,
                    },
                  ]}
                />
                <PillButton
                  label={t.common.confirm}
                  onPress={() => {
                    const next = emojiDraft.trim() || DEFAULT_EMOJI;
                    setIcon(next);
                    setEmojiSheetOpen(false);
                  }}
                />
              </View>
              <ScrollView
                style={{ maxHeight: Math.max(180, maxContentHeight - 120) }}
                contentContainerStyle={styles.emojiScroll}
              >
                {EMOJI_GROUPS.map((group) => (
                  <View key={group.key} style={styles.emojiGroup}>
                    <Text
                      style={[
                        styles.emojiGroupTitle,
                        { color: colors.onSurfaceVariant },
                      ]}
                    >
                      {as.emojiCategories[group.key]}
                    </Text>
                    <View style={styles.emojiGrid}>
                      {group.emojis.map((em) => {
                        const selected = icon === em;
                        return (
                          <PressableRipple
                            key={em}
                            accessibilityRole="button"
                            onPress={() => {
                              setIcon(em);
                              setEmojiSheetOpen(false);
                            }}
                            style={[
                              styles.emojiCell,
                              selected && { backgroundColor: colors.activeWash },
                            ]}
                          >
                            <Text style={styles.emojiCellText}>{em}</Text>
                          </PressableRipple>
                        );
                      })}
                    </View>
                  </View>
                ))}
              </ScrollView>
            </View>
          </RNHostView>
        </BottomSheet>
      ) : null}

      {/* Reusable Native Model Picker Sheet */}
      <ListSheet
        request={modelSheetRequest}
        onResolve={(result) => {
          setModelSheetOpen(false);
          if (!result) return;
          modelSettledRef.current = true;
          setModelPair(decodeModelPick(result.value));
        }}
      />

      {/* Unsaved Changes Confirmation Dialog */}
      {confirmDiscard ? (
        <ConfirmDialog
          title={as.discardTitle}
          message={as.discardMessage}
          cancelLabel={t.common.stay}
          confirmLabel={t.common.discard}
          onCancel={() => setConfirmDiscard(false)}
          onConfirm={() => {
            backGuardRef.current = null;
            setConfirmDiscard(false);
            onBack();
          }}
        />
      ) : null}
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
    gap: 14,
  },
  card: {
    padding: 16,
    gap: 14,
  },
  cardRow: {
    borderRadius: 12,
    overflow: "hidden",
    marginHorizontal: -4,
    paddingHorizontal: 4,
    flexDirection: "row",
    alignItems: "center",
  },
  avatarRow: {
    gap: 14,
    minHeight: 56,
  },
  avatarCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarEmoji: {
    fontSize: 26,
  },
  fieldTitle: {
    fontSize: 15,
    fontWeight: "600",
  },
  fieldHint: {
    fontSize: 13,
    marginTop: 2,
  },
  modelRow: {
    gap: 10,
    minHeight: 52,
  },
  staleHint: {
    fontSize: 12,
    lineHeight: 17,
  },
  advancedHeader: {
    minHeight: 48,
    gap: 8,
  },
  customBadge: {
    borderRadius: RADIUS.pill,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  customBadgeText: {
    fontSize: 11,
    fontWeight: "600",
  },
  // The spacing belongs to the body, so that it opens and closes with it.
  advancedCard: {
    gap: 0,
  },
  advancedBody: {
    gap: 12,
    paddingTop: 18,
  },
  emojiSheetBody: {
    width: "100%",
    paddingHorizontal: 16,
    paddingBottom: 20,
    gap: 12,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: "600",
    paddingHorizontal: 4,
  },
  emojiInputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  emojiInput: {
    flex: 1,
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 15,
  },
  emojiScroll: {
    gap: 12,
    paddingBottom: 8,
  },
  emojiGroup: {
    gap: 6,
  },
  emojiGroupTitle: {
    fontSize: 12,
    fontWeight: "600",
    paddingHorizontal: 4,
  },
  emojiGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
  },
  emojiCell: {
    borderRadius: 12,
    overflow: "hidden",
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  emojiCellText: {
    fontSize: 24,
  },
});
