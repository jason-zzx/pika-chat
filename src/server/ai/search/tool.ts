import "server-only";

import type { SearchProviderCredential } from "@/lib/ai/search/providers";
import { webExecutor, type RunWeb } from "@/lib/ai/search/tool";
import { getEnv } from "@/server/env";
import { logger } from "@/server/logger";
import { consumeDemoQuota } from "@/server/services/demo-usage.service";

export function siteWebExecutor(credentials: SearchProviderCredential[], guestUserId?: string): RunWeb {
  const run = webExecutor(credentials);
  return async (call, signal) => {
    signal?.throwIfAborted();
    if (guestUserId && !consumeDemoQuota({
      subject: guestUserId, kind: "search", limit: getEnv().DEMO_DAILY_SEARCH_CALLS,
    })) return { error: "limit_reached", attemptedProviders: [] };
    const result = await run(call, signal);
    if ("error" in result) logger.warn({ attemptedProviders: result.attemptedProviders }, "web tool failed for all configured providers");
    return result;
  };
}
