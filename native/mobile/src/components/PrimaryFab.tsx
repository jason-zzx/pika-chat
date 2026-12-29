import { useRef, useState } from "react";
import {
  StyleSheet,
  Text,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";

import { hexWithAlpha } from "../theme/dynamic-tokens";
import { usePikaTheme } from "../theme/PikaThemeProvider";
import { RADIUS } from "../theme/tokens";
import { PlusIcon } from "./Icons";
import { PressableRipple } from "./PressableRipple";

/** Collapses the FAB to its icon while the list below it scrolls down. */
export function useFabCollapse() {
  const [expanded, setExpanded] = useState(true);
  const lastScrollYRef = useRef(0);

  function onScroll(e: NativeSyntheticEvent<NativeScrollEvent>) {
    const y = e.nativeEvent.contentOffset.y;
    if (y <= 16) {
      setExpanded(true);
    } else if (y > lastScrollYRef.current + 12) {
      setExpanded(false);
    } else if (y < lastScrollYRef.current - 12) {
      setExpanded(true);
    }
    lastScrollYRef.current = y;
  }

  return { expanded, onScroll };
}

/** Full-pill primary FAB (pure circle when collapsed on scroll, full capsule when expanded). */
export function PrimaryFab({
  label,
  expanded,
  onPress,
}: {
  label: string;
  expanded: boolean;
  onPress: () => void;
}) {
  const { colors } = usePikaTheme();
  return (
    <PressableRipple
      accessibilityRole="button"
      accessibilityLabel={label}
      rippleColor={hexWithAlpha(colors.onPrimary, 0.22)}
      onPress={onPress}
      style={[
        styles.button,
        expanded && styles.expandedButton,
        { backgroundColor: colors.primary },
      ]}
    >
      <PlusIcon size={21} color={colors.onPrimary} />
      {expanded ? (
        <Text
          numberOfLines={1}
          style={[styles.label, { color: colors.onPrimary }]}
        >
          {label}
        </Text>
      ) : null}
    </PressableRipple>
  );
}

const styles = StyleSheet.create({
  button: {
    borderRadius: RADIUS.pill,
    overflow: "hidden",
    elevation: 4,
    minHeight: 52,
    minWidth: 52,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  expandedButton: {
    paddingLeft: 16,
    paddingRight: 20,
    paddingVertical: 10,
    gap: 8,
  },
  label: {
    fontSize: 15,
    fontWeight: "600",
  },
});
