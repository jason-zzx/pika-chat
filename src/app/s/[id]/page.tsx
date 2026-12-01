import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import SharedConversation from "@/components/share/SharedConversation";
import { getPublicShare } from "@/server/services/share.service";

type SharePageProps = { params: Promise<{ id: string }> };

export async function generateMetadata({
  params,
}: SharePageProps): Promise<Metadata> {
  const share = getPublicShare((await params).id);
  return {
    title: share?.title,
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

export default async function SharePage({ params }: SharePageProps) {
  const share = getPublicShare((await params).id);
  if (!share) {
    notFound();
  }
  const t = await getTranslations("SharePage");
  return (
    <main className="flex flex-1 flex-col">
      <SharedConversation
        title={share.title}
        assistantName={share.assistantName}
        assistantIcon={share.assistantIcon}
        sharedAt={share.createdAt}
        messages={share.messages}
      />
      <footer className="mx-auto w-full max-w-[52.5rem] px-4 pb-8 text-center text-sm text-muted-foreground">
        <Link href="/" className="underline underline-offset-4">
          {t("footer")}
        </Link>
      </footer>
    </main>
  );
}
