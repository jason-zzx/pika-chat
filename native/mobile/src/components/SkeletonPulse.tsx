import { useEffect, useRef } from "react";
import {
  Animated,
  Easing,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { usePikaTheme } from "../theme/PikaThemeProvider";
import { useReduceMotion } from "../theme/useReduceMotion";

/** Pulsing skeleton bar using native-driver opacity (respects system Reduce Motion). */
export function SkeletonPulse({
  style,
}: {
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = usePikaTheme();
  const opacity = useRef(new Animated.Value(1)).current;
  const reduceMotion = useReduceMotion();

  useEffect(() => {
    if (reduceMotion) {
      opacity.setValue(0.75);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 0.42,
          duration: 700,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 1,
          duration: 700,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity, reduceMotion]);

  return (
    <Animated.View
      style={[
        { backgroundColor: colors.surfaceContainerHigh, opacity },
        style,
      ]}
    />
  );
}
