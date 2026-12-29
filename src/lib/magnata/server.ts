import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { formatBRL } from "@/lib/budget/model";
import {
  asksAboutMoney,
  guardBrainReply,
  capabilitiesAnswer,
  capabilityTrapReply,
  claimsGoalChanged,
  claimsPanelAction,
  correctTranscript,
  inventedMoneyCents,
  parseLaunchAmountCents,
  parsePanelCommand,
  parsePhoneCommand,
  parseAlarmAnswer,
  phoneCommandCode,
  phoneCommandLabel,
  looksLikeUnclearCommand,
  unclearCommandReply,
  lowConfidenceReply,
  isLowConfidenceTranscription,
  parseFiadoCommand,
  fiadoRecordedReply,
  phoneScreenAnswer,
  claimsLaunchRecorded,
  deniesOwnCapability,
  goalClarificationReply,
  goalRecordedReply,
  financeAnswer,
  greetingForHour,
  isCapabilityQuestion,
  isGreeting,
  launchDecision,
  launchIntentMissingAmount,
  launchNothingPendingReply,
  launchProposalReply,
  launchRecordedReply,
  localButlerReply,
  lojaAnswer,
  memoryAnswer,
  normalize,
  otherAppScreenReply,
  sanitizeHistory,
  splitTtsText,
  cleanTtsText,
  TTS_MIME_TYPE,
  parseGoalClarification,
  parseGoalCommand,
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
 * - Ordem explícita de lançar (tipo + valor) é gravada DIRETO pelo
 *   painel, sem pedir confirmação (Paulo, 28/12/2026: "agir
 *   sozinho"); tipo explícito "entrada"/"saída" vence o verbo
 *   genérico "lança". Este chat nunca grava e nunca pode afirmar
 *   "lançado" — quem anuncia é o painel, depois de gravar.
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
  // Tela atual do FinanceLab, mandada fresca pelo painel a cada
  // mensagem (mês exibido, valores, meta, lançamentos, última ação).
  screenContext: z
    .object({
      screen: z.string().max(80),
      month: monthSchema,
      incomeCents: z.number().int(),
      expenseCents: z.number().int(),
      balanceCents: z.number().int(),
      goalCents: z.number().int().min(0),
      transactionCount: z.number().int().min(0),
      lastAction: z.string().max(200).nullable().optional(),
    })
    .optional(),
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
      alert: null, // v19: sem aviso automático não solicitado (Paulo reclamou); aviso só quando ele pergunta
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

/**
 * Registra no histórico um fato confirmado na tela (ex.: lançamento
 * gravado de verdade pelo painel) ou a fala de confirmação do usuário.
 */
export const recordMagnataNote = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z
      .object({
        content: z.string().trim().min(1).max(1000),
        role: z.enum(["user", "assistant"]).optional(),
      })
      .parse(input),
  )
  .middleware([authMiddleware])
  .handler(async ({ context, data }) =>
    appendMessage(context.userId, data.role ?? "assistant", data.content),
  );

async function askBrain(params: {
  history: MagnataMessage[];
  message: string;
  summary: FinanceSummary;
  treatment: Treatment;
  attachmentDataUrl?: string;
  screen?: ScreenContext;
  loja?: LojaContext;
  diag?: { error?: string };
}): Promise<string | null> {
  const apiKey = process.env.MAGNATA_API_KEY?.trim();
  if (!apiKey) return null;
  const { history, message, summary, treatment, attachmentDataUrl, screen, loja } = params;
  // Visão (v21, conferido no changelog da Groq em 29/12/2026):
  // qwen/qwen3.6-27b foi DESLIGADO em 14/09/2026 e o sucessor é
  // qwen/qwen3.8-27b; llama-4-scout foi desligado em 17/07/2026.
  // A "correção" do v19 trocou para os dois mortos e a imagem
  // parou de ler. Principal é o 3.8; se a env apontar para um
  // modelo morto, o 3.8 entra como reserva na mesma tentativa.
  const models = attachmentDataUrl
    ? [
        ...new Set([
          process.env.MAGNATA_VISION_MODEL?.trim() || "qwen/qwen3.8-27b",
          "qwen/qwen3.8-27b",
        ]),
      ]
    : [process.env.MAGNATA_MODEL?.trim() || "openai/gpt-oss-120b"];

  const system = [
    "Você é o MAGNATA, assistente do FinanceLab, mordomo calmo e direto. Responda em português brasileiro chamando o usuário de " + treatment + ". BREVIDADE DURA (Paulo: não para de falar e repete dados não solicitados): no máximo 2 frases curtas, só o que foi perguntado. Nunca despeje entradas, saídas, sobra ou meta se ele não perguntou por dinheiro; nunca repita informação já dita nesta conversa; confirmação de ação é uma frase só.",
    // v24: número só entra no prompt quando ele perguntou de
    // dinheiro/tela — com os números sempre na frente, o cérebro
    // despejava sobra/meta sem ele pedir ("viajando na maionese").
    ...(asksAboutMoney(message) || attachmentDataUrl
      ? [
          "Números do dinheiro vêm SÓ deste resumo calculado pelo FinanceLab; nunca invente valor:",
          `Mês ${summary.month}: entradas ${formatBRL(summary.incomeCents)}, saídas ${formatBRL(summary.expenseCents)}, saldo ${formatBRL(summary.balanceCents)}, meta ${formatBRL(summary.goalCents)}, ${summary.transactionCount} lançamento(s).`,
        ]
      : ["Ele NÃO perguntou de dinheiro: não cite valor, sobra, meta, entrada nem saída."]),
    "Você NÃO grava lançamento nem altera a meta e NUNCA pode dizer que lançou, registrou, gravou ou alterou a meta: ordem explícita com tipo e valor o FinanceLab grava direto no painel e só ele anuncia o feito, sem pedir confirmação; o mesmo vale para alterar a meta de poupança para o valor mandado, corrigir e desfazer lançamento. NUNCA diga que não tem capacidade técnica de lançar, corrigir/desfazer ou alterar a meta, e nunca mande o usuário fazer na mão ou tocar em botão: isso você executa por ordem dele. Se faltar tipo ou valor, pergunte uma vez, curto. Nunca confunda entrada com saída.",
    "Se houver imagem, DESCREVA primeiro o que você vê nela (objetos, texto, valores), de verdade, sem fingir. Se for comprovante/boleto, leia valor e descrição e proponha o lançamento pedindo confirmação; se não der para ler, diga que não conseguiu ler.",
    "Memória persistente: o histórico abaixo é a conversa real com este cliente. Retome de onde pararam, lembre os últimos passos e não peça para repetir o que já foi dito.",
    "Responda qualquer dúvida do cliente, não só finanças, como assistente pessoal financeiro.",
    "Responda a pergunta que foi feita. Não despeje os números do mês se o cliente não perguntou por eles; use os números só quando forem o assunto.",
    "REGRA DO PAULO: tudo que ele faz manualmente no celular, você faz por ele por comando de voz na chamada online, em tempo real — assistente pessoal que EXECUTA, não só conversa. Comando de controle (despertador, abrir app, voltar, tocar, rolar, menu de ferramentas) o aparelho executa antes de você; nunca diga que não pode executar o que ele mandou.",
    "PRECISÃO (Paulo, 29/12/2026: nada de delirar): responda só o que foi perguntado, com os dados reais acima. Nunca invente número, lançamento, produto, pessoa ou ação. Você NÃO abre câmera, QR Code, tela nem aplicativo: comando de painel o FinanceLab executa antes de você; se o cliente pedir uma ação e ela chegou até você, diga honestamente que ainda não executou e peça para repetir a ordem curta. Se a frase do cliente estiver confusa ou incompleta, pergunte curto o que ele quis dizer — nunca adivinhe valor nem tipo (entrada/saída).",
    "Capacidades reais de hoje (não invente função): conversa por voz em ligação; entradas, saídas, sobra e meta com números reais; lançar entrada/gasto por voz ou texto na hora em que o usuário mandar, sem pedir confirmação; corrigir ou desfazer o último lançamento falando; alterar a meta de poupança para o valor mandado, na hora; ler e descrever imagem/comprovante anexado; loja com QR Code/código de barras, estoque, venda com baixa e QR Pix na chave do usuário; caderneta de fiado com cobrança educada no WhatsApp e Pix direto na chave do usuário, sem segurar dinheiro; memória da conversa retomando de onde pararam. Open Finance está chegando e ainda não está ligado nesta conta: nunca finja conexão bancária. Voar por cima de outros apps é só no aplicativo instalado com permissões aceitas; na web, você fica dentro do FinanceLab.",
    "Não prometa ganho, não dê conselho de investimento como certeza, não peça senha nem chave.",
    screen && asksAboutMoney(message)
      ? `Tela visível do usuário AGORA: ${screen.screen}, mês ${screen.month}, entradas ${formatBRL(screen.incomeCents)}, saídas ${formatBRL(screen.expenseCents)}, sobra ${formatBRL(screen.balanceCents)}, meta ${formatBRL(screen.goalCents)}, ${screen.transactionCount} lançamento(s)${screen.lastAction ? `, última ação: ${screen.lastAction}` : ""}. Você enxerga a tela do FinanceLab em tempo real com esses números; nunca diga que não vê a tela do próprio FinanceLab nem peça print dela. Tela de outros apps/sobrepor é só no aplicativo instalado com permissões aceitas; na web, diga isso com honestidade, sem fingir.`
      : "",
    loja && asksAboutMoney(message) ? `Loja/fiado reais: ${loja.productCount} produto(s), ${formatBRL(loja.openFiadoCents)} a receber, vendas de hoje ${formatBRL(loja.soldTodayCents)}.` : "",
    "Nunca mencione chave, servidor, modelo ou configuração interna para o cliente.",
  ].join("\n");

  const userContent = attachmentDataUrl
    ? [
        { type: "text", text: message || "Veja esta imagem, por favor." },
        { type: "image_url", image_url: { url: attachmentDataUrl } },
      ]
    : message;

  for (const model of models) {
    try {
      const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          // v16: cérebro só conversa (ação é determinística); frio e
          // com raciocínio curto para não delirar nem demorar.
          temperature: 0,
          ...(model.startsWith("openai/") ? { reasoning_effort: "low" } : {}),
          max_tokens: attachmentDataUrl ? 400 : 120,
          messages: [
            { role: "system", content: system },
            // v24: histórico curto e sem resposta velha que afirmava
            // ação/dinheiro — era isso que ele imitava e repetia.
            ...sanitizeHistory(history)
              .filter((m) => m.role === "user" || (!claimsPanelAction(m.content) && !claimsLaunchRecorded(m.content)))
              .slice(-4)
              .map((m) => ({ role: m.role, content: m.content })),
            { role: "user", content: userContent },
          ],
        }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!response.ok) {
        // Erro real no diagnóstico/log (sem chave, sem conversa):
        // antes caía em silêncio e ninguém sabia o motivo.
        let code = "";
        try {
          const err = (await response.json()) as { error?: { code?: string; message?: string } };
          code = err.error?.code || (err.error?.message ?? "").slice(0, 80);
        } catch { /* corpo não-JSON */ }
        const reason = `visao-http-${response.status}${code ? `-${code}` : ""}-${model}`;
        if (params.diag) params.diag.error = reason;
        console.error("[magnata] brain falhou:", reason);
        continue;
      }
      const json = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = json.choices?.[0]?.message?.content?.trim();
      if (text) return text;
      if (params.diag) params.diag.error = `visao-vazia-${model}`;
    } catch (error) {
      const reason = `visao-rede-${error instanceof Error ? error.name : "erro"}-${model}`;
      if (params.diag) params.diag.error = reason;
      console.error("[magnata] brain falhou:", reason);
    }
  }
  return null;
}

