import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { mcpApprovalDecisionSchema } from "@/lib/schemas/generation";
import { accessMcpApproval } from "@/server/ai/mcp-approval";
import { requireMember } from "@/server/auth/actor";
import { findGenerationForActor } from "@/server/services/generation.service";

const headers = { "Cache-Control": "private, no-store" };
const handleApproval = withErrorHandling(async (request, context) => {
  const actor = await requireMember(request.headers);
  const id = await requireParam(context, "id", "generation.notFound");
  const approvalId = await requireParam(context, "approvalId", "mcp.approvalUnavailable");
  const input = request.method === "POST" ? mcpApprovalDecisionSchema.parse(await request.json()) : null;
  const row = await findGenerationForActor(id, actor);
  const detail = accessMcpApproval(row, approvalId, input?.decision);
  return detail ? Response.json(detail, { headers }) : new Response(null, { status: 204, headers });
});

export { handleApproval as GET, handleApproval as POST };
