import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SvgXml } from "react-native-svg";

import PikaWebViewModule from "../../../modules/pika-webview";
import { CopyIcon, EyeIcon, EyeOffIcon } from "../../components/Icons";
import { PillButton } from "../../components/PillButton";
import { ScreenTopBar } from "../../components/ScreenTopBar";
import { useMessages } from "../../i18n";
import {
  changePassword,
  disableTwoFactor,
  enableTwoFactor,
  generateTwoFactorQrCode,
  getSession,
  regenerateBackupCodes,
  revokeOtherSessions,
  verifyTwoFactorTotp,
  type SessionUser,
} from "../../lib/api";
import { resolveApiErrorMessage } from "../../lib/api-error-messages";
import { usePikaTheme } from "../../theme/PikaThemeProvider";
import { ConfirmDialog } from "../hub/HubSheets";

type SettingsAccountScreenProps = {
  origin: string;
  onBack: () => void;
  backGuardRef: React.MutableRefObject<(() => boolean) | null>;
};

type TwoFactorAction = "regenerate" | "disable";

function PasswordInput({
  label,
  value,
  onChangeText,
  editable = true,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  editable?: boolean;
}) {
  const { colors } = usePikaTheme();
  const t = useMessages().settings.accountScreen;
  const [visible, setVisible] = useState(false);

  return (
    <View style={styles.fieldGroup}>
      <Text style={[styles.fieldLabel, { color: colors.onSurfaceVariant }]}>
        {label}
      </Text>
      <View
        style={[
          styles.passwordWrap,
          {
            backgroundColor: colors.surface,
            borderColor: colors.outline,
          },
        ]}
      >
        <TextInput
          value={value}
          onChangeText={onChangeText}
          editable={editable}
          secureTextEntry={!visible}
          autoCapitalize="none"
          autoCorrect={false}
          style={[styles.passwordInput, { color: colors.onSurface }]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={visible ? t.hidePassword : t.showPassword}
          onPress={() => setVisible((v) => !v)}
          style={styles.eyeBtn}
        >
          {visible ? (
            <EyeOffIcon size={19} color={colors.onSurfaceVariant} />
          ) : (
            <EyeIcon size={19} color={colors.onSurfaceVariant} />
          )}
        </Pressable>
      </View>
    </View>
  );
}

export function SettingsAccountScreen({
  origin,
  onBack,
  backGuardRef,
}: SettingsAccountScreenProps) {
  const { colors } = usePikaTheme();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const t = useMessages();
  const ac = t.settings.accountScreen;

  const sessionQueryKey = ["account-session", origin] as const;
  const sessionQuery = useQuery({
    queryKey: sessionQueryKey,
    queryFn: () => getSession(origin),
    staleTime: 0,
  });

  // Change password state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pwdPending, setPwdPending] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);

  // 2FA state
  const [enrolling, setEnrolling] = useState(false);
  const [tfPassword, setTfPassword] = useState("");
  const [totpUri, setTotpUri] = useState<string | null>(null);
  const [qrSvg, setQrSvg] = useState<string | null>(null);
  const [heldCodes, setHeldCodes] = useState<string[] | null>(null);
  const [visibleCodes, setVisibleCodes] = useState<string[] | null>(null);
  const [verifyCode, setVerifyCode] = useState("");
  const [activeAction, setActiveAction] = useState<TwoFactorAction | null>(
    null,
  );
  const [tfPending, setTfPending] = useState(false);
  const [tfError, setTfError] = useState<string | null>(null);
  const [tfNotice, setTfNotice] = useState<string | null>(null);
  const [tfWarning, setTfWarning] = useState<string | null>(null);
  const [confirmLeaveCodes, setConfirmLeaveCodes] = useState(false);

  const twoFactorView: "loading" | "off" | "enrolling" | "on" = enrolling
    ? "enrolling"
    : sessionQuery.data
      ? sessionQuery.data.twoFactorEnabled
        ? "on"
        : "off"
      : "loading";

  // Block back while a 2FA mutation is in flight (so new backup codes cannot be missed)
  // and confirm before leaving while one-time backup codes are visible.
  useEffect(() => {
    if (tfPending || visibleCodes) {
      backGuardRef.current = () => {
        setConfirmLeaveCodes(!tfPending);
        return true;
      };
    }
    return () => {
      backGuardRef.current = null;
    };
  }, [tfPending, visibleCodes, backGuardRef]);

  async function handleChangePassword() {
    setPwdError(null);
    setPwdSuccess(null);
    if (!currentPassword || !newPassword) {
      setPwdError(ac.passwordRequired);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdError(ac.passwordMismatch);
      return;
    }
    setPwdPending(true);
    try {
      await changePassword(origin, { currentPassword, newPassword });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPwdSuccess(ac.passwordUpdated);
    } catch (err) {
      setPwdError(resolveApiErrorMessage(err, ac.passwordUpdateFailed));
    } finally {
      setPwdPending(false);
    }
  }

  async function runTwoFactor(action: () => Promise<void>) {
    setTfError(null);
    setTfNotice(null);
    setTfWarning(null);
    setTfPending(true);
    try {
      await action();
    } catch (err) {
      setTfError(resolveApiErrorMessage(err, ac.twoFactorFailed));
    } finally {
      setTfPending(false);
    }
  }

  function setTwoFactorEnabled(twoFactorEnabled: boolean) {
    queryClient.setQueryData<SessionUser | null>(sessionQueryKey, (prev) =>
      prev ? { ...prev, twoFactorEnabled } : prev,
    );
  }

  function openAction(action: TwoFactorAction | null) {
    setActiveAction(action);
    setTfPassword("");
    setTfError(null);
  }

  function closeEnrollment() {
    setTotpUri(null);
    setQrSvg(null);
    setHeldCodes(null);
    setVerifyCode("");
    setTfError(null);
    setEnrolling(false);
  }

  async function startEnrollment() {
    const { backupCodes, totpURI } = await enableTwoFactor(origin, tfPassword);
    setHeldCodes(backupCodes);
    setTotpUri(totpURI);
    setTfPassword("");
    setEnrolling(true);
    const { dataUrl } = await generateTwoFactorQrCode(origin, totpURI);
    setQrSvg(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)));
  }

  async function verifyEnrollment() {
    await verifyTwoFactorTotp(origin, verifyCode.replace(/\s+/g, ""));
    setVisibleCodes(heldCodes);
    closeEnrollment();
    setTfNotice(ac.twoFactorEnabledNotice);
    setTwoFactorEnabled(true);
    await revokeOtherSessions(origin).catch(() =>
      setTfWarning(ac.otherSessionsNotRevoked),
    );
  }

  async function regenerateCodes() {
    const { backupCodes } = await regenerateBackupCodes(origin, tfPassword);
    setVisibleCodes(backupCodes);
    openAction(null);
  }

  async function disable() {
    await disableTwoFactor(origin, tfPassword);
    setVisibleCodes(null);
    openAction(null);
    setTfNotice(ac.twoFactorDisabledNotice);
    setTwoFactorEnabled(false);
  }

  const manualSecret = totpUri && new URL(totpUri).searchParams.get("secret");

  return (
    <View style={[styles.flex1, { backgroundColor: colors.surface }]}>
      <ScreenTopBar title={t.settings.account} onBack={onBack} />
      <KeyboardAvoidingView style={styles.flex1} behavior="height">
        <ScrollView
          style={styles.flex1}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.content,
            {
              paddingLeft: 16 + insets.left,
              paddingRight: 16 + insets.right,
              paddingBottom: 32 + insets.bottom,
            },
          ]}
        >
          {/* Card 1: Change Password */}
          <View
            style={[
              styles.card,
              { backgroundColor: colors.surfaceContainerLow },
            ]}
          >
            <Text style={[styles.cardTitle, { color: colors.onSurface }]}>
              {ac.passwordSection}
            </Text>
            <Text
              style={[styles.cardDesc, { color: colors.onSurfaceVariant }]}
            >
              {ac.passwordHint}
            </Text>

            <PasswordInput
              label={ac.currentPassword}
              value={currentPassword}
              onChangeText={setCurrentPassword}
              editable={!pwdPending}
            />
            <PasswordInput
              label={ac.newPassword}
              value={newPassword}
              onChangeText={setNewPassword}
              editable={!pwdPending}
            />
            <PasswordInput
              label={ac.confirmPassword}
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              editable={!pwdPending}
            />

            {pwdError ? (
              <Text style={[styles.errorText, { color: colors.error }]}>
                {pwdError}
              </Text>
            ) : null}
            {pwdSuccess ? (
              <Text style={[styles.noticeText, { color: colors.primary }]}>
                {pwdSuccess}
              </Text>
            ) : null}

            <PillButton
              label={ac.updatePassword}
              pending={pwdPending}
              onPress={() => {
                void handleChangePassword();
              }}
            />
          </View>

          {/* Card 2: Two-Factor Authentication */}
          <View
            style={[
              styles.card,
              { backgroundColor: colors.surfaceContainerLow },
            ]}
          >
            <View style={styles.tfHeaderRow}>
              <Text style={[styles.cardTitle, { color: colors.onSurface }]}>
                {ac.twoFactorSection}
              </Text>
              {twoFactorView !== "loading" ? (
                <View
                  style={[
                    styles.statusBadge,
                    {
                      backgroundColor:
                        twoFactorView === "on"
                          ? colors.primaryContainer
                          : colors.surfaceContainerHigh,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.statusBadgeText,
                      {
                        color:
                          twoFactorView === "on"
                            ? colors.onPrimaryContainer
                            : colors.onSurfaceVariant,
                      },
                    ]}
                  >
                    {twoFactorView === "on" ? ac.statusOn : ac.statusOff}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text
              style={[styles.cardDesc, { color: colors.onSurfaceVariant }]}
            >
              {ac.twoFactorDesc}
            </Text>

            {twoFactorView === "loading" ? (
              sessionQuery.isError ? (
                <PillButton
                  label={t.common.retry}
                  outlined
                  onPress={() => {
                    void sessionQuery.refetch();
                  }}
                />
              ) : (
                <ActivityIndicator size="small" color={colors.primary} />
              )
            ) : null}

            {tfError ? (
              <Text style={[styles.errorText, { color: colors.error }]}>
                {tfError}
              </Text>
            ) : null}
            {tfWarning ? (
              <View
                style={[
                  styles.warningBox,
                  { backgroundColor: colors.surfaceContainerHigh },
                ]}
              >
                <Text style={[styles.errorText, { color: colors.error }]}>
                  {tfWarning}
                </Text>
              </View>
            ) : null}
            {tfNotice ? (
              <Text style={[styles.noticeText, { color: colors.primary }]}>
                {tfNotice}
              </Text>
            ) : null}

            {/* View: OFF */}
            {twoFactorView === "off" ? (
              <View style={styles.subStack}>
                <PasswordInput
                  label={ac.currentPassword}
                  value={tfPassword}
                  onChangeText={setTfPassword}
                  editable={!tfPending}
                />
                <PillButton
                  label={ac.enableAction}
                  pending={tfPending}
                  disabled={tfPending || !tfPassword}
                  onPress={() => {
                    void runTwoFactor(startEnrollment);
                  }}
                />
              </View>
            ) : null}

            {/* View: ENROLLING */}
            {twoFactorView === "enrolling" ? (
              <View style={styles.subStack}>
                <Text
                  style={[styles.stepHeading, { color: colors.onSurface }]}
                >
                  {ac.scanStepTitle}
                </Text>
                <Text
                  style={[styles.cardDesc, { color: colors.onSurfaceVariant }]}
                >
                  {ac.scanStepDesc}
                </Text>

                {qrSvg ? (
                  <View style={styles.qrCard}>
                    <SvgXml xml={qrSvg} width={180} height={180} />
                  </View>
                ) : null}

                {manualSecret ? (
                  <View style={styles.secretRow}>
                    <Text
                      selectable
                      style={[
                        styles.secretText,
                        {
                          color: colors.onSurface,
                          backgroundColor: colors.surface,
                          borderColor: colors.outlineVariant,
                        },
                      ]}
                    >
                      {manualSecret}
                    </Text>
                    <PillButton
                      label={ac.copySecret}
                      outlined
                      icon={CopyIcon}
                      onPress={() => {
                        void PikaWebViewModule.copyTextToClipboard(
                          manualSecret,
                        ).then(() =>
                          ToastAndroid.show(
                            ac.secretCopied,
                            ToastAndroid.SHORT,
                          ),
                        );
                      }}
                    />
                  </View>
                ) : null}

                <Text
                  style={[styles.stepHeading, { color: colors.onSurface }]}
                >
                  {ac.verifyStepTitle}
                </Text>
                <TextInput
                  value={verifyCode}
                  onChangeText={setVerifyCode}
                  editable={!tfPending}
                  keyboardType="number-pad"
                  placeholder={ac.verifyCodePlaceholder}
                  placeholderTextColor={colors.onSurfaceVariant}
                  style={[
                    styles.codeInput,
                    {
                      color: colors.onSurface,
                      backgroundColor: colors.surface,
                      borderColor: colors.outline,
                    },
                  ]}
                />

                <View style={styles.actionRow}>
                  <PillButton
                    label={ac.verifyAndEnable}
                    pending={tfPending}
                    disabled={
                      tfPending || verifyCode.replace(/\s+/g, "").length < 6
                    }
                    style={styles.flex1}
                    onPress={() => {
                      void runTwoFactor(verifyEnrollment);
                    }}
                  />
                  <PillButton
                    label={t.common.cancel}
                    outlined
                    disabled={tfPending}
                    onPress={closeEnrollment}
                  />
                </View>
              </View>
            ) : null}

            {/* Backup Codes Display */}
            {visibleCodes ? (
              <View
                style={[
                  styles.codesCard,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.outlineVariant,
                  },
                ]}
              >
                <Text
                  style={[styles.stepHeading, { color: colors.onSurface }]}
                >
                  {ac.backupCodesTitle}
                </Text>
                <Text
                  style={[styles.cardDesc, { color: colors.onSurfaceVariant }]}
                >
                  {ac.backupCodesDesc}
                </Text>
                <View style={styles.codesGrid}>
                  {visibleCodes.map((code) => (
                    <Text
                      key={code}
                      selectable
                      style={[
                        styles.codeChip,
                        {
                          color: colors.onSurface,
                          backgroundColor: colors.surfaceContainerHigh,
                        },
                      ]}
                    >
                      {code}
                    </Text>
                  ))}
                </View>
                <View style={styles.actionRow}>
                  <PillButton
                    label={ac.copyAllCodes}
                    outlined
                    icon={CopyIcon}
                    style={styles.flex1}
                    onPress={() => {
                      void PikaWebViewModule.copyTextToClipboard(
                        visibleCodes.join("\n"),
                      ).then(() =>
                        ToastAndroid.show(ac.codesCopied, ToastAndroid.SHORT),
                      );
                    }}
                  />
                  <PillButton
                    label={ac.savedCodesDone}
                    style={styles.flex1}
                    onPress={() => setVisibleCodes(null)}
                  />
                </View>
              </View>
            ) : null}

            {/* View: ON */}
            {twoFactorView === "on" ? (
              <View style={styles.subStack}>
                {activeAction === null ? (
                  <View style={styles.actionRow}>
                    <PillButton
                      label={ac.regenerateAction}
                      outlined
                      style={styles.flex1}
                      onPress={() => openAction("regenerate")}
                    />
                    <PillButton
                      label={ac.disableAction}
                      outlined
                      color={colors.error}
                      style={styles.flex1}
                      onPress={() => openAction("disable")}
                    />
                  </View>
                ) : (
                  <View
                    style={[
                      styles.confirmBox,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.outlineVariant,
                      },
                    ]}
                  >
                    <Text
                      style={[styles.stepHeading, { color: colors.onSurface }]}
                    >
                      {activeAction === "regenerate"
                        ? ac.regenerateConfirmTitle
                        : ac.disableConfirmTitle}
                    </Text>
                    <Text
                      style={[
                        styles.cardDesc,
                        { color: colors.onSurfaceVariant },
                      ]}
                    >
                      {activeAction === "regenerate"
                        ? ac.regenerateConfirmDesc
                        : ac.disableConfirmDesc}
                    </Text>
                    <PasswordInput
                      label={ac.currentPassword}
                      value={tfPassword}
                      onChangeText={setTfPassword}
                      editable={!tfPending}
                    />
                    <View style={styles.actionRow}>
                      <PillButton
                        label={t.common.cancel}
                        outlined
                        disabled={tfPending}
                        onPress={() => openAction(null)}
                      />
                      <PillButton
                        label={t.common.confirm}
                        color={activeAction === "disable" ? colors.error : undefined}
                        pending={tfPending}
                        disabled={tfPending || !tfPassword}
                        style={styles.flex1}
                        onPress={() => {
                          void runTwoFactor(
                            activeAction === "regenerate" ? regenerateCodes : disable,
                          );
                        }}
                      />
                    </View>
                  </View>
                )}
              </View>
            ) : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      {confirmLeaveCodes ? (
        <ConfirmDialog
          title={ac.leaveCodesTitle}
          message={ac.leaveCodesMessage}
          cancelLabel={t.common.stay}
          confirmLabel={t.common.leave}
          onCancel={() => setConfirmLeaveCodes(false)}
          onConfirm={() => {
            backGuardRef.current = null;
            onBack();
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex1: {
    flex: 1,
  },
  content: {
    paddingTop: 12,
    gap: 16,
  },
  card: {
    borderRadius: 20,
    padding: 16,
    gap: 12,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: "600",
  },
  cardDesc: {
    fontSize: 13,
    lineHeight: 19,
  },
  tfHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  statusBadge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusBadgeText: {
    fontSize: 12,
    fontWeight: "600",
  },
  fieldGroup: {
    gap: 6,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: "500",
  },
  passwordWrap: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 12,
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 14,
  },
  passwordInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 10,
  },
  eyeBtn: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  errorText: {
    fontSize: 13,
    lineHeight: 18,
  },
  noticeText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "500",
  },
  warningBox: {
    borderRadius: 12,
    padding: 10,
  },
  subStack: {
    gap: 12,
  },
  stepHeading: {
    fontSize: 14,
    fontWeight: "600",
  },
  qrCard: {
    alignSelf: "center",
    // Intentional white quiet zone so dark-module QR SVG remains scannable in dark mode.
    backgroundColor: "#ffffff",
    padding: 12,
    borderRadius: 16,
  },
  secretRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  secretText: {
    flex: 1,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: "monospace",
    fontSize: 13,
  },
  codeInput: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    fontSize: 18,
    letterSpacing: 4,
    fontVariant: ["tabular-nums"],
  },
  codesCard: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 10,
  },
  codesGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  codeChip: {
    width: "47%",
    flexGrow: 1,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    fontFamily: "monospace",
    fontSize: 13,
    textAlign: "center",
  },
  confirmBox: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 10,
  },
  actionRow: {
    flexDirection: "row",
    gap: 10,
  },
});
