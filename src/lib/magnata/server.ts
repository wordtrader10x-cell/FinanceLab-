import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { formatBRL } from "@/lib/budget/model";
import {
  capabilitiesAnswer,
  financeAnswer,
  greetingForHour,
  isCapabilityQuestion,
  isGreeting,
  localButlerReply,
  lojaAnswer,
  memoryAnswer,
  normalize,
  sanitizeHistory,
  ttsRequestBody,
  parseLaunchIntent,
  proactiveAlert,
  screenAnswer,
  treatmentRequest,
  type FinanceSummary,
  type LaunchProposal,
  type LojaContext,
  type ScreenContext,
  type Treatment,
} from "@/lib/magnata/logic";
import { dayReport, readProducts, readReceivables, upsertProduct } from "@/lib/loja/server";
import { lojaAlerts, marginWarning, openReceivablesTotal, parseProductCommand } from "@/lib/loja/logic";
import { todayISO } from "@/lib/budget/model";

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
 *   financeiro de verdade e conversa local natural, sem mensagem técnica
 *   de chave/servidor para o cliente (reprovação de Paulo, 28/12/2026).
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
  // O que está visível na tela do usuário: o MAGNATA enxerga sem print.
  screen: z.string().max(80).optional(),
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
  return sanitizeHistory(rows.reverse()).map((row) => ({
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

async function lojaContext(userId: string): Promise<LojaContext> {
  try {
    const today = todayISO();
    const [products, receivables, report] = await Promise.all([
      readProducts(userId),
      readReceivables(userId),
      dayReport(userId, today),
    ]);
    const alerts = lojaAlerts(products, receivables, today);
    return {
      productCount: products.length,
      lowStock: alerts.filter((a) => a.kind === "estoque").map((a) => a.text.replace(/\.$/, "")),
      stale: alerts.filter((a) => a.kind === "parado").map((a) => a.text.replace(/\.$/, "")),
      openFiadoCents: openReceivablesTotal(receivables),
      overdueFiado: alerts.filter((a) => a.kind === "fiado").map((a) => a.text.replace(/\.$/, "")),
      soldTodayCents: report.soldCents,
      profitTodayCents: report.profitCents,
      salesToday: report.salesCount,
    };
  } catch {
    return { productCount: 0, lowStock: [], stale: [], openFiadoCents: 0, overdueFiado: [], soldTodayCents: 0, profitTodayCents: 0, salesToday: 0 };
  }
}

export const loadMagnata = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ month: monthSchema }).parse(input))
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const [history, treatment, summary, loja] = await Promise.all([
      readHistory(context.userId),
      readTreatment(context.userId),
      financeSummary(context.userId, data.month),
      lojaContext(context.userId),
    ]);
    return {
      history,
      treatment,
      summary,
      loja,
      alert: proactiveAlert(summary, loja, treatment),
      brainConfigured: Boolean(process.env.MAGNATA_API_KEY?.trim()),
    };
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
  screen?: ScreenContext;
  loja?: LojaContext;
}): Promise<string | null> {
  const apiKey = process.env.MAGNATA_API_KEY?.trim();
  if (!apiKey) return null;
  const { history, message, summary, treatment, attachmentDataUrl, screen, loja } = params;
  const model = attachmentDataUrl
    ? process.env.MAGNATA_VISION_MODEL?.trim() || "qwen/qwen3.8-27b"
    : process.env.MAGNATA_MODEL?.trim() || "openai/gpt-oss-120b";

  const system = [
    "Você é o MAGNATA, assistente do FinanceLab, mordomo calmo e direto. Responda em português brasileiro, curto (1 a 3 frases), chamando o usuário de " + treatment + ".",
    "Números do dinheiro vêm SÓ deste resumo calculado pelo FinanceLab; nunca invente valor:",
    `Mês ${summary.month}: entradas ${formatBRL(summary.incomeCents)}, saídas ${formatBRL(summary.expenseCents)}, saldo ${formatBRL(summary.balanceCents)}, meta ${formatBRL(summary.goalCents)}, ${summary.transactionCount} lançamento(s).`,
    "Você NÃO grava lançamento: se pedirem para lançar, diga o valor e peça confirmação na tela.",
    "Se houver imagem, DESCREVA primeiro o que você vê nela (objetos, texto, valores), de verdade, sem fingir. Se for comprovante/boleto, leia valor e descrição e proponha o lançamento pedindo confirmação; se não der para ler, diga que não conseguiu ler.",
    "Memória persistente: o histórico abaixo é a conversa real com este cliente. Retome de onde pararam, lembre os últimos passos e não peça para repetir o que já foi dito.",
    "Responda qualquer dúvida do cliente, não só finanças, como assistente pessoal financeiro.",
    "Responda a pergunta que foi feita. Não despeje os números do mês se o cliente não perguntou por eles; use os números só quando forem o assunto.",
    "Capacidades reais de hoje (não invente função): conversa por voz em ligação; entradas, saídas, sobra e meta com números reais; lançar entrada/gasto por voz ou texto com confirmação; ler e descrever imagem/comprovante anexado; loja com QR Code/código de barras, estoque, venda com baixa e QR Pix na chave do usuário; caderneta de fiado com cobrança educada no WhatsApp e Pix direto na chave do usuário, sem segurar dinheiro; memória da conversa retomando de onde pararam. Open Finance está chegando e ainda não está ligado nesta conta: nunca finja conexão bancária. Voar por cima de outros apps é só no aplicativo instalado com permissões aceitas; na web, você fica dentro do FinanceLab.",
    "Não prometa ganho, não dê conselho de investimento como certeza, não peça senha nem chave.",
    screen ? `Tela visível do usuário: ${screen.screen}, mês ${screen.month}. Você enxerga essa tela; responda sobre ela sem pedir print.` : "",
    loja ? `Loja/fiado reais: ${loja.productCount} produto(s), ${formatBRL(loja.openFiadoCents)} a receber, vendas de hoje ${formatBRL(loja.soldTodayCents)}.` : "",
    "Nunca mencione chave, servidor, modelo ou configuração interna para o cliente.",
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
          ...sanitizeHistory(history).slice(-24).map((m) => ({ role: m.role, content: m.content })),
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
    const loja = await lojaContext(userId);
    const screen: ScreenContext = {
      screen: data.screen?.trim() || "orçamento do mês",
      month: data.month,
      incomeCents: summary.incomeCents,
      expenseCents: summary.expenseCents,
      balanceCents: summary.balanceCents,
      goalCents: summary.goalCents,
      transactionCount: summary.transactionCount,
    };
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

    // Imagem anexada vai PRIMEIRO ao modelo de visão e é descrita
    // (Paulo, 28/12 15:17: print da própria tela não foi descrito —
    // modelo antigo desligado + roteamento local roubando). Falha
    // vira mensagem honesta curta, nunca outra resposta.
    if (!reply && data.attachmentDataUrl) {
      reply = await askBrain({
        history: historyBefore,
        message: data.message || "Descreva o que você vê nesta imagem, por favor.",
        summary,
        treatment,
        attachmentDataUrl: data.attachmentDataUrl,
        screen,
        loja,
      });
      if (!reply) {
        reply = `Não consegui ler essa imagem agora, ${treatment} — não vou fingir que li. Tente de novo em instantes, ou me diga o que é.`;
      }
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

    if (!reply) {
      const productCmd = parseProductCommand(data.message);
      if (productCmd) {
        await upsertProduct(userId, productCmd);
        const warning = marginWarning(productCmd.costCents, productCmd.priceCents);
        reply = `Produto cadastrado, ${treatment}: ${productCmd.name}, custo ${formatBRL(productCmd.costCents)}, preço ${formatBRL(productCmd.priceCents)}, estoque ${productCmd.stock}.${warning ? ` ${warning}` : " Margem saudável."}`;
      }
    }
    // Capacidades/conversa geral vão ao cérebro com contexto — nunca
    // roubadas pelo resumo financeiro local (Paulo, 28/12/2026 15:13:
    // "faz um resumo do que vc pode fazer" respondeu só os números).
    if (!reply && isCapabilityQuestion(data.message) && !data.attachmentDataUrl) {
      reply =
        (await askBrain({
          history: historyBefore,
          message: data.message,
          summary,
          treatment,
          screen,
          loja,
        })) ?? capabilitiesAnswer(treatment);
    }
    if (!reply) reply = screenAnswer(data.message, screen, treatment);
    if (!reply) reply = lojaAnswer(data.message, loja, treatment);
    if (!reply && /(aviso|novidade|algo (errado|importante)|me avisa)/.test(normalize(data.message))) {
      reply = proactiveAlert(summary, loja, treatment) ?? `Nada urgente por aqui, ${treatment}. Dinheiro, estoque e caderneta sem alerta agora.`;
    }
    if (!reply) reply = financeAnswer(data.message, summary, treatment);

    if (!reply && isGreeting(data.message) && !data.attachmentDataUrl) {
      reply =
        summary.transactionCount === 0
          ? `${greetingForHour(data.hour, treatment)} Estou no FinanceLab, com tudo zerado por enquanto. Pergunte quanto entrou, saiu ou sobra, ou peça para lançar um gasto.`
          : `${greetingForHour(data.hour, treatment)} Neste mês entraram ${formatBRL(summary.incomeCents)}, saíram ${formatBRL(summary.expenseCents)} e sobram ${formatBRL(summary.balanceCents)}. Como posso ajudar?`;
    }

    if (!reply) reply = memoryAnswer(data.message, historyBefore, treatment);

    if (!reply) {
      reply = await askBrain({
        history: historyBefore,
        message: data.message,
        summary,
        treatment,
        attachmentDataUrl: data.attachmentDataUrl,
        screen,
        loja,
      });
    }

    if (!reply) {
      // Sem cérebro externo (ou ele falhou): conversa local natural e útil.
      // Nenhuma mensagem técnica de chave/servidor chega ao cliente.
      reply = localButlerReply(data.message, summary, treatment, data.hour);
    }

    const assistantMessage = await appendMessage(userId, "assistant", reply);
    return { userMessage, assistantMessage, treatment, summary, proposal, brainConfigured };
  });

/**
 * Voz grave de resposta gerada no servidor (Groq TTS, mesma chave do
 * cérebro). Devolve áudio pronto para o app tocar; sem chave ou com
 * falha, devolve null e o app mostra o texto — nunca cai para a voz
 * robótica/feminina do navegador.
 */
export const magnataSpeak = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ text: z.string().trim().min(1).max(1000) }).parse(input),
  )
  .middleware([authMiddleware])
  .handler(async ({ data }): Promise<{ audioBase64: string | null }> => {
    const apiKey = process.env.MAGNATA_API_KEY?.trim();
    if (!apiKey) return { audioBase64: null };
    try {
      const response = await fetch("https://api.groq.com/openai/v1/audio/speech", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify(ttsRequestBody(data.text, process.env)),
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) return { audioBase64: null };
      const buffer = Buffer.from(await response.arrayBuffer());
      if (buffer.length === 0) return { audioBase64: null };
      return { audioBase64: buffer.toString("base64") };
    } catch {
      return { audioBase64: null };
    }
  });
