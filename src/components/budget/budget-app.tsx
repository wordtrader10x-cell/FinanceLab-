import { ChevronLeft, ChevronRight, Pencil, PiggyBank, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { SpendChart } from "@/components/budget/spend-chart";
import { TransactionForm } from "@/components/budget/transaction-form";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Modal } from "@/components/ui/modal";
import {
  categoryById,
  centsToInput,
  dayLabel,
  DEFAULT_GOAL_CENTS,
  formatBRL,
  monthLabel,
  parseMoneyToCents,
  shiftMonth,
  currentMonthKey,
  type Transaction,
} from "@/lib/budget/model";
import { goalForMonth, useBudget } from "@/lib/budget/store";

type Filter = "all" | "income" | "expense";

function sum(transactions: Transaction[], kind: Transaction["kind"]) {
  return transactions.reduce((total, transaction) => total + (transaction.kind === kind ? transaction.amountCents : 0), 0);
}

export function BudgetApp() {
  useEffect(() => {
    void useBudget.persist.rehydrate();
  }, []);

  return <Planner />;
}

function Planner() {
  const transactions = useBudget((state) => state.transactions);
  const goals = useBudget((state) => state.goalCentsByMonth);
  const addTransaction = useBudget((state) => state.addTransaction);
  const updateTransaction = useBudget((state) => state.updateTransaction);
  const removeTransaction = useBudget((state) => state.removeTransaction);
  const setMonthGoal = useBudget((state) => state.setMonthGoal);

  const [month, setMonth] = useState(() => currentMonthKey());
  const [filter, setFilter] = useState<Filter>("all");
  const [editor, setEditor] = useState<Transaction | "new" | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Transaction | null>(null);
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalInput, setGoalInput] = useState("");
  const [goalError, setGoalError] = useState("");

  const monthTransactions = useMemo(
    () => transactions.filter((transaction) => transaction.date.startsWith(month)),
    [transactions, month],
  );
  const income = sum(monthTransactions, "income");
  const expenses = sum(monthTransactions, "expense");
  const balance = income - expenses;
  const goal = goalForMonth(month, goals);
  const goalIsCustom = Object.prototype.hasOwnProperty.call(goals, month);
  const afterGoal = balance - goal;
  const covered = Math.max(0, balance);
  const coverage = goal > 0 ? Math.min(100, Math.round((covered / goal) * 100)) : 0;

  const visible = monthTransactions
    .filter((transaction) => filter === "all" || transaction.kind === filter)
    .sort((a, b) => b.date.localeCompare(a.date) || a.note.localeCompare(b.note, "pt-BR"));

  useEffect(() => {
    setEditingGoal(false);
    setGoalError("");
  }, [month]);

  function openGoalEditor() {
    setGoalInput(centsToInput(goal));
    setGoalError("");
    setEditingGoal(true);
  }

  function saveGoal() {
    const cents = parseMoneyToCents(goalInput, true);
    if (cents == null) {
      setGoalError("Informe a meta. Use 0 para não guardar nada neste mês.");
      return;
    }
    setMonthGoal(month, cents);
    setEditingGoal(false);
  }

  const burn =
    income <= 0 && expenses <= 0
      ? "Nenhum lançamento neste mês."
      : income <= 0
        ? "Há saídas, mas nenhuma entrada neste mês."
        : `As saídas consomem ${Math.round((expenses / income) * 100)}% das entradas.`;

  const goalStatus =
    monthTransactions.length === 0
      ? goal > 0
        ? "Sem lançamentos ainda. A meta espera o saldo deste mês."
        : "Sem lançamentos e sem meta neste mês."
      : goal <= 0
        ? "Sem meta neste mês. O saldo remanescente fica todo disponível."
        : balance >= goal
          ? "A meta cabe no saldo real."
          : balance > 0
            ? `Faltam ${formatBRL(goal - balance)} para cobrir a meta.`
            : "O mês fechou no negativo. A meta ainda não começou.";

  let lastDay = "";

  return (
    <div className="min-h-screen bg-paper text-ink">
      <div className="h-1.5 bg-accent" />
      <main className="mx-auto grid max-w-6xl gap-6 px-4 pt-5 pb-28 sm:px-6 md:pb-10">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="font-display text-3xl leading-none tracking-tight">FinanceLab</p>
            <p className="mt-1 text-sm text-muted">Orçamento do mês</p>
          </div>
          <div className="flex w-full items-center justify-between sm:w-auto">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Mês anterior"
              onClick={() => setMonth((current) => shiftMonth(current, -1))}
            >
              <ChevronLeft className="size-5" />
            </Button>
            <p className="min-w-44 text-center text-base font-semibold">{monthLabel(month)}</p>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Próximo mês"
              onClick={() => setMonth((current) => shiftMonth(current, 1))}
            >
              <ChevronRight className="size-5" />
            </Button>
          </div>
        </header>

        <section className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,0.85fr)]">
          <div className="grid gap-6">
            <div>
              <p className="text-sm font-medium text-muted">Saldo remanescente</p>
              <h1
                className="mt-2 font-display text-hero tabular-nums"
                data-testid="balance"
                aria-live="polite"
              >
                {formatBRL(balance)}
              </h1>
              <p className="mt-3 max-w-xl text-muted">
                Real: entradas menos saídas. {burn}
              </p>
            </div>
            <dl className="grid grid-cols-3 divide-x divide-line overflow-hidden rounded-panel border border-line bg-sheet">
              <Stat label="Entradas" cents={income} />
              <Stat label="Saídas" cents={expenses} />
              <Stat label="Meta" cents={goal} />
            </dl>
          </div>

          <section className="rounded-panel border border-line bg-sheet p-6">
            <div className="flex items-center gap-2 text-sm font-medium text-muted">
              <PiggyBank className="size-4" aria-hidden="true" />
              Depois da meta
            </div>
            <p
              className={`mt-3 font-display text-figure tabular-nums ${
                monthTransactions.length > 0 && afterGoal < 0 ? "text-expense" : "text-ink"
              }`}
              data-testid="after-goal"
            >
              {formatBRL(afterGoal)}
            </p>
            <p className="mt-2 text-sm text-muted">Saldo remanescente menos a meta de poupança.</p>

            <div className="mt-6 border-t border-line pt-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold">Meta de poupança</h2>
                  <p className="text-sm text-muted">
                    {goalIsCustom ? "Definida para este mês." : "Padrão do mês, até você ajustar."}
                  </p>
                </div>
                {!editingGoal ? (
                  <Button variant="secondary" size="sm" onClick={openGoalEditor}>
                    Alterar
                  </Button>
                ) : null}
              </div>

              {editingGoal ? (
                <form
                  className="mt-4 grid gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    saveGoal();
                  }}
                >
                  <label className="grid gap-2 text-sm font-medium" htmlFor="goal-amount">
                    Nova meta
                    <input
                      id="goal-amount"
                      inputMode="decimal"
                      autoComplete="off"
                      value={goalInput}
                      onChange={(event) => setGoalInput(event.target.value)}
                      className="h-11 rounded-control border border-line-strong bg-sheet px-3 font-semibold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-accent"
                    />
                  </label>
                  {goalError ? <p className="text-sm text-expense">{goalError}</p> : null}
                  <div className="mt-1 grid grid-cols-2 gap-2">
                    <Button type="button" variant="secondary" onClick={() => setEditingGoal(false)}>
                      Cancelar
                    </Button>
                    <Button type="submit">Salvar meta</Button>
                  </div>
                </form>
              ) : (
                <p className="mt-3 text-xl font-semibold tabular-nums">{formatBRL(goal)}</p>
              )}

              {goal > 0 ? (
                <div className="mt-4">
                  <div
                    className="h-2 overflow-hidden rounded-full bg-line"
                    role="meter"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={coverage}
                    aria-label="Cobertura da meta de poupança"
                  >
                    <div className="h-full rounded-full bg-accent" style={{ width: `${coverage}%` }} />
                  </div>
                  <p className="mt-2 text-sm text-muted">
                    {coverage}% da meta coberta pelo saldo. {goalStatus}
                  </p>
                </div>
              ) : (
                <p className="mt-3 text-sm text-muted">{goalStatus}</p>
              )}
            </div>
          </section>
        </section>

        <section className="grid items-start gap-6 lg:grid-cols-2">
          <section className="rounded-panel border border-line bg-sheet p-6">
            <h2 className="text-lg font-semibold">Gastos por categoria</h2>
            <p className="mt-1 mb-5 text-sm text-muted">Só saídas deste mês, do maior para o menor.</p>
            <SpendChart transactions={monthTransactions} />
          </section>

          <section className="rounded-panel border border-line bg-sheet p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">Lançamentos</h2>
                <p className="mt-1 text-sm text-muted">
                  {monthTransactions.length === 0
                    ? "Nada neste mês"
                    : `${monthTransactions.length} neste mês`}
                </p>
              </div>
              <Button className="hidden md:inline-flex" onClick={() => setEditor("new")}>
                <Plus className="size-4" />
                Novo lançamento
              </Button>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-1 rounded-control bg-paper p-1" role="group" aria-label="Filtrar">
              {(
                [
                  ["all", "Tudo"],
                  ["income", "Entradas"],
                  ["expense", "Saídas"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                  className={
                    filter === value
                      ? "h-10 rounded-sm bg-sheet text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      : "h-10 rounded-sm text-sm font-medium text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  }
                >
                  {label}
                </button>
              ))}
            </div>

            {visible.length === 0 ? (
              <p className="mt-6 text-sm text-muted">
                {monthTransactions.length === 0
                  ? "Adicione uma entrada ou uma saída para ver o saldo real."
                  : "Nada neste filtro."}
              </p>
            ) : (
              <ul className="mt-2 divide-y divide-line">
                {visible.map((transaction) => {
                  const showDay = transaction.date !== lastDay;
                  lastDay = transaction.date;
                  const category = categoryById(transaction.kind, transaction.categoryId);
                  const Icon = category.icon;
                  return (
                    <li key={transaction.id} className="py-3">
                      {showDay ? (
                        <p className="mb-2 text-xs font-medium tracking-wide text-faint">{dayLabel(transaction.date)}</p>
                      ) : null}
                      <div className="flex items-start gap-3">
                        <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-control bg-paper text-ink">
                          <Icon className="size-4" aria-hidden="true" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-3">
                            <p className="truncate font-medium">
                              {transaction.note || category.label}
                            </p>
                            <p
                              className={`shrink-0 font-semibold tabular-nums ${
                                transaction.kind === "income" ? "text-income" : "text-ink"
                              }`}
                            >
                              {transaction.kind === "income" ? "+ " : ""}
                              {formatBRL(transaction.amountCents)}
                            </p>
                          </div>
                          <div className="mt-1 flex items-center justify-between gap-2">
                            <p className="truncate text-sm text-muted">
                              {category.label}
                              <span className="text-faint"> · {transaction.kind === "income" ? "Entrada" : "Saída"}</span>
                            </p>
                            <div className="flex shrink-0">
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={`Editar ${transaction.note || category.label}`}
                                onClick={() => setEditor(transaction)}
                              >
                                <Pencil className="size-4" />
                              </Button>
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={`Excluir ${transaction.note || category.label}`}
                                onClick={() => setPendingDelete(transaction)}
                              >
                                <Trash2 className="size-4" />
                              </Button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </section>

        <p className="text-sm text-muted">
          A meta padrão é {formatBRL(DEFAULT_GOAL_CENTS)} até você definir a do mês. Os números ficam neste
          navegador.
        </p>
      </main>

      <div className="dock fixed inset-x-0 bottom-0 z-20 border-t border-line bg-paper md:hidden">
        <Button className="w-full" onClick={() => setEditor("new")}>
          <Plus className="size-4" />
          Novo lançamento
        </Button>
      </div>

      <Modal
        open={editor != null}
        onOpenChange={(open) => {
          if (!open) setEditor(null);
        }}
        title={editor && editor !== "new" ? "Editar lançamento" : "Novo lançamento"}
        description="Entrada aumenta o saldo. Saída reduz. A categoria alimenta o gráfico."
      >
        <TransactionForm
          key={editor && editor !== "new" ? editor.id : "new"}
          month={month}
          editing={editor && editor !== "new" ? editor : null}
          onCancel={() => setEditor(null)}
          onSubmit={(draft) => {
            if (editor && editor !== "new") updateTransaction(editor.id, draft);
            else addTransaction(draft);
            setEditor(null);
          }}
        />
      </Modal>

      <ConfirmDialog
        open={pendingDelete != null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title="Excluir este lançamento?"
        description={
          pendingDelete
            ? `${pendingDelete.note || categoryById(pendingDelete.kind, pendingDelete.categoryId).label} · ${formatBRL(pendingDelete.amountCents)}. O saldo deste mês muda na hora.`
            : ""
        }
        confirmLabel="Excluir"
        onConfirm={() => {
          if (pendingDelete) removeTransaction(pendingDelete.id);
          setPendingDelete(null);
        }}
      />
    </div>
  );
}

function Stat({ label, cents }: { label: string; cents: number }) {
  return (
    <div className="px-3 py-4 sm:px-5">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="mt-1 text-sm font-semibold tabular-nums sm:text-xl">{formatBRL(cents)}</dd>
    </div>
  );
}
