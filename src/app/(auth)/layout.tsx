import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import DesktopServerChip from "@/components/auth/DesktopServerChip";
import DiscardComposerDrafts from "@/components/auth/DiscardComposerDrafts";
import PikaMark from "@/components/common/PikaMark";
import { EMBED_COOKIE_NAME, isMobileEmbedCookie } from "@/lib/embed";
import { resolveActor } from "@/server/auth/actor";

export default async function AuthLayout({
  children,
}: {
  children: ReactNode;
}) {
  const actor = await resolveActor(await headers());
  if (actor) {
    redirect("/");
  }
  const t = await getTranslations("RootLayout");
  // The Expo app floats its own switch button over this page.
  const embedded = isMobileEmbedCookie(
    (await cookies()).get(EMBED_COOKIE_NAME)?.value,
  );

  return (
    <div className="flex min-h-full flex-1 items-center justify-center p-6">
      <DiscardComposerDrafts />
      <div className="flex w-full max-w-sm flex-col gap-6">
        <div className="flex items-center gap-2.5">
          <PikaMark className="size-9" />
          <p className="font-semibold tracking-tight">{t("title")}</p>
          {!embedded && <DesktopServerChip />}
        </div>
        {children}
      </div>
    </div>
  );
}
