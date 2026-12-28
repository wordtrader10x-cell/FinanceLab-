import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import {
  DEFAULT_GOAL_CENTS,
  withoutSeedTransactions,
  type Transaction,
} from "@/lib/budget/model";

type Draft = Omit<Transaction, "id">;

type BudgetState = {
  transactions: Transaction[];
  goalCentsByMonth: Record<string, number>;
  initialized: boolean;
  addTransaction: (draft: Draft) => string;
  updateTransaction: (id: string, draft: Draft) => void;
  removeTransaction: (id: string) => void;
  setMonthGoal: (month: string, cents: number) => void;
};

const memoryStorage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = {
  getItem: () => null,
  setItem: () => undefined,
  removeItem: () => undefined,
};

/**
 * Conta nova começa tudo zerado (pedido do Paulo, 28/12/2026): nenhum
 * lançamento demonstrativo, saldo/entradas/saídas/meta em zero. O saldo
 * aparece conforme o usuário lança o próprio orçamento.
 */
function openingBooks() {
  return {
    transactions: [] as Transaction[],
    goalCentsByMonth: {} as Record<string, number>,
    initialized: true,
  };
}

export const useBudget = create<BudgetState>()(
  persist(
    (set) => ({
      ...openingBooks(),
      addTransaction: (draft) => {
        const id = crypto.randomUUID();
        set((state) => ({
          transactions: [{ ...draft, id }, ...state.transactions],
        }));
        return id;
      },
      updateTransaction: (id, draft) =>
        set((state) => ({
          transactions: state.transactions.map((transaction) =>
            transaction.id === id ? { ...draft, id } : transaction,
          ),
        })),
      removeTransaction: (id) =>
        set((state) => ({
          transactions: state.transactions.filter((transaction) => transaction.id !== id),
        })),
      setMonthGoal: (month, cents) =>
        set((state) => ({
          goalCentsByMonth: { ...state.goalCentsByMonth, [month]: cents },
        })),
    }),
    {
      name: "lume-budget-v1",
      skipHydration: true,
      storage: createJSONStorage(() =>
        typeof window === "undefined" ? memoryStorage : window.localStorage,
      ),
      partialize: (state) => ({
        transactions: state.transactions,
        goalCentsByMonth: state.goalCentsByMonth,
        initialized: state.initialized,
      }),
      // Cache antigo pode guardar os demonstrativos (seed-*) da versão
      // anterior: eles saem na leitura, sem tocar em lançamento real do
      // usuário nem em meta que ele definiu.
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<BudgetState>;
        return {
          ...current,
          transactions: withoutSeedTransactions(saved.transactions ?? []),
          goalCentsByMonth: saved.goalCentsByMonth ?? {},
          initialized: saved.initialized ?? current.initialized,
        };
      },
    },
  ),
);

export function goalForMonth(month: string, goals: Record<string, number>): number {
  return goals[month] ?? DEFAULT_GOAL_CENTS;
}
