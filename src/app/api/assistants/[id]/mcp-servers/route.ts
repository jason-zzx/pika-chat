import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { mcpGrantsSchema } from "@/lib/schemas/mcp";
import { requireMember } from "@/server/auth/actor";
import { listMcpGrants, setMcpGrants } from "@/server/services/mcp.service";

export const GET = withErrorHandling(async (request, context) => {
  const actor = await requireMember(request.headers);
  const id = await requireParam(context, "id", "assistant.notFound");
  return Response.json(listMcpGrants(id, actor), { headers: { "Cache-Control": "private, no-store" } });
});

export const PATCH = withErrorHandling(async (request, context) => {
  const actor = await requireMember(request.headers);
  const id = await requireParam(context, "id", "assistant.notFound");
  setMcpGrants(id, mcpGrantsSchema.parse(await request.json()), actor);
  return new Response(null, { status: 204 });
});
