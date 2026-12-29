import { useState } from "react";
import {
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";

import { useMessages } from "../i18n";
import { usePikaTheme } from "../theme/PikaThemeProvider";
import { EyeIcon, EyeOffIcon } from "./Icons";
import { PressableRipple } from "./PressableRipple";

type FormFieldProps = Omit<
  TextInputProps,
  "onFocus" | "onBlur" | "secureTextEntry"
> & {
  label?: string;
  errorText?: string | null;
  secureToggle?: boolean;
};

/** Unified M3 text input with primary focus border, error border, and optional password reveal. */
export function FormField({
  label,
  errorText,
  secureToggle = false,
  multiline,
  style,
  ...inputProps
}: FormFieldProps) {
  const { colors } = usePikaTheme();
  const ac = useMessages().settings.accountScreen;
  const [focused, setFocused] = useState(false);
  const [visible, setVisible] = useState(false);

  const borderColor = errorText
    ? colors.error
    : focused
      ? colors.primary
      : colors.outline;
  const borderWidth = focused || errorText ? 1.5 : 1;

  return (
    <View style={styles.group}>
      {label ? (
        <Text
          style={[
            styles.label,
            { color: errorText ? colors.error : colors.onSurfaceVariant },
          ]}
        >
          {label}
        </Text>
      ) : null}
      <View
        style={[
          styles.frame,
          multiline ? styles.multilineFrame : styles.singleFrame,
          {
            backgroundColor: colors.surface,
            borderColor,
            borderWidth,
          },
        ]}
      >
        <TextInput
          placeholderTextColor={colors.onSurfaceVariant}
          multiline={multiline}
          textAlignVertical={multiline ? "top" : undefined}
          secureTextEntry={secureToggle && !visible}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={[
            multiline ? styles.multilineInput : styles.singleInput,
            { color: colors.onSurface },
            style,
          ]}
          {...inputProps}
        />
        {secureToggle ? (
          <PressableRipple
            borderless
            accessibilityRole="button"
            accessibilityLabel={visible ? ac.hidePassword : ac.showPassword}
            onPress={() => setVisible((v) => !v)}
            style={styles.eyeBtn}
          >
            {visible ? (
              <EyeOffIcon size={19} color={colors.onSurfaceVariant} />
            ) : (
              <EyeIcon size={19} color={colors.onSurfaceVariant} />
            )}
          </PressableRipple>
        ) : null}
      </View>
      {errorText ? (
        <Text style={[styles.errorText, { color: colors.error }]}>
          {errorText}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  group: {
    gap: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: "500",
  },
  frame: {
    borderRadius: 12,
    flexDirection: "row",
    alignItems: "center",
    overflow: "hidden",
  },
  singleFrame: {
    minHeight: 48,
  },
  multilineFrame: {
    minHeight: 112,
    maxHeight: 220,
    alignItems: "stretch",
  },
  singleInput: {
    flex: 1,
    fontSize: 15,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  multilineInput: {
    flex: 1,
    fontSize: 15,
    lineHeight: 21,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  eyeBtn: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  errorText: {
    fontSize: 12.5,
    lineHeight: 17,
  },
});
