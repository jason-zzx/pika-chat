import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import PageContainer from "@/components/layout/PageContainer";
import PageHeader from "@/components/layout/PageHeader";
import McpScreen from "@/components/settings/mcp/McpScreen";
import { resolveActor } from "@/server/auth/actor";
import { mcpOAuthRedirectUri } from "@/server/services/mcp-oauth.service";

export const generateMetadata = async (): Promise<Metadata> => ({
  title: (await getTranslations("Settings.Mcp"))("title"),
});

export default async function SettingsMcpPage() {
  const actor = await resolveActor(await headers());
  if (!actor) redirect("/sign-in");
  if (actor.isGuest) redirect("/settings/general");
  const t = await getTranslations("Settings.Mcp");
  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("description")} />
      <McpScreen key={actor.userId} redirectUri={mcpOAuthRedirectUri()} />
    </PageContainer>
  );
}
