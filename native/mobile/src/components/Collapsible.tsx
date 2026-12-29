import { useEffect, useState, type ReactNode } from "react";
import {
  Animated,
  Easing,
  StyleSheet,
  useAnimatedValue,
  View,
} from "react-native";

import { useReduceMotion } from "../theme/useReduceMotion";
import { ChevronRightIcon } from "./Icons";

const DURATION_MS = 180;
const EASING = Easing.bezier(0.2, 0, 0, 1);

/** Points right while closed and turns down when `open`. */
export function CollapsibleChevron({
  open,
  size,
  color,
}: {
  open: boolean;
  size: number;
  color: string;
}) {
  const reduceMotion = useReduceMotion();
  const turn = useAnimatedValue(open ? 1 : 0);

  useEffect(() => {
    Animated.timing(turn, {
      toValue: open ? 1 : 0,
      duration: reduceMotion ? 0 : DURATION_MS,
      easing: EASING,
      useNativeDriver: true,
    }).start();
  }, [open, reduceMotion, turn]);

  const rotate = turn.interpolate({
    inputRange: [0, 1],
    outputRange: ["0deg", "90deg"],
  });
  return (
    <Animated.View style={{ transform: [{ rotate }] }}>
      <ChevronRightIcon size={size} color={color} />
    </Animated.View>
  );
}

/** Opens and closes by height. Closed content is not mounted. */
export function Collapsible({
  open,
  children,
}: {
  open: boolean;
  children: ReactNode;
}) {
  const reduceMotion = useReduceMotion();
  const progress = useAnimatedValue(open ? 1 : 0);
  const [contentHeight, setContentHeight] = useState(0);
  const [state, setState] = useState({ open, moving: false });
  if (state.open !== open) setState({ open, moving: true });

  useEffect(() => {
    // The first opening starts once the layout tells how far to open.
    if (!state.moving || contentHeight === 0) return;
    const animation = Animated.timing(progress, {
      toValue: state.open ? 1 : 0,
      duration: reduceMotion ? 0 : DURATION_MS,
      easing: EASING,
      // The native driver cannot animate layout.
      useNativeDriver: false,
    });
    animation.start(({ finished }) => {
      if (finished) setState({ open: state.open, moving: false });
    });
    return () => animation.stop();
  }, [state, contentHeight, reduceMotion, progress]);

  if (!open && !state.moving) return null;
  return (
    <Animated.View
      style={[
        styles.clip,
        { opacity: progress },
        // Only while moving, so that open content can still grow and shrink by itself.
        state.moving && { height: Animated.multiply(progress, contentHeight) },
      ]}
    >
      <View
        onLayout={(e) => setContentHeight(e.nativeEvent.layout.height)}
        style={state.moving && styles.floating}
      >
        {children}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  clip: {
    overflow: "hidden",
  },
  // Out of the flow while moving: Yoga measures 0 for content of a parent with height 0.
  floating: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
  },
});
