import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import PageContainer from "@/components/layout/PageContainer";
import PageHeader from "@/components/layout/PageHeader";
import ExtensionsScreen from "@/components/settings/extensions/ExtensionsScreen";
import { resolveActor } from "@/server/auth/actor";
import { mcpOAuthRedirectUri } from "@/server/services/mcp-oauth.service";

export const generateMetadata = async (): Promise<Metadata> => ({
  title: (await getTranslations("Settings.Extensions"))("title"),
});

export default async function SettingsExtensionsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  const actor = await resolveActor(await headers());
  if (!actor) redirect("/sign-in");
  if (actor.isGuest) redirect("/settings/general");
  const { tab } = await searchParams;
  const initialTab = tab === "mcp" ? "mcp" : "skills";
  const t = await getTranslations("Settings.Extensions");
  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("description")} />
      <ExtensionsScreen
        key={actor.userId}
        initialTab={initialTab}
        redirectUri={mcpOAuthRedirectUri()}
      />
    </PageContainer>
  );
}
