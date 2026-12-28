/**
 * Mapeamento puro Malvo → FinanceLab (28/12/2026).
 * Consentimento é no banco, revogável; aqui só entra dado autorizado.
 * Custo de referência do consentimento: ~R$ 4/mês (confirmar no contrato).
 */
export const CONSENT_COST_CENTS = 400;

export type MalvoTxLike = {
  id: string;
  description: string;
  amount: number;
  date: string;
  category?: string | null;
  type?: string | null;
};

export type ImportedTransaction = {
  externalId: string;
  kind: "income" | "expense";
  amountCents: number;
  categoryId: string;
  note: string;
  date: string;
};

const CATEGORY_HINTS: Array<[RegExp, string]> = [
  [/mercado|supermercado|padaria|restaurante|ifood|aliment/i, "alimentacao"],
  [/aluguel|condominio|moradia/i, "moradia"],
  [/uber|99|transporte|combustivel|posto|gasolina/i, "transporte"],
  [/farmacia|saude|medico|hospital/i, "saude"],
  [/energia|luz|agua|internet|telefone|boleto|conta/i, "contas"],
  [/cinema|streaming|netflix|spotify|lazer/i, "lazer"],
  [/salario|folha/i, "salario"],
];

export function mapMalvoTransaction(tx: MalvoTxLike, accountType?: string): ImportedTransaction | null {
  if (!tx.id || !Number.isFinite(tx.amount) || tx.amount === 0) return null;
  // BANK: positivo = crédito. CREDIT: compra positiva, pagamento negativo.
  const isCreditCard = (accountType ?? "").toUpperCase() === "CREDIT";
  const kind: "income" | "expense" = isCreditCard
    ? tx.amount > 0
      ? "expense"
      : "income"
    : tx.amount > 0
      ? "income"
      : "expense";
  const amountCents = Math.round(Math.abs(tx.amount) * 100);
  if (amountCents <= 0 || amountCents > 1_000_000_000) return null;
  const date = String(tx.date).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const text = `${tx.description} ${tx.category ?? ""}`;
  const categoryId =
    CATEGORY_HINTS.find(([re]) => re.test(text))?.[1] ??
    (kind === "income" ? "outros-entrada" : "outros-saida");
  return {
    externalId: `malvo:${tx.id}`,
    kind,
    amountCents,
    categoryId,
    note: (tx.description || "Banco conectado").slice(0, 120),
    date,
  };
}

export function malvoConfigured(env: Record<string, string | undefined>): boolean {
  return Boolean(env.MALVO_CLIENT_ID?.trim() && env.MALVO_CLIENT_SECRET?.trim());
}
