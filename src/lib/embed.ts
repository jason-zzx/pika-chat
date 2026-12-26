export const EMBED_COOKIE_NAME = "pika_embed";
export const EMBED_MOBILE_VALUE = "mobile";

export function isMobileEmbedCookie(value: string | undefined): boolean {
  return value === EMBED_MOBILE_VALUE;
}

export function isMobileEmbedDocument(): boolean {
  return (
    typeof document !== "undefined" &&
    document.documentElement.dataset.embed === EMBED_MOBILE_VALUE
  );
}
