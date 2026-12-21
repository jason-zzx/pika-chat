import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { mcpOAuthStartSchema } from "@/lib/schemas/mcp";
import { requireMember } from "@/server/auth/actor";
import { startMcpOAuth } from "@/server/services/mcp-oauth.service";

export const POST = withErrorHandling(async (request) => {
  const actor = await requireMember(request.headers);
  const input = mcpOAuthStartSchema.parse(await request.json());
  return Response.json(await startMcpOAuth(input, actor), { headers: { "Cache-Control": "private, no-store" } });
});
