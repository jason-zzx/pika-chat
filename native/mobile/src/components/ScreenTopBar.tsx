import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useMessages } from "../i18n";
import { usePikaTheme } from "../theme/PikaThemeProvider";
import { TOP_BAR_MIN_HEIGHT } from "../theme/tokens";
import { ArrowBackIcon } from "./Icons";
import { PressableRipple } from "./PressableRipple";

type ScreenTopBarProps = {
  /** Without a title the bar has no bottom border (the screen shows its own large title). */
  title?: string;
  subtitle?: string;
  onBack?: () => void;
  backLabel?: string;
  backIcon?: ReactNode;
  right?: ReactNode;
};

export function ScreenTopBar({
  title,
  subtitle,
  onBack,
  backLabel,
  backIcon,
  right,
}: ScreenTopBarProps) {
  const { colors } = usePikaTheme();
  const insets = useSafeAreaInsets();
  const t = useMessages();

  return (
    <View
      style={[
        styles.topBar,
        {
          paddingTop: insets.top + 4,
          paddingBottom: 4,
          paddingLeft: (onBack ? 6 : 16) + insets.left,
          paddingRight: 8 + insets.right,
          minHeight: TOP_BAR_MIN_HEIGHT + insets.top,
          backgroundColor: colors.surface,
          borderBottomWidth: title ? 1 : 0,
          borderBottomColor: colors.topBarBorder,
        },
      ]}
    >
      {onBack ? (
        <PressableRipple
          borderless
          accessibilityRole="button"
          accessibilityLabel={backLabel ?? t.common.back}
          onPress={onBack}
          style={styles.backBtn}
        >
          {backIcon ?? <ArrowBackIcon size={22} color={colors.onSurface} />}
        </PressableRipple>
      ) : null}
      <View style={styles.titleWrap}>
        {title ? (
          <Text
            numberOfLines={1}
            style={[styles.title, { color: colors.onSurface }]}
          >
            {title}
          </Text>
        ) : null}
        {subtitle ? (
          <Text
            numberOfLines={1}
            style={[styles.subtitle, { color: colors.onSurfaceVariant }]}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right ? <View style={styles.rightSlot}>{right}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  backBtn: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  titleWrap: {
    flex: 1,
    justifyContent: "center",
    paddingRight: 8,
  },
  title: {
    fontSize: 17,
    fontWeight: "600",
    lineHeight: 22,
  },
  subtitle: {
    fontSize: 12.5,
    lineHeight: 16,
    marginTop: 1,
  },
  rightSlot: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
  },
});
