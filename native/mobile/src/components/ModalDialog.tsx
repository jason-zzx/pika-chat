import type { ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { useMessages } from "../i18n";
import { usePikaTheme } from "../theme/PikaThemeProvider";
import { RADIUS } from "../theme/tokens";
import { PillButton } from "./PillButton";

type ModalDialogProps = {
  title: string;
  headerRight?: ReactNode;
  confirmDisabled?: boolean;
  confirmPending?: boolean;
  /** Also cancel on a tap outside. Off by default, because it would throw a draft away. */
  dismissOnBackdrop?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  children: ReactNode;
};

/** Unified 28dp M3 modal dialog with Cancel and Save, matching Compose `AlertDialog` container and typography. */
export function ModalDialog({
  title,
  headerRight,
  confirmDisabled = false,
  confirmPending = false,
  dismissOnBackdrop = false,
  onCancel,
  onConfirm,
  children,
}: ModalDialogProps) {
  const { colors } = usePikaTheme();
  const t = useMessages();
  return (
    <Modal transparent visible animationType="fade" onRequestClose={onCancel}>
      <KeyboardAvoidingView style={styles.backdrop} behavior="height">
        {dismissOnBackdrop ? (
          <Pressable style={StyleSheet.absoluteFill} onPress={onCancel} />
        ) : null}
        <View style={[styles.card, { backgroundColor: colors.sheetBg }]}>
          <View style={styles.header}>
            <Text style={[styles.title, { color: colors.onSurface }]}>
              {title}
            </Text>
            {headerRight}
          </View>
          {children}
          <View style={styles.actions}>
            <PillButton
              variant="text"
              label={t.common.cancel}
              color={colors.onSurfaceVariant}
              disabled={confirmPending}
              onPress={onCancel}
            />
            <PillButton
              label={t.common.save}
              pending={confirmPending}
              disabled={confirmDisabled || confirmPending}
              onPress={onConfirm}
            />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.45)",
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 24,
  },
  card: {
    width: "100%",
    maxWidth: 400,
    borderRadius: RADIUS.dialog,
    padding: 24,
    gap: 16,
    elevation: 6,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  title: {
    fontSize: 20,
    fontWeight: "600",
    flex: 1,
  },
  actions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: 8,
    marginTop: 4,
  },
});
