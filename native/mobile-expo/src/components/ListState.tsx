import { ActivityIndicator, StyleSheet, Text, View } from "react-native";

import { useMessages } from "../i18n";
import { usePikaTheme } from "../theme/PikaThemeProvider";
import { RefreshIcon } from "./Icons";
import { PillButton } from "./PillButton";

/** Centered loading, error-with-retry, or empty placeholder for a query. */
export function ListState({
  isPending,
  isError,
  errorText,
  emptyText,
  onRetry,
}: {
  isPending: boolean;
  isError: boolean;
  errorText: string;
  emptyText?: string;
  onRetry: () => void;
}) {
  const { colors } = usePikaTheme();
  const t = useMessages();
  return (
    <View style={styles.box}>
      {isPending ? (
        <ActivityIndicator size="small" color={colors.primary} />
      ) : (
        <Text
          style={[
            styles.text,
            { color: isError ? colors.error : colors.onSurfaceVariant },
          ]}
        >
          {isError ? errorText : emptyText}
        </Text>
      )}
      {isError && !isPending ? (
        <PillButton
          label={t.common.retry}
          icon={RefreshIcon}
          onPress={onRetry}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    paddingVertical: 56,
    alignItems: "center",
    gap: 14,
  },
  text: {
    fontSize: 14,
    textAlign: "center",
  },
});
