import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import type { ReactNode } from "react";
import { Geist, Geist_Mono } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";

import ThemeSync from "@/components/layout/ThemeSync";
import AppProviders from "@/components/providers/AppProviders";
import { Toaster } from "@/components/ui/toast";
import { CHAT_SIZE_COOKIE, parseChatSize } from "@/lib/chat-size";
import {
  EMBED_COOKIE_NAME,
  EMBED_MOBILE_VALUE,
  isMobileEmbedCookie,
} from "@/lib/embed";
import {
  parseThemeCookie,
  THEME_COOKIE_NAME,
  type ThemePreference,
} from "@/lib/theme";
import { cn } from "@/lib/utils";
import { resolveActor } from "@/server/auth/actor";
import { getUserThemePreference } from "@/server/services/user-preferences.service";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Static `metadata` is evaluated outside the request and cannot read the
// locale cookie; request-scoped titles need generateMetadata.
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("RootLayout");
  return {
    title: { default: t("title"), template: t("titleTemplate") },
    description: t("description"),
    appleWebApp: { title: t("title") },
  };
}

export const viewport: Viewport = {
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export default async function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  const cookieStore = await cookies();
  const themeCookie = parseThemeCookie(
    cookieStore.get(THEME_COOKIE_NAME)?.value,
  );

  // Signed-in users read their preference from the DB (single source of
  // truth); anonymous pages fall back to the cookie. No redirect here — the
  // auth pages render through this layout too.
  const actor = await resolveActor(await headers());
  const preference: ThemePreference = actor
    ? await getUserThemePreference(actor.userId)
    : { mode: themeCookie.mode, preset: themeCookie.preset };

  // The server cannot probe the OS preference; for mode=system the cookie
  // carries the client's resolved hint so the first paint is not wrong.
  const resolved =
    preference.mode === "system" ? themeCookie.resolved : preference.mode;
  const mobileEmbed = isMobileEmbedCookie(
    cookieStore.get(EMBED_COOKIE_NAME)?.value,
  );
  const locale = await getLocale();

  return (
    <html
      lang={locale}
      className={cn(
        geistSans.variable,
        geistMono.variable,
        "h-full antialiased",
        resolved === "dark" && "dark",
      )}
      data-chat-size={parseChatSize(cookieStore.get(CHAT_SIZE_COOKIE)?.value)}
      data-embed={mobileEmbed ? EMBED_MOBILE_VALUE : undefined}
      data-theme={preference.preset === "default" ? undefined : preference.preset}
    >
      <body className="flex min-h-full flex-col">
        {/* Filled by persistTheme so the PWA status bar follows the in-app
            mode and preset, not the OS color scheme. */}
        <meta name="theme-color" />
        {/* Outside AppProviders (a client component) so every client
            component below can call useTranslations. Server-rendered with no
            props: locale/messages/now/timeZone/formats are inherited from
            src/i18n/request.ts. */}
        <NextIntlClientProvider>
          <AppProviders userId={actor?.userId ?? null}>
            <ThemeSync initialPreference={preference} />
            {children}
          </AppProviders>
          <Toaster />
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
