import { formatBRL } from "@/lib/budget/model";

/** Lógica pura da loja do MEI + caderneta de fiado (28/12/2026). */

export type Product = {
  id: string;
  code: string;
  name: string;
  costCents: number;
  priceCents: number;
  stock: number;
  lastSoldAt: string | null;
  createdAt: string;
};

export type Receivable = {
  id: string;
  debtorName: string;
  phone: string | null;
  amountCents: number;
  description: string;
  kind: "fiado" | "emprestimo";
  createdDate: string;
  dueDate: string | null;
  paidAt: string | null;
};

export function marginCents(costCents: number, priceCents: number): number {
  return priceCents - costCents;
}

/** Margem sobre o preço de venda, em % (0 quando não há preço). */
export function marginPercent(costCents: number, priceCents: number): number {
  if (priceCents <= 0) return 0;
  return Math.round(((priceCents - costCents) / priceCents) * 100);
}

export function marginWarning(costCents: number, priceCents: number): string | null {
  if (priceCents <= 0) return "Sem preço de venda definido.";
  if (priceCents < costCents)
    return `Prejuízo: vende por ${formatBRL(priceCents)} e custou ${formatBRL(costCents)}.`;
  if (priceCents === costCents) return "Preço igual ao custo: margem zero.";
  if (marginPercent(costCents, priceCents) < 15)
    return `Margem apertada: ${marginPercent(costCents, priceCents)}% (${formatBRL(marginCents(costCents, priceCents))} por unidade).`;
  return null;
}

export const LOW_STOCK_LIMIT = 3;
export const STALE_DAYS = 30;

export type LojaAlert = { kind: "estoque" | "parado" | "fiado" | "margem"; text: string };

export function lojaAlerts(
  products: Product[],
  receivables: Receivable[],
  todayISODate: string,
): LojaAlert[] {
  const alerts: LojaAlert[] = [];
  for (const p of products) {
    if (p.stock <= LOW_STOCK_LIMIT)
      alerts.push({
        kind: "estoque",
        text:
          p.stock === 0
            ? `${p.name} acabou no estoque.`
            : `${p.name} está acabando: restam ${p.stock}.`,
      });
    const reference = p.lastSoldAt ?? p.createdAt;
    const days = Math.floor(
      (new Date(`${todayISODate}T12:00:00`).getTime() - new Date(reference).getTime()) / 86_400_000,
    );
    if (p.stock > 0 && days >= STALE_DAYS)
      alerts.push({
        kind: "parado",
        text: `${p.name} está parado há ${days} dias com ${p.stock} no estoque. Vale uma promoção.`,
      });
    const warning = marginWarning(p.costCents, p.priceCents);
    if (warning && p.priceCents < p.costCents)
      alerts.push({ kind: "margem", text: `${p.name}: ${warning}` });
  }
  for (const r of receivables) {
    if (r.paidAt || !r.dueDate) continue;
    if (r.dueDate < todayISODate)
      alerts.push({
        kind: "fiado",
        text: `${r.debtorName} está devendo ${formatBRL(r.amountCents)} desde ${r.createdDate}, venceu em ${r.dueDate}.`,
      });
    else if (r.dueDate === todayISODate)
      alerts.push({
        kind: "fiado",
        text: `Hoje vence ${formatBRL(r.amountCents)} de ${r.debtorName}.`,
      });
  }
  return alerts;
}

export function openReceivablesTotal(receivables: Receivable[]): number {
  return receivables.filter((r) => !r.paidAt).reduce((acc, r) => acc + r.amountCents, 0);
}

/** Telefone brasileiro para wa.me: só dígitos, com 55 na frente. */
export function whatsappPhone(raw: string | null | undefined): string | null {
  const digits = (raw ?? "").replace(/\D/g, "");
  if (digits.length < 10) return null;
  return digits.startsWith("55") ? digits : `55${digits}`;
}

/**
 * Cobrança educada pronta para o WhatsApp. O usuário confirma e envia;
 * o Pix cai direto na chave dele — o MAGNATA nunca segura dinheiro.
 */
