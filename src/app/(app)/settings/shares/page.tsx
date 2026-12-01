import type { Metadata } from "next";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";

import PageContainer from "@/components/layout/PageContainer";
import PageHeader from "@/components/layout/PageHeader";
import SharesScreen from "@/components/settings/shares/SharesScreen";

export const generateMetadata = async (): Promise<Metadata> => ({
  title: (await getTranslations("Settings.Shares"))("title"),
});

export default function SettingsSharesPage() {
  const t = useTranslations("Settings.Shares");

  return (
    <PageContainer>
      <PageHeader title={t("title")} description={t("description")} />
      <SharesScreen />
    </PageContainer>
  );
}
