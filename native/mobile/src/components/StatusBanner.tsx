import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { usePikaTheme } from "../theme/PikaThemeProvider";

/** Full-width strip for work running in the background of a screen. */
export function StatusBanner({ text }: { text: string }) {
  const { colors } = usePikaTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.banner,
        {
          backgroundColor: colors.primaryContainer,
          paddingLeft: 16 + insets.left,
          paddingRight: 16 + insets.right,
        },
      ]}
    >
      <ActivityIndicator size="small" color={colors.onPrimaryContainer} />
      <Text style={[styles.text, { color: colors.onPrimaryContainer }]}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  text: {
    fontSize: 13,
    fontWeight: "600",
  },
});
