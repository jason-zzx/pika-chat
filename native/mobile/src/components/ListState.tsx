import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { useMessages } from "../i18n";
import { usePikaTheme } from "../theme/PikaThemeProvider";
import { EmptyStateView } from "./EmptyStateView";
import { RefreshIcon, WarningIcon } from "./Icons";
import { PillButton } from "./PillButton";
import { SkeletonPulse } from "./SkeletonPulse";

/** Centered loading, error-with-retry, or empty placeholder for a query. */
export function ListState({
  isPending,
  isError,
  errorText,
  emptyText,
  emptyIcon,
  onRetry,
}: {
  isPending: boolean;
  isError: boolean;
  errorText: string;
  emptyText?: string;
  emptyIcon?: ReactNode;
  onRetry: () => void;
}) {
  const { colors } = usePikaTheme();
  const t = useMessages();

  if (isPending) {
    return (
      <View style={styles.skeletonList}>
        {[0, 1, 2].map((idx) => (
          <View key={idx} style={styles.skeletonRow}>
            <SkeletonPulse
              style={[
                styles.skeletonTitle,
                { width: idx === 1 ? "54%" : "72%" },
              ]}
            />
            <SkeletonPulse style={styles.skeletonSub} />
          </View>
        ))}
      </View>
    );
  }

  if (isError) {
    return (
      <EmptyStateView
        tone="error"
        icon={<WarningIcon size={24} color={colors.onErrorContainer} />}
        title={errorText}
        action={
          <PillButton
            label={t.common.retry}
            icon={RefreshIcon}
            onPress={onRetry}
          />
        }
      />
    );
  }

  return <EmptyStateView icon={emptyIcon} title={emptyText ?? ""} />;
}

const styles = StyleSheet.create({
  skeletonList: {
    paddingVertical: 16,
    gap: 14,
  },
  skeletonRow: {
    gap: 8,
    paddingHorizontal: 4,
  },
  skeletonTitle: {
    height: 15,
    borderRadius: 8,
  },
  skeletonSub: {
    width: "40%",
    height: 12,
    borderRadius: 6,
  },
});
