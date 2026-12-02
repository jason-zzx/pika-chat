import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";

import PageContainer from "@/components/layout/PageContainer";
import PageHeader from "@/components/layout/PageHeader";
import SharesScreen from "@/components/settings/shares/SharesScreen";
import { isLocalMode } from "@/server/env";

export const generateMetadata = async (): Promise<Metadata> => ({
  title: (await getTranslations("Settings.Shares"))("title"),
});

export default function SettingsSharesPage() {
  if (isLocalMode()) {
    redirect("/settings/general");
  }
  const t = useTranslations("Settings.Shares");

  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("description")} />
      <SharesScreen />
    </PageContainer>
  );
}
