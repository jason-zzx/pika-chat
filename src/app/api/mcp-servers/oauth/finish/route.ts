import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { mcpOAuthFinishSchema } from "@/lib/schemas/mcp";
import { requireMember } from "@/server/auth/actor";
import { finishMcpOAuth } from "@/server/services/mcp-oauth.service";

export const POST = withErrorHandling(async (request) => {
  const actor = await requireMember(request.headers);
  const { ticket } = mcpOAuthFinishSchema.parse(await request.json());
  return Response.json(await finishMcpOAuth(ticket, actor), { headers: { "Cache-Control": "private, no-store" } });
});
