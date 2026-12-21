import { getTranslations } from "next-intl/server";

import { receiveMcpOAuth } from "@/server/services/mcp-oauth.service";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export async function GET(request: Request) {
  const destination = receiveMcpOAuth(new URL(request.url).searchParams);
  if (!destination) {
    const t = await getTranslations("Errors.mcp");
    return new Response(t("oauthExpired"), { status: 400, headers });
  }
  if (!destination.startsWith("io.github.jasonzzx.pikachat:")) {
    return new Response(null, { status: 303, headers: { ...headers, Location: destination } });
  }
  // Some Custom Tabs require a tap before returning to an app. Only the fixed
  // app URI and the two server-generated base64url identifiers enter the page.
  const t = await getTranslations("Settings.Mcp");
  const nonce = crypto.randomUUID();
  return new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <a href="${destination.replace("&", "&amp;")}">${t("returnToApp")}</a>
    <script nonce="${nonce}">history.replaceState(null,"",location.pathname);location.replace(document.querySelector("a").href)</script>`,
  { headers: { ...headers, "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'` } });
}
