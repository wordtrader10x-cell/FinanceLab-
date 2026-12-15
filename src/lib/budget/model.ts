import {
  Briefcase,
  Bus,
  ChartLine,
  Clapperboard,
  GraduationCap,
  HeartPulse,
  Home,
  Laptop,
  Receipt,
  ShoppingBag,
  Tag,
  UtensilsCrossed,
  type LucideIcon,
} from "lucide-react";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";

export type Kind = "income" | "expense";

export type Transaction = {
  id: string;
  kind: Kind;
  amountCents: number;
  categoryId: string;
  note: string;
  date: string;
};

export type Category = {
  id: string;
  label: string;
  icon: LucideIcon;
};

export const DEFAULT_GOAL_CENTS = 150_000;
export const MAX_CENTS = 1_000_000_000;

export const expenseCategories: Category[] = [
  { id: "moradia", label: "Moradia", icon: Home },
  { id: "alimentacao", label: "Alimentação", icon: UtensilsCrossed },
  { id: "transporte", label: "Transporte", icon: Bus },
  { id: "saude", label: "Saúde", icon: HeartPulse },
  { id: "contas", label: "Contas", icon: Receipt },
  { id: "lazer", label: "Lazer", icon: Clapperboard },
  { id: "educacao", label: "Educação", icon: GraduationCap },
  { id: "compras", label: "Compras", icon: ShoppingBag },
  { id: "outros-saida", label: "Outros", icon: Tag },
];

export const incomeCategories: Category[] = [
  { id: "salario", label: "Salário", icon: Briefcase },
  { id: "freelance", label: "Freelance", icon: Laptop },
  { id: "rendimentos", label: "Rendimentos", icon: ChartLine },
  { id: "outros-entrada", label: "Outros", icon: Tag },
];

export function categoriesFor(kind: Kind): Category[] {
  return kind === "income" ? incomeCategories : expenseCategories;
}

export function categoryById(kind: Kind, id: string): Category {
  return categoriesFor(kind).find((category) => category.id === id) ?? categoriesFor(kind)[0];
}

export function currentMonthKey(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function shiftMonth(key: string, delta: number): string {
  const [year, month] = key.split("-").map(Number);
  return currentMonthKey(new Date(year, month - 1 + delta, 1));
}

export function monthLabel(key: string): string {
  const [year, month] = key.split("-").map(Number);
  const raw = format(new Date(year, month - 1, 1), "LLLL 'de' yyyy", { locale: ptBR });
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

export function todayISO(date = new Date()): string {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

export function defaultDateForMonth(month: string, now = new Date()): string {
  if (month === currentMonthKey(now)) return todayISO(now);
  return `${month}-01`;
}

export function dayLabel(iso: string, now = new Date()): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  const start = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const diff = Math.round((start(now) - start(date)) / 86_400_000);
  if (diff === 0) return "Hoje";
  if (diff === 1) return "Ontem";
  return format(date, "d 'de' MMMM", { locale: ptBR });
}

export function formatBRL(cents: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(cents / 100);
}

export function centsToInput(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function parseMoneyToCents(raw: string, allowZero = false): number | null {
  const cleaned = raw.trim().replace(/[R$\s]/g, "");
  if (!cleaned) return null;

  let normalized = cleaned;
  if (cleaned.includes(",")) {
    normalized = cleaned.replace(/\./g, "").replace(",", ".");
  } else if (cleaned.split(".").length > 2) {
    normalized = cleaned.replace(/\./g, "");
  }

  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  if (value === 0) return allowZero ? 0 : null;
  if (value < 0) return null;
  const cents = Math.round(value * 100);
  if (cents > MAX_CENTS) return null;
  return cents;
}

export function makeSeed(now = new Date()): Transaction[] {
  const month = currentMonthKey(now);
  const day = (n: number) => `${month}-${String(n).padStart(2, "0")}`;
  return [
    {
      id: "seed-salario",
      kind: "income",
      amountCents: 820_000,
      categoryId: "salario",
      note: "Salário mensal",
      date: day(5),
    },
    {
      id: "seed-freelance",
      kind: "income",
      amountCents: 145_000,
      categoryId: "freelance",
      note: "Projeto de identidade",
      date: day(12),
    },
    {
      id: "seed-aluguel",
      kind: "expense",
      amountCents: 240_000,
      categoryId: "moradia",
      note: "Aluguel",
      date: day(5),
    },
    {
      id: "seed-mercado",
      kind: "expense",
      amountCents: 86_000,
      categoryId: "alimentacao",
      note: "Mercado da semana",
      date: day(7),
    },
    {
      id: "seed-almoco",
      kind: "expense",
      amountCents: 32_000,
      categoryId: "alimentacao",
      note: "Almoço fora",
      date: day(11),
    },
    {
      id: "seed-transporte",
      kind: "expense",
      amountCents: 18_600,
      categoryId: "transporte",
      note: "Transporte por app",
      date: day(9),
    },
    {
      id: "seed-plano",
      kind: "expense",
      amountCents: 42_000,
      categoryId: "saude",
      note: "Plano de saúde",
      date: day(6),
    },
    {
      id: "seed-internet",
      kind: "expense",
      amountCents: 12_990,
      categoryId: "contas",
      note: "Internet",
      date: day(8),
    },
    {
      id: "seed-cinema",
      kind: "expense",
      amountCents: 8_500,
      categoryId: "lazer",
      note: "Cinema",
      date: day(18),
    },
    {
      id: "seed-farmacia",
      kind: "expense",
      amountCents: 6_450,
      categoryId: "saude",
      note: "Farmácia",
      date: day(15),
    },
  ];
}
