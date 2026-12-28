import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useMessages } from "../i18n";
import { usePikaTheme } from "../theme/PikaThemeProvider";
import { ArrowBackIcon } from "./Icons";

type ScreenTopBarProps = {
  title: string;
  subtitle?: string;
  onBack: () => void;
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
          paddingTop: insets.top,
          paddingLeft: 6 + insets.left,
          paddingRight: 8 + insets.right,
          height: 60 + insets.top,
          backgroundColor: colors.surfaceContainer,
          borderBottomColor: colors.outlineVariant,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={backLabel ?? t.common.back}
        onPress={onBack}
        style={({ pressed }) => [styles.backBtn, pressed && { opacity: 0.72 }]}
      >
        {backIcon ?? <ArrowBackIcon size={22} color={colors.onSurface} />}
      </Pressable>
      <View style={styles.titleWrap}>
        <Text
          numberOfLines={1}
          style={[styles.title, { color: colors.onSurface }]}
        >
          {title}
        </Text>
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
    borderBottomWidth: StyleSheet.hairlineWidth,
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
    fontSize: 18,
    fontWeight: "600",
  },
  subtitle: {
    fontSize: 12,
    marginTop: 1,
  },
  rightSlot: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 0,
  },
});
