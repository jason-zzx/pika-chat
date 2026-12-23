import type { GenerationSummary } from "@/lib/schemas/generation";
import { getLiveGeneration } from "@/server/ai/generation-registry";
import {
  type GenerationRow,
  toGenerationSummary,
} from "@/server/services/generation.service";

/** The stored summary plus the approvals only the live turn knows about. */
export function liveGenerationSummary(row: GenerationRow): GenerationSummary {
  const summary = toGenerationSummary(row);
  const approvals = getLiveGeneration(row.id)?.approvals;
  if (approvals?.size) summary.pendingApprovalIds = [...approvals.keys()];
  return summary;
}
