import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { formatBRL } from "@/lib/budget/model";
import {
  financeAnswer,
  greetingForHour,
  isGreeting,
  parseLaunchIntent,
  treatmentRequest,
  type FinanceSummary,
  type LaunchProposal,
  type Treatment,
} from "@/lib/magnata/logic";

/**
 * MAGNATA dentro do FinanceLab (teste pedido por Paulo, 28/12/2026).
 *
 * - Memória/histórico persistente por usuário em `magnata_messages`
 *   (migração 0003): sair e voltar não perde a conversa.
 * - Quem calcula entrada/saída/sobra é o FinanceLab (banco), nunca o modelo.
 * - Lançamento só é PROPOSTO aqui; gravar exige confirmação do usuário na tela.
 * - Cérebro de conversa geral: chave SÓ no servidor, variável
 *   `MAGNATA_API_KEY` (Groq) na Vercel — cliente nunca cola chave e a chave
 *   nunca vai no chat/código. Sem a variável, o app não quebra: responde o
 *   financeiro de verdade e diz honestamente que o cérebro não foi ligado.
 *   Opcionais: `MAGNATA_MODEL` (texto) e `MAGNATA_VISION_MODEL` (foto/print).
 */

export type MagnataMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  attachmentName: string | null;
  createdAt: string;
};

const monthSchema = z.string().regex(/^\d{4}-\d{2}$/);
const chatSchema = z.object({
  message: z.string().trim().max(4000),
  month: monthSchema,
  hour: z.number().int().min(0).max(23),
  attachmentName: z.string().max(200).optional(),
  // Foto/print em data URL, já reduzida no aparelho. Não é guardada no banco.
  attachmentDataUrl: z
    .string()
    .max(2_500_000)
    .regex(/^data:image\/(png|jpeg|webp);base64,/)
    .optional(),
});

async function readTreatment(userId: string): Promise<Treatment> {
  const sql = await getSql();
  const rows = await sql<{ treatment: string }>`
    SELECT treatment FROM magnata_preferences WHERE user_id = ${userId}
  `;
  return rows[0]?.treatment === "madame" ? "madame" : "senhor";
}

async function saveTreatment(userId: string, treatment: Treatment) {
  const sql = await getSql();
  await sql`
    INSERT INTO magnata_preferences (user_id, treatment, updated_at)
    VALUES (${userId}, ${treatment}, now())
    ON CONFLICT (user_id) DO UPDATE SET treatment = EXCLUDED.treatment, updated_at = now()
  `;
}

async function readHistory(userId: string, limit = 60): Promise<MagnataMessage[]> {
  const sql = await getSql();
  const rows = await sql<{
    id: string;
    role: "user" | "assistant";
    content: string;
    attachment_name: string | null;
    created_at: string;
  }>`
    SELECT id, role, content, attachment_name, created_at
    FROM magnata_messages WHERE user_id = ${userId}
    ORDER BY created_at DESC LIMIT ${limit}
  `;
  return rows.reverse().map((row) => ({
    id: row.id,
    role: row.role,
    content: row.content,
    attachmentName: row.attachment_name,
    createdAt: String(row.created_at),
  }));
}

async function appendMessage(
  userId: string,
  role: "user" | "assistant",
  content: string,
  attachmentName: string | null = null,
): Promise<MagnataMessage> {
  const sql = await getSql();
  const id = crypto.randomUUID();
  const rows = await sql<{ created_at: string }>`
    INSERT INTO magnata_messages (id, user_id, role, content, attachment_name)
    VALUES (${id}, ${userId}, ${role}, ${content}, ${attachmentName})
    RETURNING created_at
  `;
  return { id, role, content, attachmentName, createdAt: String(rows[0]?.created_at ?? new Date().toISOString()) };
}

