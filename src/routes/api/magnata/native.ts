import { createFileRoute } from "@tanstack/react-router";
import { requireUserId, UnauthorizedError } from "@/lib/auth/verify.server";
import {
  handleNativeMagnata,
  nativeMagnataSchema,
  speakMagnataText,
} from "@/lib/magnata/server";

/**
 * Conversa do MAGNATA voando (APK): o serviço nativo chama com o
 * cookie de sessão do próprio usuário. Sem sessão válida, 401 —
 * nunca responde com dado de outra conta.
 */
export const Route = createFileRoute("/api/magnata/native")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        let userId: string;
        try {
          userId = await requireUserId();
        } catch (error) {
          if (error instanceof UnauthorizedError) {
            return Response.json({ error: "unauthorized" }, { status: 401 });
          }
          throw error;
        }
        const body = await request.json().catch(() => null);
        const parsed = nativeMagnataSchema.safeParse(body);
        if (!parsed.success) {
          return Response.json({ error: "invalid" }, { status: 400 });
        }
        const result = await handleNativeMagnata(userId, parsed.data);
        const voice = await speakMagnataText(result.reply);
        return Response.json({ ...result, ...voice });
      },
    },
  },
});
