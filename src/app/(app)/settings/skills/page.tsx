import type { Metadata } from "next";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import PageContainer from "@/components/layout/PageContainer";
import PageHeader from "@/components/layout/PageHeader";
import SkillsScreen from "@/components/settings/skills/SkillsScreen";
import { resolveActor } from "@/server/auth/actor";

export const generateMetadata = async (): Promise<Metadata> => ({
  title: (await getTranslations("Settings.Skills"))("title"),
});

export default async function SettingsSkillsPage() {
  const actor = await resolveActor(await headers());
  if (!actor) redirect("/sign-in");
  if (actor.isGuest) redirect("/settings/general");
  const t = await getTranslations("Settings.Skills");
  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("description")} />
      <SkillsScreen key={actor.userId} />
    </PageContainer>
  );
}
