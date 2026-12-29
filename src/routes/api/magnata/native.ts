import { createFileRoute } from "@tanstack/react-router";
import { requireUserId, UnauthorizedError } from "@/lib/auth/verify.server";
import { z } from "zod";
import { cleanTtsText } from "@/lib/magnata/logic";
import {
  handleNativeMagnata,
  nativeMagnataSchema,
  speakMagnataText,
  transcribeMagnataAudio,
} from "@/lib/magnata/server";

const nativeInputSchema = nativeMagnataSchema
  .extend({
    message: z.string().trim().min(1).max(4000).optional(),
    audioBase64: z.string().max(3_000_000).optional(),
  })
  .refine((value) => Boolean(value.message || value.audioBase64));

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
        const parsed = nativeInputSchema.safeParse(body);
        if (!parsed.success) {
          return Response.json({ error: "invalid" }, { status: 400 });
        }
        let message = parsed.data.message ?? "";
        let lowConfidence = false;
        if (!message && parsed.data.audioBase64) {
          const heard = await transcribeMagnataAudio(parsed.data.audioBase64);
          if (heard.error || !heard.transcript) {
            const reply = heard.error
              ? `Não consegui ouvir agora, senhor (erro ${heard.error}). Toque em mim para tentar de novo.`
              : "Não ouvi nada agora, senhor. Toque em mim e fale de novo.";
            const voice = await speakMagnataText(reply);
            return Response.json({ reply, spokenReply: cleanTtsText(reply), transcript: "", ...voice });
          }
          message = heard.transcript;
          lowConfidence = heard.lowConfidence;
        }
        const result = await handleNativeMagnata(
          userId,
          { ...parsed.data, message },
          { lowConfidence },
        );
        const voice = await speakMagnataText(result.reply);
        return Response.json({ ...result, spokenReply: cleanTtsText(result.reply), transcript: message, ...voice });
      },
    },
  },
});
