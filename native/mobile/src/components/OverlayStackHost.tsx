import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  Animated,
  Easing,
  Keyboard,
  StyleSheet,
  useAnimatedValue,
} from "react-native";

import { usePikaTheme } from "../theme/PikaThemeProvider";
import { MOTION } from "../theme/tokens";
import { useReduceMotion } from "../theme/useReduceMotion";

type Layer<T> = { item: T; exiting: boolean };

type OverlayStackHostProps<T extends { id: number }> = {
  /** Bottom to top. Ids must grow, so a closing screen keeps its place below a newer one. */
  items: readonly T[];
  /** Increment to drop active and exiting overlays immediately without exit animations. */
  clearToken: number;
  renderItem: (item: T) => ReactNode;
  /** The screen below the first overlay. */
  children: ReactNode;
};

// Decelerates both ways: a curve that starts slowly makes Back feel like dropped frames.
const EASING = Easing.bezier(0.2, 0, 0, 1);

/**
 * Renders an overlay stack with M3 shared-axis enter/exit transitions, underlay
 * parallax + dim scrim, Reduce Motion fallback, and safe immediate clear.
 *
 * Every layer is positioned absolutely: the Compose `Host` of an open sheet is a
 * sibling that takes part in layout, and would otherwise push the screens up.
 */
export function OverlayStackHost<T extends { id: number }>({
  items,
  clearToken,
  renderItem,
  children,
}: OverlayStackHostProps<T>) {
  const reduceMotion = useReduceMotion();
  const [layers, setLayers] = useState<Layer<T>[]>([]);
  const [source, setSource] = useState<{
    items: readonly T[];
    clearToken: number;
  }>({ items: [], clearToken });

  // Adjusted while rendering, not in an effect: a closed screen has to become its own
  // exiting layer in the same commit, or React unmounts it and mounts a new instance.
  if (source.items !== items || source.clearToken !== clearToken) {
    const closed = (source.clearToken === clearToken ? layers : []).filter(
      (layer) => !items.some((item) => item.id === layer.item.id),
    );
    setSource({ items, clearToken });
    setLayers(
      [
        ...closed.filter((layer) => layer.exiting),
        // Of the screens closed together, only the top one was visible.
        ...closed
          .filter((layer) => !layer.exiting)
          .slice(-1)
          .map(({ item }) => ({ item, exiting: true })),
        ...items.map((item) => ({ item, exiting: false })),
      ].sort((a, b) => a.item.id - b.item.id),
    );
  }

  const removeLayer = useCallback((id: number) => {
    setLayers((current) => current.filter((layer) => layer.item.id !== id));
  }, []);

  return (
    <>
      <Underlay covered={items.length > 0} reduceMotion={reduceMotion}>
        {children}
      </Underlay>
      {layers.map(({ item, exiting }) => (
        <OverlayLayer
          key={item.id}
          id={item.id}
          exiting={exiting}
          covered={items.some((other) => other.id > item.id)}
          reduceMotion={reduceMotion}
          onExited={removeLayer}
        >
          {renderItem(item)}
        </OverlayLayer>
      ))}
    </>
  );
}

function OverlayLayer({
  id,
  exiting,
  covered,
  reduceMotion,
  onExited,
  children,
}: {
  id: number;
  exiting: boolean;
  covered: boolean;
  reduceMotion: boolean;
  onExited: (id: number) => void;
  children: ReactNode;
}) {
  const { colors } = usePikaTheme();
  const handleHidden = useCallback(() => onExited(id), [onExited, id]);
  const progress = useTransition(!exiting, reduceMotion, handleHidden);
  const slide = useMemo(
    () => ({
      transform: [
        {
          translateX: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [48, 0],
          }),
        },
      ],
    }),
    [progress],
  );

  useEffect(() => {
    if (exiting) Keyboard.dismiss();
  }, [exiting]);

  return (
    <Animated.View
      // Fades the screen as one image; without it an embedded WebView ignores the opacity.
      needsOffscreenAlphaCompositing
      pointerEvents={exiting ? "none" : "auto"}
      style={[
        StyleSheet.absoluteFill,
        { backgroundColor: colors.surface, opacity: progress },
        reduceMotion ? null : slide,
      ]}
    >
      <Underlay covered={covered} reduceMotion={reduceMotion}>
        {children}
      </Underlay>
    </Animated.View>
  );
}

/**
 * Moves left, shrinks and dims its screen while another one covers it.
 *
 * The animated style stays attached and always runs back to 0. Taking it away while the
 * native value is not 0 leaves the view shifted until the app restarts.
 */
function Underlay({
  covered,
  reduceMotion,
  children,
}: {
  covered: boolean;
  reduceMotion: boolean;
  children: ReactNode;
}) {
  const depth = useTransition(covered, reduceMotion);
  const recede = useMemo(
    () => ({
      transform: [
        {
          translateX: depth.interpolate({
            inputRange: [0, 1],
            outputRange: [0, reduceMotion ? 0 : -16],
          }),
        },
        {
          scale: depth.interpolate({
            inputRange: [0, 1],
            outputRange: [1, reduceMotion ? 1 : 0.98],
          }),
        },
      ],
    }),
    [depth, reduceMotion],
  );
  const dim = useMemo(
    () => ({
      opacity: depth.interpolate({
        inputRange: [0, 1],
        outputRange: [0, 0.22],
      }),
    }),
    [depth],
  );

  return (
    <>
      <Animated.View style={[StyleSheet.absoluteFill, recede]}>
        {children}
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, styles.scrim, dim]}
      />
    </>
  );
}

/** An animated value that runs to 1 while `on` and back to 0 otherwise. */
function useTransition(
  on: boolean,
  reduceMotion: boolean,
  onHidden?: () => void,
): Animated.Value {
  const progress = useAnimatedValue(0);

  useLayoutEffect(() => {
    const animation = Animated.timing(progress, {
      toValue: on ? 1 : 0,
      duration: reduceMotion
        ? MOTION.reduceMotionMs
        : on
          ? MOTION.overlayEnterMs
          : MOTION.overlayExitMs,
      easing: EASING,
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished && !on) onHidden?.();
    });
    return () => animation.stop();
  }, [progress, on, reduceMotion, onHidden]);

  return progress;
}

const styles = StyleSheet.create({
  scrim: {
    backgroundColor: "#000000",
  },
});
