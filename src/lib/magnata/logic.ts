import { formatBRL, parseMoneyToCents, type Kind } from "@/lib/budget/model";

export type Treatment = "senhor" | "madame";

export type FinanceSummary = {
  month: string;
  incomeCents: number;
  expenseCents: number;
  balanceCents: number;
  goalCents: number;
  transactionCount: number;
};

export function greetingForHour(hour: number, treatment: Treatment): string {
  const part = hour >= 5 && hour < 12 ? "Bom dia" : hour >= 12 && hour < 18 ? "Boa tarde" : "Boa noite";
  return `${part}, ${treatment}.`;
}

/** Saudação de entrada cravada por Paulo (28/12/2026). */
export function greetingPhrase(hour: number, treatment: Treatment): string {
  return `${greetingForHour(hour, treatment)} Em que posso te ajudar?`;
}

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function treatmentRequest(text: string): Treatment | null {
  const t = normalize(text);
  if (/(me chama|pode me chamar|quero ser chamad[ao])[^.]*\bmadame\b/.test(t)) return "madame";
  if (/(me chama|pode me chamar|quero ser chamad[ao])[^.]*\bsenhor\b/.test(t)) return "senhor";
  return null;
}

export type LaunchProposal = {
  kind: Kind;
  amountCents: number;
  categoryId: string;
  note: string;
};

const EXPENSE_HINTS: Array<[RegExp, string]> = [
  [/mercado|supermercado|feira|comida|almoco|lanche|restaurante/, "alimentacao"],
  [/aluguel|condominio|moradia/, "moradia"],
  [/uber|onibus|transporte|gasolina|combustivel/, "transporte"],
  [/farmacia|remedio|plano de saude|medico/, "saude"],
  [/internet|luz|agua|conta|boleto|telefone/, "contas"],
  [/cinema|lazer|jogo|streaming/, "lazer"],
  [/curso|escola|livro|educacao/, "educacao"],
  [/compra|roupa|sapato/, "compras"],
];
const INCOME_HINTS: Array<[RegExp, string]> = [
  [/salario/, "salario"],
  [/freelance|projeto|servico|venda|cliente/, "freelance"],
  [/rendimento|juros|dividendo/, "rendimentos"],
];

/**
 * Entende "lança um gasto de 50 no mercado" / "recebi 200 de um cliente".
 * Só PROPÕE: quem grava é o FinanceLab, depois da confirmação do usuário.
 */
export function parseLaunchIntent(text: string): LaunchProposal | null {
  const t = normalize(text);
  const isExpense = /(lanca|registra|anota|gastei|paguei|comprei|gasto|saida|despesa)/.test(t);
  const isIncome = /(recebi|entrou|ganhei|entrada|recebimento)/.test(t);
  if (!isExpense && !isIncome) return null;

  const money = t.match(/(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/);
  if (!money) return null;
  // "1.200" é milhar, não decimal: tira os pontos de milhar antes de converter.
  const rawMoney = /^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(money[1]) ? money[1].replace(/\./g, "") : money[1];
  const amountCents = parseMoneyToCents(rawMoney);
  if (!amountCents) return null;

  const kind: Kind = isIncome && !isExpense ? "income" : "expense";
  const hints = kind === "income" ? INCOME_HINTS : EXPENSE_HINTS;
  const categoryId = hints.find(([re]) => re.test(t))?.[1] ?? (kind === "income" ? "outros-entrada" : "outros-saida");

  const noteMatch = text.match(/(?:no|na|em|de|do|da)\s+([a-záéíóúâêôãõç][a-záéíóúâêôãõç ]{1,40})$/i);
  const note = (noteMatch?.[1] ?? (kind === "income" ? "Entrada" : "Gasto")).trim().slice(0, 80);
  return { kind, amountCents, categoryId, note: note.charAt(0).toUpperCase() + note.slice(1) };
}

/** Resposta financeira determinística: número vem do FinanceLab, nunca inventado. */
export function financeAnswer(text: string, summary: FinanceSummary, treatment: Treatment): string | null {
  const t = normalize(text);
  const { incomeCents, expenseCents, balanceCents, goalCents, transactionCount } = summary;
  const zero = transactionCount === 0;

  if (/(quanto entrou|entradas|recebi quanto|quanto ganhei)/.test(t)) {
    return zero
      ? `Ainda não entrou nada neste mês, ${treatment}. Está tudo zerado até o senhor lançar a primeira entrada.`.replace("o senhor", treatment === "madame" ? "a senhora" : "o senhor")
      : `Entraram ${formatBRL(incomeCents)} neste mês, ${treatment}.`;
  }
  if (/(quanto saiu|saidas|gastei quanto|quanto gastei|despesas)/.test(t)) {
    return zero
      ? `Ainda não saiu nada neste mês, ${treatment}. Nenhum lançamento até agora.`
      : `Saíram ${formatBRL(expenseCents)} neste mês, ${treatment}.`;
  }
  if (/(quanto sobra|sobra|saldo|remanescente|como (esta|ta) (meu|o) dinheiro|resumo)/.test(t)) {
    if (zero) {
      return `Está tudo zerado, ${treatment}: entradas ${formatBRL(0)}, saídas ${formatBRL(0)}, saldo ${formatBRL(0)} e meta ${formatBRL(goalCents)}. O saldo aparece conforme ${treatment === "madame" ? "a senhora" : "o senhor"} lança.`;
    }
    const goalPart =
      goalCents > 0
        ? balanceCents >= goalCents
          ? ` A meta de ${formatBRL(goalCents)} já cabe no saldo.`
          : ` Para a meta de ${formatBRL(goalCents)} faltam ${formatBRL(goalCents - balanceCents)}.`
        : " Sem meta definida neste mês.";
    return `Neste mês, ${treatment}: entraram ${formatBRL(incomeCents)}, saíram ${formatBRL(expenseCents)} e sobram ${formatBRL(balanceCents)}.${goalPart}`;
  }
  if (/\bmeta\b/.test(t)) {
    return goalCents > 0
      ? `Sua meta deste mês é ${formatBRL(goalCents)}, ${treatment}. O saldo atual é ${formatBRL(balanceCents)}.`
      : `Ainda não há meta neste mês, ${treatment}. Ela começa zerada; defina a sua no painel da meta ou me diga o valor.`;
  }
  return null;
}

export function isGreeting(text: string): boolean {
  return /^(oi|ola|bom dia|boa tarde|boa noite|e ai|magnata)\b/.test(normalize(text).trim());
}
