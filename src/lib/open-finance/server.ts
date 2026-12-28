import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";

/**
 * Open Finance no FinanceLab (Paulo, 28/12/2026).
 *
 * Regra cravada: senha bancária NUNCA passa pelo FinanceLab/MAGNATA.
 * A conexão é pelo provedor autorizado, com consentimento do cliente no
 * ambiente do provedor/banco, revogável. O MAGNATA só lê depois, pela API
 * interna do FinanceLab, com permissão mínima.
 *
 * Para ligar de verdade, o dono configura na Vercel (nunca no chat):
 * - `OPEN_FINANCE_PROVIDER_NAME` — nome do provedor autorizado contratado
 * - `OPEN_FINANCE_CONNECT_URL` — URL de consentimento do provedor
 * Sem isso, o botão explica honestamente e NÃO finge conexão.
 */

export type OpenFinanceStatus = {
  configured: boolean;
  providerName: string | null;
  connectUrl: string | null;
  connections: Array<{
    id: string;
    provider: string;
    institutionName: string | null;
    status: string;
    consentExpiresAt: string | null;
  }>;
};

export const loadOpenFinance = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<OpenFinanceStatus> => {
    const providerName = process.env.OPEN_FINANCE_PROVIDER_NAME?.trim() || null;
    const connectUrl = process.env.OPEN_FINANCE_CONNECT_URL?.trim() || null;
    const configured = Boolean(providerName && connectUrl && connectUrl.startsWith("https://"));

    const sql = await getSql();
    const rows = await sql<{
      id: string;
      provider: string;
      institution_name: string | null;
      status: string;
      consent_expires_at: string | null;
    }>`
      SELECT id, provider, institution_name, status, consent_expires_at
      FROM open_finance_connections WHERE user_id = ${context.userId}
      ORDER BY created_at DESC
    `;
    return {
      configured,
      providerName: configured ? providerName : null,
      connectUrl: configured ? connectUrl : null,
      connections: rows.map((row) => ({
        id: row.id,
        provider: row.provider,
        institutionName: row.institution_name,
        status: row.status,
        consentExpiresAt: row.consent_expires_at ? String(row.consent_expires_at) : null,
      })),
    };
  });
