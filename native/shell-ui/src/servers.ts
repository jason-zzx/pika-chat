import type { ServerCheck } from "./host";

export function normalizeServerUrl(input: string): string | null {
  const text = input.trim();
  const href = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  // Not URL.parse: the system web engine on macOS 14 does not have it.
  if (!URL.canParse(href)) return null;
  const url = new URL(href);
  return url.protocol === "http:" || url.protocol === "https:" ? url.origin : null;
}

export function sameMajorMinor(serverVersion: string | null, appVersion: string): boolean {
  if (serverVersion === null) return false;
  const [serverMajor, serverMinor] = serverVersion.split(".");
  const [appMajor, appMinor] = appVersion.split(".");
  return serverMajor === appMajor && serverMinor === appMinor;
}

export function classifyHealth(responseOk: boolean, body: unknown): ServerCheck {
  if (!responseOk || typeof body !== "object" || body === null || !("ok" in body) || body.ok !== true) {
    return { ok: false, reason: "not-pika" };
  }
  return { ok: true, version: "version" in body && typeof body.version === "string" ? body.version : null };
}
