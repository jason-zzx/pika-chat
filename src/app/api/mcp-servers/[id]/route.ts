import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { mcpFieldsSchema } from "@/lib/schemas/mcp";
import { requireMember } from "@/server/auth/actor";
import { deleteMcpServer, saveMcpServer } from "@/server/services/mcp.service";

export const PATCH = withErrorHandling(async (request, context) => {
  const actor = await requireMember(request.headers);
  const id = await requireParam(context, "id", "mcp.notFound");
  const fields = mcpFieldsSchema.parse(await request.json());
  return Response.json(await saveMcpServer({ id, fields }, actor), { headers: { "Cache-Control": "private, no-store" } });
});

export const DELETE = withErrorHandling(async (request, context) => {
  const actor = await requireMember(request.headers);
  deleteMcpServer(await requireParam(context, "id", "mcp.notFound"), actor);
  return new Response(null, { status: 204 });
});
