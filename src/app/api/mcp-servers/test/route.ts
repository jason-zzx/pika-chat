import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { mcpTestSchema } from "@/lib/schemas/mcp";
import { requireMember } from "@/server/auth/actor";
import { testMcpServer } from "@/server/services/mcp.service";

export const POST = withErrorHandling(async (request) => {
  const actor = await requireMember(request.headers);
  const tools = await testMcpServer(mcpTestSchema.parse(await request.json()), actor);
  return Response.json(tools, { headers: { "Cache-Control": "private, no-store" } });
});
