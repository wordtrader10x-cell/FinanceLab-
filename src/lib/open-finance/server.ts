import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import { CONSENT_COST_CENTS, malvoConfigured, mapMalvoTransaction } from "@/lib/open-finance/malvo";

/**
 * Open Finance via Malvo (Paulo, 28/12/2026) — pronto para publicar.
 *
 * Fluxo: backend gera connect token de 30 min → widget Malvo → cliente
 * autoriza no banco (senha nunca passa aqui; receptora é a Celcoin, via
 * Malvo) → item criado → importamos contas/saldos/transações para o
 * FinanceLab (sem duplicar) → MAGNATA só lê pelo FinanceLab.
 * Consentimento revogável: botão Desconectar apaga o item na Malvo.
 * Cliente conectou e usou: registra a cobrança do consentimento do mês
 * (~R$ 4) em consent_billing_events, uma por item/mês.
 *
 * Ligar de verdade: Paulo contrata a Malvo e cola na Vercel (nunca no chat)
 *   MALVO_CLIENT_ID, MALVO_CLIENT_SECRET
 *   MALVO_WEBHOOK_SECRET (segredo do header do webhook, recomendado)
 *   MALVO_SANDBOX=1 para testar com conectores sandbox
 *   APP_URL (URL pública, para montar a URL do webhook)
 * Sem as chaves, nada quebra e nada finge conexão: texto comercial curto.
 * Assinatura do cliente: estrutura registrada (user_subscriptions); cobrar
 * de verdade exige gateway contratado — nenhum gateway é fingido aqui.
 */

export type OpenFinanceStatus = {
  configured: boolean;
  sandbox: boolean;
  providerName: string | null;
  consentCostCents: number;
  connections: Array<{
    id: string;
    itemId: string | null;
    provider: string;
    institutionName: string | null;
    status: string;
    balanceCents: number | null;
    consentExpiresAt: string | null;
    lastSyncAt: string | null;
  }>;
};

function malvoClient() {
  const clientId = process.env.MALVO_CLIENT_ID?.trim();
  const clientSecret = process.env.MALVO_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) return null;
  return import("@malvo/server").then(
    ({ MalvoClient }) => new MalvoClient({ clientId, clientSecret }),
  );
}

async function readStatus(userId: string): Promise<OpenFinanceStatus> {
  const configured = malvoConfigured(process.env);
  const sql = await getSql();
  const rows = await sql<{
    id: string; item_id: string | null; provider: string; institution_name: string | null;
    status: string; balance_cents: number | null; consent_expires_at: string | null;
    last_sync_at: string | null;
  }>`
    SELECT id, item_id, provider, institution_name, status, balance_cents,
           consent_expires_at, last_sync_at
    FROM open_finance_connections WHERE user_id = ${userId}
    ORDER BY created_at DESC
  `;
  return {
    configured,
    sandbox: process.env.MALVO_SANDBOX === "1",
    providerName: configured ? "Malvo" : null,
    consentCostCents: CONSENT_COST_CENTS,
    connections: rows.map((row) => ({
      id: row.id,
      itemId: row.item_id,
      provider: row.provider,
      institutionName: row.institution_name,
      status: row.status,
      balanceCents: row.balance_cents == null ? null : Number(row.balance_cents),
      consentExpiresAt: row.consent_expires_at ? String(row.consent_expires_at) : null,
      lastSyncAt: row.last_sync_at ? String(row.last_sync_at) : null,
    })),
  };
}

export const loadOpenFinance = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<OpenFinanceStatus> => readStatus(context.userId));

/** Token de 30 min para o widget. Só o token vai ao navegador. */
export const createMalvoConnectToken = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const client = await malvoClient();
    if (!client) return { configured: false as const, accessToken: null, sandbox: false };
    const appUrl = process.env.APP_URL?.trim().replace(/\/$/, "");
    const { accessToken } = await client.createConnectToken(undefined, {
      clientUserId: context.userId,
      ...(appUrl ? { webhookUrl: `${appUrl}/api/malvo/webhook` } : {}),
    });
    return { configured: true as const, accessToken, sandbox: process.env.MALVO_SANDBOX === "1" };
  });

async function recordConsentBilling(userId: string, itemId: string) {
  const sql = await getSql();
  const month = new Date().toISOString().slice(0, 7);
  await sql`
    INSERT INTO user_subscriptions (user_id) VALUES (${userId})
    ON CONFLICT (user_id) DO NOTHING
  `;
  await sql`
    INSERT INTO consent_billing_events (id, user_id, item_id, month_key, amount_cents)
    VALUES (${crypto.randomUUID()}, ${userId}, ${itemId}, ${month}, ${CONSENT_COST_CENTS})
    ON CONFLICT (user_id, item_id, month_key) DO NOTHING
  `;
}

