import { StyleSheet, Text, View } from "react-native";

import { VendorMark } from "../features/sheets/VendorMarks";
import { useMessages } from "../i18n";
import type { AvailableModel, ModelPair } from "../lib/api";
import { findAvailableModel, resolvedVendorKey } from "../lib/models";
import { usePikaTheme } from "../theme/PikaThemeProvider";

/** The chosen model, or "Auto" when `pair` is empty. */
export function ModelPill({
  models,
  pair,
}: {
  models: readonly AvailableModel[];
  pair: ModelPair | null | undefined;
}) {
  const { colors } = usePikaTheme();
  const t = useMessages();
  const color = pair ? colors.onPrimaryContainer : colors.onSurfaceVariant;
  return (
    <View
      style={[
        styles.pill,
        {
          backgroundColor: pair
            ? colors.primaryContainer
            : colors.surfaceContainerHigh,
        },
      ]}
    >
      {pair ? (
        <VendorMark
          vendorKey={resolvedVendorKey(
            findAvailableModel(models, pair)?.vendorKey ?? null,
            pair.modelId,
          )}
          size={15}
          color={color}
        />
      ) : null}
      <Text numberOfLines={1} style={[styles.text, { color }]}>
        {pair ? pair.modelId : t.common.auto}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    alignSelf: "flex-start",
    marginTop: 4,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    maxWidth: "100%",
  },
  text: {
    fontSize: 12,
    fontWeight: "500",
    flexShrink: 1,
  },
});
