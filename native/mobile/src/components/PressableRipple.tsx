import { Pressable, type PressableProps } from "react-native";

import { usePikaTheme } from "../theme/PikaThemeProvider";

type PressableRippleProps = PressableProps & {
  borderless?: boolean;
  rippleColor?: string;
};

/** Android Material ripple wrapper around `Pressable` (replaces iOS-style opacity fade). */
export function PressableRipple({
  borderless = false,
  rippleColor,
  disabled,
  ...props
}: PressableRippleProps) {
  const { colors } = usePikaTheme();
  return (
    <Pressable
      disabled={disabled}
      android_ripple={
        disabled
          ? undefined
          : {
              color: rippleColor ?? colors.rippleColor,
              borderless,
              foreground: !borderless,
            }
      }
      {...props}
    />
  );
}
