import type { ViewStyle } from "react-native";

import type { PikaColorTokens } from "./PikaThemeProvider";

export const RADIUS = {
  md: 14,
  lg: 18,
  dialog: 28,
  pill: 999,
} as const;

/** Shared baseline height aligned across WorkspaceHub top bar, ScreenTopBar, and Web InsetHeader. */
export const TOP_BAR_MIN_HEIGHT = 60;

export const MOTION = {
  overlayEnterMs: 240,
  overlayExitMs: 180,
  reduceMotionMs: 100,
  chromeFadeMs: 200,
} as const;

/** Unified 1dp-bordered card style shared by all native screens (matches Web embed 1px card border). */
export function cardSurface(colors: PikaColorTokens): ViewStyle {
  return {
    backgroundColor: colors.surfaceContainerLow,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: colors.cardBorder,
  };
}

/** Maximum readable column width on landscape phones, foldables, and tablets. */
export const centeredColumnStyle: ViewStyle = {
  width: "100%",
  maxWidth: 640,
  alignSelf: "center",
};
