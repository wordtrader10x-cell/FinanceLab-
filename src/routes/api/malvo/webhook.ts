import { createFileRoute } from "@tanstack/react-router";
import { processMalvoWebhook } from "@/lib/open-finance/server";

export const Route = createFileRoute("/api/malvo/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const payload = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const secret =
          request.headers.get("x-malvo-webhook-secret") ??
          request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
          null;
        const result = await processMalvoWebhook(payload, secret);
        return Response.json(result, { status: result.ok ? 200 : 401 });
      },
    },
  },
});