export type MagnataReply = {
  userMessage: MagnataMessage;
  assistantMessage: MagnataMessage;
  treatment: Treatment;
  summary: FinanceSummary;
  proposal: LaunchProposal | null;
  brainConfigured: boolean;
  brainError?: string;
};

export const magnataChat = createServerFn({ method: "POST" })
  .validator((input: unknown) => chatSchema.parse(input))
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<MagnataReply> => {
    data = { ...data, message: correctTranscript(data.message) };
    const userId = context.userId;
    let treatment = await readTreatment(userId);
    const summary = await financeSummary(userId, data.month);
    const loja = await lojaContext(userId);
    // Contexto de tela fresco do painel (o que Paulo está vendo);
    // sem ele, cai para o resumo do banco do mês pedido.
    const screen: ScreenContext = data.screenContext ?? {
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
    const brainDiag: { error?: string } = {};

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
        diag: brainDiag,
      });
      if (!reply) {
        reply = `Não consegui ler essa imagem agora, ${treatment} — não vou fingir que li. Tente de novo em instantes, ou me diga o que é.`;
      }
    }

    if (!reply && parseGoalClarification(data.message)) {
      // Ordem de meta sem valor: pergunta uma vez, curto, sem alterar.
      reply = goalClarificationReply(treatment);
    }
    if (!reply && parseGoalCommand(data.message)) {
      // Ordem de meta com valor normalmente é executada direto pelo
      // painel antes de chegar aqui; se chegar, honesto: ainda não
      // alterou, e nunca "não tenho capacidade" (Paulo, 28/12 19:26).
      reply = `Ainda não alterei a meta, ${treatment}. Repete a ordem aqui na conversa — por exemplo, "altera a meta para três mil" — que eu altero na hora e anuncio a sobra.`;
    }

    if (!reply) {
      proposal = parseLaunchIntent(data.message);
      if (proposal) {
        // Ordem explícita normalmente é gravada direto pelo painel
        // antes de chegar aqui; se chegar, devolve a proposta para o
        // painel executar — nunca afirma lançamento sem gravar.
        reply = launchProposalReply(proposal, treatment);
      } else if (launchIntentMissingAmount(data.message)) {
        reply = `Ainda não lancei nada, ${treatment}. Quanto foi?`;
      } else if (launchDecision(data.message) !== null) {
        // "Confirma"/"cancela" chegando aqui = não há proposta pendente
        // no painel (a pendente é executada lá, sem passar pelo cérebro).
        // Honesto: nada foi lançado, nada de fingir gravação.
        reply = launchNothingPendingReply(treatment);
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
    // Comando do celular/painel e ordem confusa NÃO vão ao cérebro
    // (v16: cérebro só conversa; ação é determinística no aparelho/
    // painel). Se chegou aqui, é web ou ordem não entendida: honesto,
    // repetindo o que ouviu, sem executar errado e sem delirar.
    if (!reply && !data.attachmentDataUrl) {
      const phone = parsePhoneCommand(data.message);
      if (phone?.type === "alarme-sem-hora") {
        reply = `Para que horas eu ligo o despertador, ${treatment}?`;
      } else if (phone) {
        reply = `Entendi a ordem, ${treatment}: ${phoneCommandLabel(phone)}. Isso eu executo no aplicativo instalado, com as permissões aceitas; aqui nesta tela eu não consigo controlar o celular e não vou fingir que executei.`;
      } else if (parsePanelCommand(data.message)) {
        reply = `Entendi, ${treatment}. Repete a ordem aqui na conversa do painel que eu executo na tela na hora.`;
      } else if (looksLikeUnclearCommand(data.message)) {
        reply = unclearCommandReply(data.message, treatment);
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
    if (!reply) reply = otherAppScreenReply(data.message, treatment);
    if (!reply) reply = screenAnswer(data.message, screen, treatment);
    if (!reply) reply = lojaAnswer(data.message, loja, treatment);
    if (!reply && /(aviso|novidade|algo (errado|importante)|me avisa)/.test(normalize(data.message))) {
      reply = proactiveAlert(summary, loja, treatment) ?? `Nada urgente por aqui, ${treatment}. Dinheiro, estoque e caderneta sem alerta agora.`;
    }
    if (!reply) reply = financeAnswer(data.message, summary, treatment);

    if (!reply && isGreeting(data.message) && !data.attachmentDataUrl) {
      reply =
        `${greetingForHour(data.hour, treatment)} Em que posso ajudar?`;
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

    // Trava anti-fachada (Paulo, 28/12/2026: "ele fala que lançou, mas
    // não lançou nada"): este chat nunca grava lançamento, então
    // nenhuma resposta daqui pode afirmar que lançou. Quem anuncia
    // "lançado" é o painel, depois de gravar de verdade.
    if (claimsLaunchRecorded(reply)) {
      reply = proposal
        ? launchProposalReply(proposal, treatment)
        : launchNothingPendingReply(treatment);
    }
    // Trava anti-"não tenho capacidade" e anti-fachada de meta
    // (Paulo, 28/12/2026 19:26): lançar, corrigir/desfazer e alterar
    // a meta ele FAZ por ordem; este chat não grava meta, então
    // nenhuma resposta daqui pode afirmar que alterou.
    if (deniesOwnCapability(reply) || claimsGoalChanged(reply)) {
      reply = capabilityTrapReply(treatment);
    }
    // Trava anti-delírio (v15): número inventado ou ação de tela
    // afirmada sem executar cai para resposta determinística.
    const allowedCents = [
      summary.incomeCents, summary.expenseCents, summary.balanceCents,
      summary.goalCents, Math.abs(summary.balanceCents - summary.goalCents),
      loja.openFiadoCents, loja.soldTodayCents, loja.profitTodayCents,
      parseLaunchAmountCents(data.message) ?? -1,
      proposal?.amountCents ?? -1,
    ];
    // v24: trava final — curta, só o pedido, sem número inventado
    // (nem por extenso) e sem ação afirmada. Caiu: repete o ouvido,
    // nunca despeja resumo que ele não pediu.
    if (!data.attachmentDataUrl && !isCapabilityQuestion(data.message) && !proposal) {
      reply =
        guardBrainReply(reply, data.message, allowedCents) ??
        financeAnswer(data.message, summary, treatment) ??
        unclearCommandReply(data.message, treatment);
    }

    const assistantMessage = await appendMessage(userId, "assistant", reply);
    return { userMessage, assistantMessage, treatment, summary, proposal, brainConfigured, brainError: brainDiag.error };
  });

/**
 * Voz grave de resposta gerada no servidor (Groq TTS, mesma chave do
 * cérebro). Devolve os pedaços de áudio (WAV, <=200 caracteres cada,
 * limite do Orpheus) para o app tocar em sequência. Falha NÃO é
 * silenciosa: registra no log do servidor (sem chave, sem o texto da
 * conversa) e devolve `voiceFailed` para o app avisar com honestidade
 * que a resposta ficou escrita — nunca cai para a voz robótica/
 * feminina do navegador.
 */
export const magnataSpeak = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ text: z.string().trim().min(1).max(4000) }).parse(input),
  )
  .middleware([authMiddleware])
  .handler(async ({ data }) => speakMagnataText(data.text));

