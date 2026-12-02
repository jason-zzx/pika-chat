"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState, type SubmitEvent } from "react";

import { useAppNavigation } from "@/components/providers/NavigationProvider";
import { usePikaNative } from "@/hooks/use-pika-native";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiErrorMessage } from "@/lib/api/error-message";
import { SIGN_IN_FAILED_KEY, authClient } from "@/lib/auth-client";

type SignInFormProps = {
  allowRegistration: boolean;
  next?: string;
};

function looksLikeEmail(value: string): boolean {
  return value.includes("@");
}

/**
 * The 2FA after-hook replaces the sign-in body with
 * `{ twoFactorRedirect, twoFactorMethods }`, but the client still types it as
 * a completed sign-in — so the flag is read by shape.
 */
function needsSecondStep(data: unknown): boolean {
  return (
    typeof data === "object" &&
    data !== null &&
    "twoFactorRedirect" in data &&
    data.twoFactorRedirect === true
  );
}

export default function SignInForm({ allowRegistration, next }: SignInFormProps) {
  const appNav = useAppNavigation();
  const isNative = usePikaNative() !== null;
  const t = useTranslations("Auth");
  const tErrors = useTranslations("Errors");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    const form = new FormData(event.currentTarget);
    const identifier = String(form.get("identifier") ?? "").trim();
    const password = String(form.get("password") ?? "");
    try {
      const result = looksLikeEmail(identifier)
        ? await authClient.signIn.email({ email: identifier, password })
        : await authClient.signIn.username({ username: identifier, password });
      if (result.error) {
        setError(apiErrorMessage(result.error, tErrors, SIGN_IN_FAILED_KEY));
        return;
      }
      // A 2FA-enabled account is not signed in by step one: better-auth has
      // issued a signed challenge cookie and the second step lives on its own
      // page so it survives a reload.
      if (needsSecondStep(result.data)) {
        appNav.openAuthPage(
          next ? `/two-factor?next=${encodeURIComponent(next)}` : "/two-factor",
          { refresh: true },
        );
        return;
      }
      appNav.completeAuth(next);
    } catch (caught) {
      setError(apiErrorMessage(caught, tErrors, SIGN_IN_FAILED_KEY));
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex w-full max-w-sm flex-col gap-3">
      <div className="flex flex-col gap-1">
        <Label htmlFor="identifier">{t("signIn.identifierLabel")}</Label>
        <Input
          id="identifier"
          name="identifier"
          autoComplete="username"
          required
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="password">{t("signIn.passwordLabel")}</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      <Button type="submit" disabled={pending}>
        {pending ? t("signIn.submitting") : t("signIn.submit")}
      </Button>
      {allowRegistration ? (
        <p className="text-sm text-muted-foreground">
          {t("signIn.needAccount")}{" "}
          <Link className="underline" href="/sign-up" replace={isNative}>
            {t("signIn.createAccountLink")}
          </Link>
        </p>
      ) : null}
    </form>
  );
}
