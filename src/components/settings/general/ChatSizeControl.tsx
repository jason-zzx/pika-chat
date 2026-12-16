"use client";

import { Slider } from "@base-ui/react/slider";
import { useTranslations } from "next-intl";
import { useState } from "react";

import SettingsRow from "@/components/settings/SettingsRow";
import { CHAT_SIZE_COOKIE, CHAT_SIZE_STEPS } from "@/lib/chat-size";

export default function ChatSizeControl({ initialSize }: { initialSize: number }) {
  const t = useTranslations("Settings.General.chatSize");
  // History navigation can restore a page prop older than the applied size.
  const [size, setSize] = useState(() =>
    Number(globalThis.document?.documentElement.dataset.chatSize ?? initialSize),
  );

  return (
    <>
      <SettingsRow
        label={t("label")}
        description={t("description")}
        control={
          <Slider.Root
            min={1}
            max={CHAT_SIZE_STEPS.length}
            value={size}
            onValueChange={setSize}
            onValueCommitted={(step) => {
              document.documentElement.dataset.chatSize = String(step);
              document.cookie = `${CHAT_SIZE_COOKIE}=${step}; path=/; max-age=31536000; SameSite=Lax`;
            }}
            className="flex items-center gap-5 sm:w-60"
          >
            <span aria-hidden="true" className="text-sm text-muted-foreground">
              {t("small")}
            </span>
            <Slider.Control className="relative flex h-11 flex-1 cursor-pointer touch-none items-center select-none">
              <Slider.Track className="h-1 w-full rounded-full bg-muted-foreground/25">
                <Slider.Indicator className="rounded-full bg-primary" />
                <div
                  aria-hidden="true"
                  className="absolute inset-y-0 -inset-x-1 flex items-center justify-between *:size-2 *:rounded-full"
                >
                  {CHAT_SIZE_STEPS.map((step) => (
                    <span
                      key={step}
                      className={step <= size ? "bg-primary" : "bg-muted-foreground/60"}
                    />
                  ))}
                </div>
              </Slider.Track>
              <Slider.Thumb
                aria-label={t("label")}
                aria-valuetext={t("value", {
                  step: size,
                  total: CHAT_SIZE_STEPS.length,
                })}
                className="size-5 rounded-full border-2 border-primary bg-background shadow-sm focus-within:ring-4 focus-within:ring-ring/40"
              />
            </Slider.Control>
            <span aria-hidden="true" className="text-base text-muted-foreground">
              {t("large")}
            </span>
          </Slider.Root>
        }
      />
      <div
        data-chat-size={size}
        className="chat-text chat-markdown mx-5 mb-5 rounded-lg bg-muted/50 px-4 py-3"
      >
        <h3>{t("previewTitle")}</h3>
        <p>{t("previewText")}</p>
      </div>
    </>
  );
}
