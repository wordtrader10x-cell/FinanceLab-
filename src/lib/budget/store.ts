import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import {
  DEFAULT_GOAL_CENTS,
  currentMonthKey,
  makeSeed,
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

function openingBooks() {
  const month = currentMonthKey();
  return {
    transactions: makeSeed(),
    goalCentsByMonth: { [month]: DEFAULT_GOAL_CENTS },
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
    },
  ),
);

export function goalForMonth(month: string, goals: Record<string, number>): number {
  return goals[month] ?? DEFAULT_GOAL_CENTS;
}
