import { CopyPlusIcon } from "lucide-react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { Button, buttonVariants } from "@/components/ui/button";
import ForkShareButton from "@/components/share/ForkShareButton";
import SharedConversation from "@/components/share/SharedConversation";
import { resolveActor } from "@/server/auth/actor";
import { canViewShare, getPublicShare } from "@/server/services/share.service";

type SharePageProps = { params: Promise<{ id: string }> };

export async function generateMetadata({
  params,
}: SharePageProps): Promise<Metadata> {
  const share = getPublicShare((await params).id);
  return {
    title:
      share && (await canViewShare(share.visibility, await headers()))
        ? share.title
        : undefined,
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
  const requestHeaders = await headers();
  if (!(await canViewShare(share.visibility, requestHeaders))) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="text-xl font-semibold">{t("signInRequiredTitle")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("signInRequiredDescription")}
        </p>
        <Button render={<Link href={`/sign-in?next=${encodeURIComponent(`/s/${share.id}`)}`} />}>
          {t("signIn")}
        </Button>
      </main>
    );
  }
  return (
    <main className="flex flex-1 flex-col">
      <div className="mx-auto flex w-full max-w-[52.5rem] justify-end px-4 pt-4">
        {(await resolveActor(requestHeaders)) ? (
          <ForkShareButton
            shareId={share.id}
            assistantName={share.assistantName}
          />
        ) : (
          <Link
            href={`/sign-in?next=${encodeURIComponent(`/s/${share.id}`)}`}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            <CopyPlusIcon />
            {t("forkSignIn")}
          </Link>
        )}
      </div>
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