/**
 * MAGNATA assistente pessoal fora do app (APK, Paulo 28/12/2026):
 * o rosto flutuante conversa por este caminho, com a sessão do
 * próprio usuário (cookie do WebView, nunca chave no aparelho).
 * Diferente do chat do painel, aqui NÃO há painel para executar:
 * ordem explícita de lançar/alterar meta grava DIRETO no banco,
 * pelo mesmo dado que o painel lê, e só então anuncia. Texto da
 * tela de outro app vem da acessibilidade (só texto/estrutura,
 * com permissão aceita) e entra como contexto da conversa.
 */
export const nativeMagnataSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  month: monthSchema,
  hour: z.number().int().min(0).max(23),
  screenText: z.string().max(4000).optional(),
  screenPackage: z.string().max(200).optional(),
  screenAgeMs: z.number().int().min(0).max(86_400_000).optional(),
  notification: z.string().max(500).optional(),
  attachmentDataUrl: z
    .string()
    .max(2_500_000)
    .regex(/^data:image\/(png|jpeg|webp);base64,/)
    .optional(),
});

export async function handleNativeMagnata(
  userId: string,
  data: z.infer<typeof nativeMagnataSchema>,
  opts: { lowConfidence?: boolean } = {},
): Promise<{
  reply: string;
  treatment: Treatment;
  summary: FinanceSummary;
  phoneCommand: string | null;
}> {
  const sql = await getSql();
  data = { ...data, message: correctTranscript(data.message) };
  let treatment = await readTreatment(userId);
  const historyBefore = await readHistory(userId, 30);
  await appendMessage(userId, "user", data.message);
  let reply: string | null = null;
  let phoneCommand: string | null = null;

  // Confirmação de escuta duvidosa (v16): "sim" executa a ordem
  // original ouvida; "não" não executa nada e pede de novo.
  const lastAssistant = [...historyBefore].reverse().find((m) => m.role === "assistant");
  const pendingHeard = lastAssistant?.content.match(/^Ouvi assim[^:]*: "(.+)"\./)?.[1];
  if (pendingHeard && launchDecision(data.message) === "confirm") {
    data = { ...data, message: correctTranscript(pendingHeard) };
    opts = { lowConfidence: false };
  } else if (pendingHeard && launchDecision(data.message) === "cancel") {
    reply = `Certo, ${treatment}, não executei nada. Repete a ordem, por favor.`;
  }
  // Escuta duvidosa com cara de ordem: confirma antes de executar,
  // para comando ouvido errado não virar ação errada (v16).
  if (
    !reply &&
    opts.lowConfidence &&
    (parseLaunchIntent(data.message) ||
      parseGoalCommand(data.message) ||
      parseFiadoCommand(data.message) ||
      parsePanelCommand(data.message) ||
      parsePhoneCommand(data.message) ||
      looksLikeUnclearCommand(data.message))
  ) {
    reply = lowConfidenceReply(data.message, treatment);
  }

  const wanted = treatmentRequest(data.message);
  if (wanted) {
    treatment = wanted;
    await saveTreatment(userId, wanted);
    reply = `Perfeitamente, ${treatment}. Passo a lhe tratar assim.`;
  }

  const t = normalize(data.message);
  // Corrigir/desfazer o último lançamento feito pelo MAGNATA voando.
  if (!reply && (/\b(errou|corrige|corrijo|corrigir|corrija|era entrada|era saida|desfaz|desfaco|desfazer|desfaca)\b/.test(t) || /\b(apaga|apago|apagar|apague)\b[^.!?]*\blancamento\b/.test(t))) {
    const rows = await sql<{ id: string; kind: string; amount_cents: number; note: string }>`
      SELECT id, kind, amount_cents, note FROM budget_transactions
      WHERE user_id = ${userId} AND id LIKE 'magnata-native-%'
      ORDER BY created_at DESC LIMIT 1`;
    const last = rows[0];
    if (!last) {
      reply = `Não tenho lançamento meu para corrigir aqui, ${treatment}. Nada foi mexido.`;
    } else if (/\b(desfaz|desfaco|desfazer|desfaca|apaga|apago|apagar|apague)\b/.test(t)) {
      await sql`DELETE FROM budget_transactions WHERE id = ${last.id} AND user_id = ${userId}`;
      const summary = await financeSummary(userId, data.month);
      reply = `Desfeito, ${treatment}: apaguei ${last.kind === "income" ? "a entrada" : "a saída"} de ${formatBRL(Number(last.amount_cents))} em ${last.note}. A sobra do mês agora é ${formatBRL(summary.balanceCents)}.`;
    } else {
      const kind = /\bentrada\b/.test(t) ? "income" : /\bsaida\b/.test(t) ? "expense" : null;
      if (!kind) {
        reply = `Era entrada ou saída, ${treatment}?`;
      } else {
        await sql`UPDATE budget_transactions SET kind = ${kind}, updated_at = now()
          WHERE id = ${last.id} AND user_id = ${userId}`;
        const summary = await financeSummary(userId, data.month);
        reply = `Corrigido, ${treatment}: agora é ${kind === "income" ? "entrada" : "saída"} de ${formatBRL(Number(last.amount_cents))} em ${last.note}. A sobra do mês agora é ${formatBRL(summary.balanceCents)}.`;
      }
    }
  }

  // Meta: ordem com valor grava direto; sem valor, pergunta uma vez.
  // Resposta curta depois da pergunta ("três mil") completa a ordem.
  if (!reply) {
    let goal = parseGoalCommand(data.message);
    const lastAssistant = [...historyBefore].reverse().find((m) => m.role === "assistant");
    if (!goal && lastAssistant && /Para quanto\?/.test(lastAssistant.content)) {
      goal = parseGoalCommand(`altera a meta para ${data.message}`);
    }
    if (goal) {
      await sql`
        INSERT INTO budget_month_goals (user_id, month_key, amount_cents, updated_at)
        VALUES (${userId}, ${data.month}, ${goal.amountCents}, now())
        ON CONFLICT (user_id, month_key) DO UPDATE SET
          amount_cents = EXCLUDED.amount_cents, updated_at = now()`;
      const summary = await financeSummary(userId, data.month);
      reply = goalRecordedReply(goal.amountCents, treatment, summary.balanceCents);
    } else if (parseGoalClarification(data.message)) {
      reply = goalClarificationReply(treatment);
    }
  }

  // Caderneta por voz voando: grava de verdade e confirma falando.
  if (!reply) {
    const fiado = parseFiadoCommand(data.message);
    if (fiado) {
      await sql`
        INSERT INTO fiado_receivables
          (id, user_id, debtor_name, phone, amount_cents, description, kind, created_date, due_date)
        VALUES (${crypto.randomUUID()}, ${userId}, ${fiado.debtorName}, NULL,
                ${fiado.amountCents}, '', ${fiado.kind}, ${todayISO()}, NULL)`;
      reply = fiadoRecordedReply(fiado, treatment);
    }
  }

  // Lançamento: ordem explícita grava direto no banco do painel.
  if (!reply) {
    const proposal = parseLaunchIntent(data.message);
    if (proposal) {
      const id = `magnata-native-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const date = `${data.month}-${String(new Date().getDate()).padStart(2, "0")}`;
      await sql`
        INSERT INTO budget_transactions
          (id, user_id, kind, amount_cents, category_id, note, transaction_date, updated_at)
        VALUES (${id}, ${userId}, ${proposal.kind}, ${proposal.amountCents},
          ${proposal.categoryId}, ${proposal.note}, ${date}, now())`;
      const summary = await financeSummary(userId, data.month);
      reply = launchRecordedReply(proposal, treatment, summary.balanceCents);
    } else if (launchIntentMissingAmount(data.message)) {
      reply = `Ainda não lancei nada, ${treatment}. Quanto foi?`;
    }
  }

  // Tela do celular: só com dado real e fresco da acessibilidade;
  // sem dado, honesto — nunca "sim, estou vendo" sem ver, nunca
  // responder com o painel (Paulo, 29/12/2026). Com captura anexada,
  // quem descreve é a visão, logo abaixo.
  if (!reply && !data.attachmentDataUrl) {
    const fresh =
      data.screenText && (data.screenAgeMs === undefined || data.screenAgeMs <= 30_000)
        ? data.screenText
        : null;
    reply = phoneScreenAnswer(data.message, fresh, data.screenPackage, treatment);
  }

  if (!reply && parsePanelCommand(data.message)?.type === "close-qr") {
    reply = `A câmera do QR Code fica dentro do FinanceLab, ${treatment}. Abra o aplicativo e me diga "fecha a câmera" que eu fecho na hora — aqui fora eu não finjo que fechei.`;
  }
  if (!reply && parsePanelCommand(data.message)?.type === "open-qr") {
    reply = `A câmera do QR Code abre dentro do FinanceLab, ${treatment}. Abra o aplicativo e me diga "abre o QR Code" que eu abro na hora — aqui fora eu não finjo que abri.`;
  }

  // Controle do celular (v16): o servidor só reconhece a ordem e
  // devolve o código; quem executa é o aparelho, que confirma
  // falando o resultado real ou o motivo exato da falha.
  if (!reply) {
    // Resposta da hora do despertador voando (v19): a pergunta ficou
    // no histórico; "sete" agora cria o alarme de verdade no aparelho.
    const lastAssistant = [...historyBefore].reverse().find((m) => m.role === "assistant");
    const alarmAnswer =
      lastAssistant && /Para que horas eu ligo o despertador/.test(lastAssistant.content)
        ? parseAlarmAnswer(data.message)
        : null;
    const phone = alarmAnswer
      ? { type: "alarme" as const, ...alarmAnswer }
      : parsePhoneCommand(data.message);
    if (phone?.type === "alarme-sem-hora") {
      reply = `Para que horas eu ligo o despertador, ${treatment}?`;
    } else if (phone) {
      phoneCommand = phoneCommandCode(phone);
      reply = `Executando, ${treatment}: ${phoneCommandLabel(phone)}.`;
    } else if (looksLikeUnclearCommand(data.message)) {
      reply = unclearCommandReply(data.message, treatment);
    }
  }

  const summary = await financeSummary(userId, data.month);
  const loja = await lojaContext(userId);
  const screen: ScreenContext = {
    screen: data.screenText ? "tela de outro app (texto via acessibilidade)" : "fora do FinanceLab",
    month: data.month,
    incomeCents: summary.incomeCents,
    expenseCents: summary.expenseCents,
    balanceCents: summary.balanceCents,
    goalCents: summary.goalCents,
    transactionCount: summary.transactionCount,
  };
  const contextMessage = [
    data.message,
    data.screenText
      ? `\n[Texto visível na tela atual do celular${data.screenPackage ? ` (${data.screenPackage})` : ""}, via acessibilidade: ${data.screenText.slice(0, 2500)}. Se a pergunta for sobre a tela do celular, responda SÓ com isto, sem falar do painel nem dos números do FinanceLab.]`
      : "\n[Sem texto da tela do celular agora: se perguntarem da tela, diga honestamente que não está vendo.]",
    data.notification ? `\n[Última notificação: ${data.notification}]` : "",
  ].join("");

  if (!reply && data.attachmentDataUrl) {
    reply = await askBrain({
      history: historyBefore, message: contextMessage, summary, treatment,
      attachmentDataUrl: data.attachmentDataUrl, screen, loja,
    });
    if (!reply) reply = `Não consegui ler essa imagem agora, ${treatment} — não vou fingir que li.`;
  }
  if (!reply) reply = financeAnswer(data.message, summary, treatment);
  if (!reply) reply = lojaAnswer(data.message, loja, treatment);
  if (!reply && isGreeting(data.message)) {
    reply = `${greetingForHour(data.hour, treatment)} Em que posso ajudar?`;
  }
  if (!reply) reply = memoryAnswer(data.message, historyBefore, treatment);
  let fromBrain = false;
  if (!reply) {
    reply = await askBrain({
      history: historyBefore, message: contextMessage, summary, treatment, screen, loja,
    });
    fromBrain = Boolean(reply);
  }
  if (!reply) reply = localButlerReply(data.message, summary, treatment, data.hour);
  if (deniesOwnCapability(reply)) reply = capabilityTrapReply(treatment);
  // v24: mesma trava final do painel; confirmação determinística de
  // lançamento/meta gravados de verdade não passa por ela.
  if (fromBrain && !data.attachmentDataUrl) {
    reply =
      guardBrainReply(reply, data.message, [
        summary.incomeCents, summary.expenseCents, summary.balanceCents,
        summary.goalCents, Math.abs(summary.balanceCents - summary.goalCents),
        loja.openFiadoCents, loja.soldTodayCents, loja.profitTodayCents,
        parseLaunchAmountCents(data.message) ?? -1,
      ]) ??
      financeAnswer(data.message, summary, treatment) ??
      unclearCommandReply(data.message, treatment);
  }

  await appendMessage(userId, "assistant", reply);
  return {
    reply,
    treatment,
    summary: await financeSummary(userId, data.month),
    phoneCommand,
  };
}


/**
 * Transcrição da escuta do APK: o app grava o microfone (permissão
 * aceita) e o servidor transcreve em pt-BR. O reconhecedor do
 * aparelho devolvia erro de permissão mesmo com microfone aceito
 * no A06 (29/12/2026) — gravar+transcrever aqui não depende dele.
 * Falha devolve código curto, nunca inventa transcrição.
 */
export async function transcribeMagnataAudio(
  audioBase64: string,
): Promise<{
  transcript: string;
  error: string | null;
  /** Escuta duvidosa: ordem confirma antes de executar (v16). */
  lowConfidence: boolean;
}> {
  const apiKey = process.env.MAGNATA_API_KEY?.trim();
  if (!apiKey) return { transcript: "", error: "sem-chave-servidor", lowConfidence: false };
  try {
    const form = new FormData();
    form.append(
      "file",
      new Blob([Buffer.from(audioBase64, "base64")], { type: "audio/wav" }),
      "fala.wav",
    );
    // v16 (Paulo: "escuta tudo errado, não há modelo gratuito melhor?"):
    // whisper-large-v3 cheio, mais preciso que o turbo, mesma conta
    // Groq e mesmo plano gratuito.
    form.append("model", process.env.MAGNATA_STT_MODEL?.trim() || "whisper-large-v3");
    form.append("language", "pt");
    form.append("response_format", "verbose_json");
    form.append("temperature", "0");
    // Vocabulário de comando (v15): sem isto o Whisper errava
    // justamente "lança/entrada/saída/QR Code" e o MAGNATA delirava.
    form.append(
      "prompt",
      "Conversa em português brasileiro com o MAGNATA, assistente do FinanceLab. " +
        "Ordens frequentes: lança uma entrada de trezentos, lança uma saída de cinquenta reais, " +
        "altera a meta para três mil, quanto sobra, abre o QR Code, código de barras, " +
        "Pix, fiado, caderneta, estoque, sobra, senhor, madame, despertador, alarme, " +
        "menu de ferramentas, WhatsApp, Instagram, YouTube, Google, Chrome, TikTok, " +
        "Facebook, Shopee, Mercado Livre, Play Store, voltar, tocar, rolar. " +
        "Valores por extenso: cem, duzentos, trezentos, quinhentos, mil, mil e duzentos, " +
        "três mil reais e cinquenta centavos.",
    );
    const response = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) {
      console.error(`[magnata-escuta] Groq STT HTTP ${response.status}`);
      return { transcript: "", error: `transcricao-http-${response.status}`, lowConfidence: false };
    }
    const data = (await response.json()) as {
      text?: string;
      segments?: Array<{ avg_logprob?: number; no_speech_prob?: number }>;
    };
    const segments = data.segments ?? [];
    const avgLogprob = segments.length
      ? segments.reduce((acc, seg) => acc + (seg.avg_logprob ?? 0), 0) / segments.length
      : null;
    const noSpeechProb = segments.length
      ? Math.max(...segments.map((seg) => seg.no_speech_prob ?? 0))
      : null;
    return {
      transcript: (data.text ?? "").trim(),
      error: null,
      lowConfidence: isLowConfidenceTranscription(avgLogprob, noSpeechProb),
    };
  } catch (error) {
    console.error(
      `[magnata-escuta] falha de transcrição: ${error instanceof Error ? error.name : "desconhecido"}`,
    );
    return { transcript: "", error: "transcricao-rede", lowConfidence: false };
  }
}

export const magnataTranscribe = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({ audioBase64: z.string().min(100).max(3_000_000) }).parse(input),
  )
  .middleware([authMiddleware])
  .handler(async ({ data }) => transcribeMagnataAudio(data.audioBase64));

/**
 * Voz do MAGNATA (painel e APK): principal é a MESMA voz brasileira
 * aprovada da saudação (Edge TTS Antonio -6Hz/+18%, grátis, sem
 * chave — v16). `voiceRate` diz a velocidade de reprodução: Edge já
 * nasce a ~1,2x (rate +18%), então toca em 1; a reserva Orpheus
 * (inglês, só se o Edge falhar) toca a 1,2x como antes.
 */
export async function speakMagnataText(
  text: string,
): Promise<{
  audiosBase64: string[];
  mimeType: string;
  voiceFailed: boolean;
  voiceRate: number;
  voiceFallback?: boolean;
  voiceError?: string;
}> {
  const fail = (reason: string) => {
    console.error(`[magnata-voz] falha ao gerar voz da resposta: ${reason}`);
    return { audiosBase64: [], mimeType: TTS_MIME_TYPE, voiceFailed: true, voiceRate: 1.2, voiceError: reason };
  };
  const clean = cleanTtsText(text);
  if (!clean) return fail("texto vazio após limpeza");
  // v25 (Paulo, 29/12: saudação fala, conversa só texto — regressão
  // da v24): a v24 tirou a reserva do servidor e tentava a voz
  // aprovada 3x com timeout de 25s cada (até 75s), mas o painel
  // desiste em 20s e caía pra texto. Agora: voz aprovada com
  // timeout curto (8s, 2 tentativas) e, se ela estiver fora do ar,
  // reserva do servidor COM aviso no app (voiceFallback) — falar
  // com voz reserva avisada é melhor que responder só por texto.
  const { synthesizeEdgeTts, EDGE_TTS_MIME_TYPE } = await import(
    "@/lib/magnata/edge-tts.server"
  );
  let lastReason = "desconhecido";
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const audiosBase64: string[] = [];
      for (const chunk of splitTtsText(clean, 700)) {
        const mp3 = await synthesizeEdgeTts(chunk, 8_000);
        if (mp3.length === 0) throw new Error("edge-tts-sem-audio");
        audiosBase64.push(mp3.toString("base64"));
      }
      return { audiosBase64, mimeType: EDGE_TTS_MIME_TYPE, voiceFailed: false, voiceRate: 1 };
    } catch (error) {
      lastReason = error instanceof Error ? error.message : "desconhecido";
      console.error(`[magnata-voz] voz aprovada falhou (tentativa ${attempt + 1}/2): ${lastReason}`);
      if (attempt < 1) await new Promise((r) => setTimeout(r, 500));
    }
  }
  // Reserva do servidor (Orpheus, WAV <=200 caracteres por pedaço):
  // só quando a voz aprovada está fora, e o app avisa uma vez.
  const apiKey = process.env.MAGNATA_API_KEY?.trim();
  if (!apiKey) return fail(`voz aprovada falhou: ${lastReason}; sem chave para reserva`);
  try {
    const audiosBase64: string[] = [];
    for (const chunk of splitTtsText(clean, 190)) {
      const response = await fetch("https://api.groq.com/openai/v1/audio/speech", {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: "canopylabs/orpheus-v1-english",
          voice: "troy",
          input: chunk,
          response_format: "wav",
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error(`reserva-http-${response.status}`);
      const wav = Buffer.from(await response.arrayBuffer());
      if (wav.length === 0) throw new Error("reserva-sem-audio");
      audiosBase64.push(wav.toString("base64"));
    }
    console.error(`[magnata-voz] usando reserva do servidor (voz aprovada: ${lastReason})`);
    return {
      audiosBase64,
      mimeType: TTS_MIME_TYPE,
      voiceFailed: false,
      voiceRate: 1.2,
      voiceFallback: true,
      voiceError: lastReason,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : "desconhecido";
    return fail(`voz aprovada: ${lastReason}; reserva: ${reason}`);
  }
}
