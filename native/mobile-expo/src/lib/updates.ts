import { withTimeout } from "./api";

export const GITHUB_REPO_URL = "https://github.com/jason-zzx/pika-chat";
export const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`;
export const GITHUB_ISSUES_URL = `${GITHUB_REPO_URL}/issues`;
export const GITHUB_LICENSE_URL = `${GITHUB_REPO_URL}/blob/main/LICENSE`;
const LATEST_RELEASE_API =
  "https://api.github.com/repos/jason-zzx/pika-chat/releases/latest";

function versionParts(version: string): number[] {
  return version.replace(/^v|-.*$/g, "").split(".").map(Number);
}

/** `releases/latest` only returns full releases, so a pre-release of the same version is older. */
export function isNewerRelease(latest: string, current: string): boolean {
  const currentParts = versionParts(current);
  const diff = versionParts(latest)
    .map((part, index) => part - (currentParts[index] ?? 0))
    .find((delta) => delta !== 0);
  return diff === undefined ? current.includes("-") : diff > 0;
}

/** The latest GitHub release when it is newer than `currentVersion`, else `null`. */
export async function fetchNewerRelease(
  currentVersion: string,
): Promise<{ version: string; url: string } | null> {
  const { signal, cleanup } = withTimeout(8_000);
  try {
    const response = await fetch(LATEST_RELEASE_API, {
      credentials: "omit",
      headers: { Accept: "application/vnd.github+json" },
      signal,
    });
    if (!response.ok) {
      throw new Error(`GitHub releases: HTTP ${response.status}`);
    }
    const release = (await response.json()) as {
      tag_name: string;
      html_url: string;
    };
    return isNewerRelease(release.tag_name, currentVersion)
      ? { version: release.tag_name.replace(/^v/, ""), url: release.html_url }
      : null;
  } finally {
    cleanup();
  }
}