/** Importa contas/saldos/transações do item, sem duplicar lançamento. */
export async function syncMalvoItem(userId: string, itemId: string) {
  const client = await malvoClient();
  if (!client) return { imported: 0, balanceCents: null as number | null };
  const sql = await getSql();
  const item = await client.fetchItem(itemId);
  if (item.clientUserId && item.clientUserId !== userId) {
    throw new Error("Conexão não pertence a esta conta.");
  }
  const institution =
    (item.connector as { name?: string } | undefined)?.name ?? "Banco conectado";
  const { results: accounts } = await client.fetchAccounts(itemId);
  let imported = 0;
  let balanceCents = 0;
  for (const account of accounts) {
    balanceCents += Math.round((account.balance ?? 0) * 100);
    const transactions = await client.fetchAllTransactions(account.id);
    for (const tx of transactions) {
      const mapped = mapMalvoTransaction(tx, account.type);
      if (!mapped) continue;
      const inserted = await sql<{ id: string }>`
        INSERT INTO budget_transactions
          (id, user_id, kind, amount_cents, category_id, note, transaction_date, source, external_id)
        VALUES (${crypto.randomUUID()}, ${userId}, ${mapped.kind}, ${mapped.amountCents},
                ${mapped.categoryId}, ${mapped.note}, ${mapped.date}, 'open-finance', ${mapped.externalId})
        ON CONFLICT (user_id, external_id) WHERE external_id IS NOT NULL DO NOTHING
        RETURNING id
      `;
      if (inserted[0]) imported += 1;
    }
  }
  await sql`
    INSERT INTO open_finance_connections
      (id, user_id, provider, institution_name, status, item_id, balance_cents, consent_expires_at, last_sync_at)
    VALUES (${crypto.randomUUID()}, ${userId}, 'malvo', ${institution}, 'active', ${itemId},
            ${balanceCents}, ${item.consentExpiresAt ?? null}, now())
    ON CONFLICT (item_id) WHERE item_id IS NOT NULL DO UPDATE SET
      institution_name = EXCLUDED.institution_name, status = 'active',
      balance_cents = EXCLUDED.balance_cents,
      consent_expires_at = EXCLUDED.consent_expires_at,
      last_sync_at = now(), updated_at = now()
  `;
  await recordConsentBilling(userId, itemId);
  return { imported, balanceCents };
}

/** Widget avisou sucesso: confere o item no servidor e importa. */
export const registerMalvoItem = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ itemId: z.string().min(1).max(120) }).parse(input))
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const result = await syncMalvoItem(context.userId, data.itemId);
    return { ...result, status: await readStatus(context.userId) };
  });

export const syncMalvoConnection = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ itemId: z.string().min(1).max(120) }).parse(input))
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const owned = await sql<{ id: string }>`
      SELECT id FROM open_finance_connections
      WHERE user_id = ${context.userId} AND item_id = ${data.itemId}
    `;
    if (!owned[0]) throw new Error("Conexão não encontrada nesta conta.");
    const result = await syncMalvoItem(context.userId, data.itemId);
    return { ...result, status: await readStatus(context.userId) };
  });

/** Revogar: apaga o item na Malvo e marca revogado aqui. */
export const disconnectMalvo = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ itemId: z.string().min(1).max(120) }).parse(input))
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const owned = await sql<{ id: string }>`
      SELECT id FROM open_finance_connections
      WHERE user_id = ${context.userId} AND item_id = ${data.itemId}
    `;
    if (!owned[0]) throw new Error("Conexão não encontrada nesta conta.");
    const client = await malvoClient();
    if (client) await client.deleteItem(data.itemId).catch(() => undefined);
    await sql`
      UPDATE open_finance_connections SET status = 'revoked', updated_at = now()
      WHERE user_id = ${context.userId} AND item_id = ${data.itemId}
    `;
    return { status: await readStatus(context.userId) };
  });

/**
 * Webhook da Malvo (fonte da verdade do item). Sem HMAC: protege com o
 * header secreto MALVO_WEBHOOK_SECRET configurado no dashboard da Malvo.
 */
export async function processMalvoWebhook(
  payload: Record<string, unknown>,
  secretHeader: string | null,
): Promise<{ ok: boolean }> {
  const expected = process.env.MALVO_WEBHOOK_SECRET?.trim();
  if (expected && secretHeader !== expected) return { ok: false };
  const event = String(payload.event ?? payload.type ?? "");
  const itemId = String(
    (payload.itemId as string) ??
      ((payload.item as { id?: string } | undefined)?.id ?? ""),
  );
  const clientUserId = String(payload.clientUserId ?? "");
  if (!itemId) return { ok: true };
  const sql = await getSql();
  let userId = clientUserId;
  if (!userId) {
    const rows = await sql<{ user_id: string }>`
      SELECT user_id FROM open_finance_connections WHERE item_id = ${itemId}
    `;
    userId = rows[0]?.user_id ?? "";
  }
  if (!userId) return { ok: true };
  if (event.includes("deleted")) {
    await sql`
      UPDATE open_finance_connections SET status = 'revoked', updated_at = now()
      WHERE user_id = ${userId} AND item_id = ${itemId}
    `;
    return { ok: true };
  }
  if (event.startsWith("item/") || event.startsWith("transactions/")) {
    await syncMalvoItem(userId, itemId).catch(() => undefined);
  }
  return { ok: true };
}
