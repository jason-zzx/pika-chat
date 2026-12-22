import "server-only";

import { newId } from "@/lib/id";
import type { McpApprovalDecision } from "@/lib/schemas/generation";
import { AppError } from "@/server/errors";
import type { GenerationRow } from "@/server/services/generation.service";
import { getLiveGeneration, publishChunk } from "./generation-registry";

const APPROVAL_MS = 10 * 60_000;
type Outcome = McpApprovalDecision | "timeout" | "cancelled";

export type PendingMcpApproval = {
  args: Record<string, unknown>;
  expiresAt: number;
  settle: (outcome: Outcome) => void;
};

/** The route supplies the member's owner-scoped row. No await between lookup
 * and consumption: a delayed timer can't extend the approval window, and
 * simultaneous decisions have exactly one winner. */
export function accessMcpApproval(
  row: GenerationRow | null, approvalId: string, decision?: McpApprovalDecision,
) {
  const pending = row?.status === "running" ? getLiveGeneration(row.id)?.approvals.get(approvalId) : undefined;
  if (!pending || pending.expiresAt <= Date.now()) {
    pending?.settle("timeout");
    throw new AppError("NOT_FOUND", 404, "mcp.approvalUnavailable");
  }
  if (!decision) return { arguments: pending.args };
  pending.settle(decision);
}

/** A call owns its own wait, independent of subscribers and provider tool IDs.
 * Nothing in the registry can replace the arguments the executor will send. */
export function requestMcpApproval(
  generationId: string, args: Record<string, unknown>, signal?: AbortSignal,
) {
  const live = getLiveGeneration(generationId);
  if (!live) return;
  const abort = signal ?? live.controller.signal;
  if (abort.aborted) return;

  const approvalId = newId();
  const expiresAt = Date.now() + APPROVAL_MS;
  const { promise: decision, resolve } = Promise.withResolvers<Outcome>();
  // The transient event is only an invalidation. Even an off-screen pool
  // entry can refresh the sidebar; the summary carries no tool details.
  const changed = () => publishChunk(live, { type: "data-approvals", data: null, transient: true });
  const settle = (outcome: Outcome) => {
    if (!live.approvals.delete(approvalId)) return;
    clearTimeout(timer);
    abort.removeEventListener("abort", cancel);
    resolve(outcome);
    changed();
  };
  const cancel = () => settle("cancelled");
  const timer = setTimeout(() => settle("timeout"), APPROVAL_MS);
  timer.unref?.();
  abort.addEventListener("abort", cancel, { once: true });
  live.approvals.set(approvalId, { args, expiresAt, settle });
  changed();
  return { approvalId, decision };
}
