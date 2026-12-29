import { Host, ModalBottomSheet } from "@expo/ui/jetpack-compose";
import { padding } from "@expo/ui/jetpack-compose/modifiers";
import type { ReactNode } from "react";
import {
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CloseIcon, SearchIcon } from "../../components/Icons";
import { PressableRipple } from "../../components/PressableRipple";
import { useMessages } from "../../i18n";
import { usePikaTheme } from "../../theme/PikaThemeProvider";

/**
 * Shared top clearance, content height budget, and window insets for all
 * `ModalBottomSheet`s so sheets never cover the entire screen (~78% max in
 * portrait, ~82% in landscape) and always leave tappable scrim above the sheet.
 *
 * `contentWindowInsets` must zero `top` alongside `padding(0, topClearance, 0, 0)`:
 * Material 3's default `modalWindowInsets` includes `statusBars.top` and relies on
 * `SheetWindowInsets(sheetState.offset)` to consume it. Because top padding caps
 * the sheet layout box below the status bar, a full-cap sheet sits at `offset == 0`,
 * which would otherwise leak `statusBars.top` above `DragHandle` and re-layout on
 * every frame while dismissing.
 */
export function useSheetLayout() {
  const { height, width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const ratio = height >= width ? 0.22 : 0.18;
  const topClearance = Math.max(Math.round(height * ratio), insets.top + 32);
  const maxContentHeight = Math.max(
    180,
    height - topClearance - insets.bottom - 52,
  );
  const contentWindowInsets = {
    top: 0,
    start: insets.left,
    end: insets.right,
    bottom: insets.bottom,
  };
  return { topClearance, maxContentHeight, contentWindowInsets };
}

export function BottomSheet({
  onDismiss,
  children,
}: {
  onDismiss: () => void;
  children: ReactNode;
}) {
  const theme = usePikaTheme();
  const { topClearance, contentWindowInsets } = useSheetLayout();
  return (
    <Host
      matchContents
      colorScheme={theme.resolvedScheme}
      colorOverrides={theme.colorOverrides}
    >
      <ModalBottomSheet
        skipPartiallyExpanded
        containerColor={theme.colors.sheetBg}
        contentColor={theme.colors.onSurface}
        modifiers={[padding(0, topClearance, 0, 0)]}
        contentWindowInsets={contentWindowInsets}
        onDismissRequest={onDismiss}
      >
        {children}
      </ModalBottomSheet>
    </Host>
  );
}

export function SheetSearchBar({
  value,
  placeholder,
  onChangeText,
  marginHorizontal = 0,
}: {
  value: string;
  placeholder: string;
  onChangeText: (next: string) => void;
  marginHorizontal?: number;
}) {
  const { colors } = usePikaTheme();
  const t = useMessages();
  return (
    <View
      style={[
        styles.searchWrap,
        {
          marginHorizontal,
          backgroundColor: colors.surfaceContainerHigh,
        },
      ]}
    >
      <SearchIcon size={18} color={colors.onSurfaceVariant} />
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.onSurfaceVariant}
        autoCapitalize="none"
        autoCorrect={false}
        style={[styles.searchInput, { color: colors.onSurface }]}
      />
      {value.length > 0 ? (
        <PressableRipple
          borderless
          accessibilityRole="button"
          accessibilityLabel={t.sheets.clearSearch}
          onPress={() => onChangeText("")}
          style={styles.clearBtn}
        >
          <CloseIcon size={16} color={colors.onSurfaceVariant} />
        </PressableRipple>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  searchWrap: {
    minHeight: 48,
    marginBottom: 8,
    borderRadius: 999,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 8,
  },
  clearBtn: {
    width: 48,
    height: 48,
    marginRight: -10,
    alignItems: "center",
    justifyContent: "center",
  },
});