/** Resumo do mês calculado pelo FinanceLab a partir do banco do usuário. */
async function financeSummary(userId: string, month: string): Promise<FinanceSummary> {
  const sql = await getSql();
  const rows = await sql<{ kind: string; total: number; count: number }>`
    SELECT kind, COALESCE(SUM(amount_cents), 0)::int AS total, count(*)::int AS count
    FROM budget_transactions
    WHERE user_id = ${userId} AND to_char(transaction_date, 'YYYY-MM') = ${month}
    GROUP BY kind
  `;
  const goalRows = await sql<{ amount_cents: number }>`
    SELECT amount_cents FROM budget_month_goals
    WHERE user_id = ${userId} AND month_key = ${month}
  `;
  const incomeCents = Number(rows.find((r) => r.kind === "income")?.total ?? 0);
  const expenseCents = Number(rows.find((r) => r.kind === "expense")?.total ?? 0);
  return {
    month,
    incomeCents,
    expenseCents,
    balanceCents: incomeCents - expenseCents,
    goalCents: Number(goalRows[0]?.amount_cents ?? 0),
    transactionCount: rows.reduce((acc, r) => acc + Number(r.count), 0),
  };
}

export const loadMagnata = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ month: monthSchema }).parse(input))
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const [history, treatment, summary] = await Promise.all([
      readHistory(context.userId),
      readTreatment(context.userId),
      financeSummary(context.userId, data.month),
    ]);
    return { history, treatment, summary, brainConfigured: Boolean(process.env.MAGNATA_API_KEY?.trim()) };
  });

export const setMagnataTreatment = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ treatment: z.enum(["senhor", "madame"]) }).parse(input))
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    await saveTreatment(context.userId, data.treatment);
    return { treatment: data.treatment };
  });

export const clearMagnataHistory = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const sql = await getSql();
    await sql`DELETE FROM magnata_messages WHERE user_id = ${context.userId}`;
    return { ok: true };
  });

/** Registra no histórico um fato confirmado na tela (ex.: lançamento gravado). */
export const recordMagnataNote = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ content: z.string().trim().min(1).max(1000) }).parse(input))
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => appendMessage(context.userId, "assistant", data.content));

async function askBrain(params: {
  history: MagnataMessage[];
  message: string;
  summary: FinanceSummary;
  treatment: Treatment;
  attachmentDataUrl?: string;
}): Promise<string | null> {
  const apiKey = process.env.MAGNATA_API_KEY?.trim();
  if (!apiKey) return null;
  const { history, message, summary, treatment, attachmentDataUrl } = params;
  const model = attachmentDataUrl
    ? process.env.MAGNATA_VISION_MODEL?.trim() || "meta-llama/llama-4-scout-17b-16e-instruct"
    : process.env.MAGNATA_MODEL?.trim() || "llama-3.3-70b-versatile";

  const system = [
    "Você é o MAGNATA, assistente do FinanceLab, mordomo calmo e direto. Responda em português brasileiro, curto (1 a 3 frases), chamando o usuário de " + treatment + ".",
    "Números do dinheiro vêm SÓ deste resumo calculado pelo FinanceLab; nunca invente valor:",
    `Mês ${summary.month}: entradas ${formatBRL(summary.incomeCents)}, saídas ${formatBRL(summary.expenseCents)}, saldo ${formatBRL(summary.balanceCents)}, meta ${formatBRL(summary.goalCents)}, ${summary.transactionCount} lançamento(s).`,
    "Você NÃO grava lançamento: se pedirem para lançar, diga o valor e peça confirmação na tela.",
    "Se a foto for comprovante/boleto, leia valor e descrição e proponha o lançamento pedindo confirmação; se não der para ler, diga que não conseguiu ler.",
    "Não prometa ganho, não dê conselho de investimento como certeza, não peça senha nem chave.",
  ].join("\n");

  const userContent = attachmentDataUrl
    ? [
        { type: "text", text: message || "Veja esta imagem, por favor." },
        { type: "image_url", image_url: { url: attachmentDataUrl } },
      ]
    : message;

  try {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        temperature: 0.4,
        max_tokens: 400,
        messages: [
          { role: "system", content: system },
          ...history.slice(-12).map((m) => ({ role: m.role, content: m.content })),
          { role: "user", content: userContent },
        ],
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) return null;
    const json = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = json.choices?.[0]?.message?.content?.trim();
    return text || null;
  } catch {
    return null;
  }
}