export function chargeMessage(params: {
  debtorName: string;
  amountCents: number;
  description: string;
  pixKey: string | null;
  ownerName?: string | null;
}): string {
  const first = params.debtorName.trim().split(/\s+/)[0] || params.debtorName;
  const what = params.description.trim() ? ` (${params.description.trim()})` : "";
  const pix = params.pixKey?.trim()
    ? `\nSe puder, faz o Pix nesta chave: ${params.pixKey.trim()}`
    : "";
  const sign = params.ownerName?.trim() ? `\n— ${params.ownerName.trim()}` : "";
  return `Olá, ${first}! Tudo bem? Passando só para lembrar do valor de ${formatBRL(params.amountCents)}${what}. Quando puder acertar, me avisa por aqui.${pix}\nObrigado!${sign}`;
}

export function whatsappChargeUrl(phone: string | null, message: string): string | null {
  const normalized = whatsappPhone(phone);
  if (!normalized) return null;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(message)}`;
}

// ---- Pix copia e cola (EMV) com a chave do próprio usuário ----

function emv(id: string, value: string): string {
  return `${id}${String(value.length).padStart(2, "0")}${value}`;
}

function crc16(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i += 1) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

function pixText(raw: string, max: number, fallback: string): string {
  const clean = raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9 ]/g, "")
    .trim()
    .toUpperCase()
    .slice(0, max);
  return clean || fallback;
}

/** Payload Pix estático com valor. Retorna null sem chave. */
export function pixPayload(params: {
  pixKey: string;
  amountCents: number;
  receiverName: string;
  receiverCity: string;
  txid?: string;
}): string | null {
  const key = params.pixKey.trim();
  if (!key || params.amountCents <= 0) return null;
  const merchantAccount = emv("00", "BR.GOV.BCB.PIX") + emv("01", key);
  const txid = (params.txid ?? "FINANCELAB").replace(/[^A-Za-z0-9]/g, "").slice(0, 25) || "FINANCELAB";
  const body =
    emv("00", "01") +
    emv("26", merchantAccount) +
    emv("52", "0000") +
    emv("53", "986") +
    emv("54", (params.amountCents / 100).toFixed(2)) +
    emv("58", "BR") +
    emv("59", pixText(params.receiverName, 25, "FINANCELAB")) +
    emv("60", pixText(params.receiverCity, 15, "BRASIL")) +
    emv("62", emv("05", txid)) +
    "6304";
  return body + crc16(body);
}

export type ProductCommand = {
  code: string; name: string; costCents: number; priceCents: number; stock: number;
};

function moneyToCents(raw: string): number {
  return Math.round(Number(raw.replace(/\./g, "").replace(",", ".")) * 100);
}

/** "cadastra produto coca 2l custo 6,50 preço 10 estoque 12 código 789..." */
export function parseProductCommand(message: string): ProductCommand | null {
  const text = message.toLowerCase();
  if (!/(cadastra|cadastro|cadastrar|cadastre|registra|registro|registrar|registre|adiciona|adiciono|adicionar|adicione|coloca|coloco|colocar|coloque|cria|crio|criar|crie).*(produto|item)/.test(text)) return null;
  const cost = text.match(/custo\s*(?:de\s*)?r?\$?\s*([\d.,]+)/);
  const price = text.match(/pre[çc]o\s*(?:de\s*)?r?\$?\s*([\d.,]+)/);
  if (!cost || !price) return null;
  const stock = text.match(/estoque\s*(?:de\s*)?(\d+)/);
  const code = text.match(/c[óo]digo\s*([\w-]+)/);
  let name = text
    .replace(/.*?(?:produto|item)\s+/, "")
    .replace(/\s*custo\b.*$/, "")
    .replace(/\s*pre[çc]o\b.*$/, "")
    .trim();
  if (!name) name = "Produto";
  name = name.charAt(0).toUpperCase() + name.slice(1);
  return {
    code: code?.[1] ?? `manual-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
    name,
    costCents: moneyToCents(cost[1]),
    priceCents: moneyToCents(price[1]),
    stock: stock ? Number(stock[1]) : 0,
  };
}
