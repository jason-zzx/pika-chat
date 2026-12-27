import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { usePikaTheme } from "../theme/PikaThemeProvider";

type PillButtonProps = {
  label: string;
  onPress: () => void;
  outlined?: boolean;
  /** Fill color, or border and text color when `outlined`. */
  color?: string;
  icon?: (props: { size: number; color: string }) => ReactNode;
  pending?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
};

export function PillButton({
  label,
  onPress,
  outlined = false,
  color,
  icon,
  pending = false,
  disabled = pending,
  style,
}: PillButtonProps) {
  const { colors } = usePikaTheme();
  const foreground = outlined ? (color ?? colors.onSurface) : colors.onPrimary;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        outlined
          ? { borderWidth: 1, borderColor: color ?? colors.outline }
          : { backgroundColor: color ?? colors.primary },
        { opacity: disabled ? 0.55 : pressed ? 0.8 : 1 },
        style,
      ]}
    >
      {pending ? <ActivityIndicator size="small" color={foreground} /> : null}
      {icon?.({ size: 16, color: foreground })}
      <Text style={[styles.label, { color: foreground }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 48,
    borderRadius: 999,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  label: {
    fontSize: 14,
    fontWeight: "600",
  },
});
