import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";

import { usePikaTheme } from "../theme/PikaThemeProvider";
import { RADIUS } from "../theme/tokens";

type EmptyStateViewProps = {
  icon?: ReactNode;
  title: string;
  description?: string;
  tone?: "default" | "error";
  action?: ReactNode;
};

/** Centered empty/error state with soft icon badge, title, optional body, and CTA slot. */
export function EmptyStateView({
  icon,
  title,
  description,
  tone = "default",
  action,
}: EmptyStateViewProps) {
  const { colors } = usePikaTheme();
  const isError = tone === "error";

  return (
    <View style={styles.box}>
      {icon ? (
        <View
          style={[
            styles.badge,
            {
              backgroundColor: isError
                ? colors.errorContainer
                : colors.surfaceContainerHigh,
            },
          ]}
        >
          {icon}
        </View>
      ) : null}
      <Text
        style={[
          styles.title,
          { color: isError ? colors.onErrorContainer : colors.onSurface },
        ]}
      >
        {title}
      </Text>
      {description ? (
        <Text
          style={[styles.description, { color: colors.onSurfaceVariant }]}
        >
          {description}
        </Text>
      ) : null}
      {action ? <View style={styles.actionWrap}>{action}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    paddingVertical: 56,
    paddingHorizontal: 28,
    alignItems: "center",
    gap: 10,
  },
  badge: {
    width: 56,
    height: 56,
    borderRadius: RADIUS.lg,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
  },
  title: {
    fontSize: 15,
    fontWeight: "600",
    textAlign: "center",
    lineHeight: 21,
  },
  description: {
    fontSize: 13.5,
    textAlign: "center",
    lineHeight: 20,
    maxWidth: 280,
  },
  actionWrap: {
    marginTop: 6,
  },
});
