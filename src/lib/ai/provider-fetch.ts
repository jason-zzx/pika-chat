import { AppError } from "@/lib/api/app-error";

/** A direct request must never carry site cookies or follow a redirect with
 * the provider's custom authentication headers (including x-api-key). */
export function checkEndpoint(value: string) {
  const url = new URL(value);
  if (url.origin === location.origin || !["http:", "https:"].includes(url.protocol)) {
    throw new AppError("VALIDATION_FAILED", 400, "provider.unreachable");
  }
}

export function providerFetch(input: RequestInfo | URL, init?: RequestInit) {
  if (typeof window === "undefined") return fetch(input, init);
  checkEndpoint(input instanceof Request ? input.url : String(input));
  return fetch(input, {
    ...init,
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
  });
}
