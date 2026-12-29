import { useId } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

type GradientDirection =
  | "left-to-right"
  | "top-to-bottom"
  | "bottom-to-top";

const COORDS: Record<
  GradientDirection,
  { x1: string; y1: string; x2: string; y2: string }
> = {
  "left-to-right": { x1: "0%", y1: "0%", x2: "100%", y2: "0%" },
  "top-to-bottom": { x1: "0%", y1: "0%", x2: "0%", y2: "100%" },
  "bottom-to-top": { x1: "0%", y1: "100%", x2: "0%", y2: "0%" },
};

/** Fades from transparent to `color` along `direction`. */
export function GradientFade({
  color,
  direction,
  opacity = 1,
  style,
}: {
  color: string;
  direction: GradientDirection;
  opacity?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const id = useId();
  const c = COORDS[direction];
  return (
    <View pointerEvents="none" style={style}>
      <Svg width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={id} x1={c.x1} y1={c.y1} x2={c.x2} y2={c.y2}>
            <Stop offset="0%" stopColor={color} stopOpacity={0} />
            <Stop offset="100%" stopColor={color} stopOpacity={opacity} />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}
