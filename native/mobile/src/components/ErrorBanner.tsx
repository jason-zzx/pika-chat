import {
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { usePikaTheme } from "../theme/PikaThemeProvider";

/** Filled box for an error or warning text inside a screen. */
export function ErrorBanner({
  text,
  style,
}: {
  text: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { colors } = usePikaTheme();
  return (
    <View
      style={[styles.box, { backgroundColor: colors.errorContainer }, style]}
    >
      <Text style={[styles.text, { color: colors.onErrorContainer }]}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    borderRadius: 12,
    padding: 12,
  },
  text: {
    fontSize: 13,
    lineHeight: 18,
  },
});
