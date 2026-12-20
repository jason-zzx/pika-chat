import { requireParam } from "@/app/api/_lib/route-params";
import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { requireMember } from "@/server/auth/actor";
import { saveMcpServer } from "@/server/services/mcp.service";

export const POST = withErrorHandling(async (request, context) => {
  const actor = await requireMember(request.headers);
  const id = await requireParam(context, "id", "mcp.notFound");
  return Response.json(await saveMcpServer({ id }, actor), { headers: { "Cache-Control": "private, no-store" } });
});
