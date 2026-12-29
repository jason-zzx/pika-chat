import type { ReactNode } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { usePikaTheme } from "../theme/PikaThemeProvider";
import { RADIUS } from "../theme/tokens";
import { PressableRipple } from "./PressableRipple";

type PillButtonVariant = "filled" | "tonal" | "outlined" | "text";

type PillButtonProps = {
  label: string;
  onPress: () => void;
  variant?: PillButtonVariant;
  /** Compact 40dp visual height with 4dp vertical hitSlop (48dp touch area). */
  compact?: boolean;
  /** Fill color when `filled`, otherwise the border and text color. */
  color?: string;
  icon?: (props: { size: number; color: string }) => ReactNode;
  pending?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
};

export function PillButton({
  label,
  onPress,
  variant = "filled",
  compact = false,
  color,
  icon,
  pending = false,
  disabled = pending,
  style,
}: PillButtonProps) {
  const { colors } = usePikaTheme();

  const backgroundColor =
    variant === "filled"
      ? (color ?? colors.primary)
      : variant === "tonal"
        ? colors.surfaceContainerHigh
        : "transparent";

  const foreground =
    variant === "filled" ? colors.onPrimary : (color ?? colors.onSurface);

  return (
    <PressableRipple
      accessibilityRole="button"
      disabled={disabled}
      hitSlop={compact ? { top: 4, bottom: 4 } : undefined}
      onPress={onPress}
      style={[
        styles.button,
        compact && styles.compactButton,
        {
          backgroundColor,
          borderWidth: variant === "outlined" ? 1 : 0,
          borderColor: color ?? colors.outline,
          opacity: disabled ? 0.52 : 1,
        },
        style,
      ]}
    >
      {pending ? <ActivityIndicator size="small" color={foreground} /> : null}
      {icon?.({ size: compact ? 15 : 17, color: foreground })}
      <Text
        numberOfLines={1}
        style={[
          styles.label,
          compact && styles.compactLabel,
          { color: foreground },
        ]}
      >
        {label}
      </Text>
    </PressableRipple>
  );
}

const styles = StyleSheet.create({
  // The clip sits on the button itself: a clipping parent would cut off its hitSlop.
  button: {
    minHeight: 48,
    borderRadius: RADIUS.pill,
    overflow: "hidden",
    paddingHorizontal: 18,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  compactButton: {
    minHeight: 40,
    paddingHorizontal: 14,
    paddingVertical: 6,
    gap: 6,
  },
  label: {
    fontSize: 14,
    fontWeight: "600",
  },
  compactLabel: {
    fontSize: 13,
  },
});
