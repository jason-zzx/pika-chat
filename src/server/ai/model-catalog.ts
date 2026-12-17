import "server-only";

import { onCatalogFailure } from "@/lib/ai/model-catalog";
import { logger } from "@/server/logger";

onCatalogFailure((info) => logger.warn(info, "models.dev catalog fetch failed"));

export * from "@/lib/ai/model-catalog";
