import { useEffect, useRef } from "react";
import { Animated, Easing, Pressable, StyleSheet } from "react-native";

import { usePikaTheme } from "../theme/PikaThemeProvider";
import { useReduceMotion } from "../theme/useReduceMotion";

type M3SwitchProps = {
  value: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  onValueChange: (next: boolean) => void;
};

/** Material 3 toggle switch for RN virtualized lists (replaces Holo-style RN Switch). */
export function M3Switch({
  value,
  disabled = false,
  accessibilityLabel,
  onValueChange,
}: M3SwitchProps) {
  const { colors } = usePikaTheme();
  // Not `outline`: the presets map it to the faint web border, which hides an off switch.
  const offColor = colors.onSurfaceVariant;
  const reduceMotion = useReduceMotion();
  const anim = useRef(new Animated.Value(value ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(anim, {
      toValue: value ? 1 : 0,
      duration: reduceMotion ? 0 : 160,
      easing: Easing.bezier(0.2, 0, 0, 1),
      useNativeDriver: true,
    }).start();
  }, [value, anim, reduceMotion]);

  const translateX = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [2, 20],
  });
  const scale = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.68, 1],
  });

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked: value, disabled }}
      hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
      disabled={disabled}
      onPress={() => onValueChange(!value)}
      style={[
        styles.track,
        {
          backgroundColor: value
            ? colors.primary
            : colors.surfaceContainerHigh,
          borderColor: value ? colors.primary : offColor,
          opacity: disabled ? 0.5 : 1,
        },
      ]}
    >
      <Animated.View
        style={[
          styles.thumb,
          {
            backgroundColor: value ? colors.onPrimary : offColor,
            transform: [{ translateX }, { scale }],
          },
        ]}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  track: {
    width: 52,
    height: 32,
    borderRadius: 16,
    borderWidth: 2,
    justifyContent: "center",
    paddingHorizontal: 2,
  },
  thumb: {
    width: 24,
    height: 24,
    borderRadius: 12,
  },
});
