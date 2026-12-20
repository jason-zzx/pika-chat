import { withErrorHandling } from "@/app/api/_lib/with-error-handling";
import { mcpFieldsSchema } from "@/lib/schemas/mcp";
import { requireMember } from "@/server/auth/actor";
import { listMcpServers, saveMcpServer } from "@/server/services/mcp.service";

const headers = { "Cache-Control": "private, no-store" };

export const GET = withErrorHandling(async (request) => {
  const actor = await requireMember(request.headers);
  return Response.json(listMcpServers(actor), { headers });
});

export const POST = withErrorHandling(async (request) => {
  const actor = await requireMember(request.headers);
  const fields = mcpFieldsSchema.parse(await request.json());
  return Response.json(await saveMcpServer(fields, actor), { status: 201, headers });
});