export type MagnataReply = {
  userMessage: MagnataMessage;
  assistantMessage: MagnataMessage;
  treatment: Treatment;
  summary: FinanceSummary;
  proposal: LaunchProposal | null;
  brainConfigured: boolean;
};

export const magnataChat = createServerFn({ method: "POST" })
  .validator((input: unknown) => chatSchema.parse(input))
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<MagnataReply> => {
    const userId = context.userId;
    let treatment = await readTreatment(userId);
    const summary = await financeSummary(userId, data.month);
    const brainConfigured = Boolean(process.env.MAGNATA_API_KEY?.trim());
    const historyBefore = await readHistory(userId, 30);

    const userMessage = await appendMessage(
      userId,
      "user",
      data.message || (data.attachmentName ? `📎 ${data.attachmentName}` : ""),
      data.attachmentName ?? null,
    );

    let reply: string | null = null;
    let proposal: LaunchProposal | null = null;

    const wanted = treatmentRequest(data.message);
    if (wanted) {
      treatment = wanted;
      await saveTreatment(userId, wanted);
      reply = `Perfeitamente, ${treatment}. Passo a lhe tratar assim.`;
    }

    if (!reply) {
      proposal = parseLaunchIntent(data.message);
      if (proposal) {
        reply =
          proposal.kind === "expense"
            ? `Posso lançar a saída de ${formatBRL(proposal.amountCents)} em ${proposal.note}, ${treatment}? Confirme na tela e eu gravo.`
            : `Posso lançar a entrada de ${formatBRL(proposal.amountCents)} em ${proposal.note}, ${treatment}? Confirme na tela e eu gravo.`;
      }
    }

    if (!reply) reply = financeAnswer(data.message, summary, treatment);

    if (!reply && isGreeting(data.message) && !data.attachmentDataUrl) {
      reply =
        summary.transactionCount === 0
          ? `${greetingForHour(data.hour, treatment)} Estou no FinanceLab, com tudo zerado por enquanto. Pergunte quanto entrou, saiu ou sobra, ou peça para lançar um gasto.`
          : `${greetingForHour(data.hour, treatment)} Neste mês entraram ${formatBRL(summary.incomeCents)}, saíram ${formatBRL(summary.expenseCents)} e sobram ${formatBRL(summary.balanceCents)}. Como posso ajudar?`;
    }

    if (!reply) {
      reply = await askBrain({
        history: historyBefore,
        message: data.message,
        summary,
        treatment,
        attachmentDataUrl: data.attachmentDataUrl,
      });
    }

    if (!reply) {
      reply = data.attachmentDataUrl
        ? `Recebi a imagem, ${treatment}, mas meu cérebro de visão ainda não foi ligado no servidor, então não vou fingir que li. Me diga o valor e a descrição que eu proponho o lançamento para ${treatment === "madame" ? "a senhora" : "o senhor"} confirmar.`
        : brainConfigured
          ? `Não consegui responder agora, ${treatment} — o cérebro não retornou. O financeiro continua comigo: pergunte quanto entrou, saiu ou sobra.`
          : `Meu cérebro de conversa geral ainda não foi ligado no servidor, ${treatment} — falta a chave que só o dono configura lá, nunca aqui no app. Mas o dinheiro eu já conheço: pergunte quanto entrou, saiu ou sobra, ou peça para lançar um gasto.`;
    }

    const assistantMessage = await appendMessage(userId, "assistant", reply);
    return { userMessage, assistantMessage, treatment, summary, proposal, brainConfigured };
  });
