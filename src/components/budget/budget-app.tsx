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
  formatBRL,
  monthLabel,
  parseMoneyToCents,
  shiftMonth,
  currentMonthKey,
  withoutSeedTransactions,
  type Transaction,
} from "@/lib/budget/model";
import { goalForMonth, useBudget } from "@/lib/budget/store";
import { deleteBudgetTransaction, importLocalBudget, initializeBudget, saveBudgetGoal, saveBudgetTransaction } from "@/lib/budget/server";
import { SignInGate, UserButton } from "@/lib/auth/gates";
import { MagnataPanel } from "@/components/magnata/magnata-panel";
import { OpenFinanceCard } from "@/components/open-finance/open-finance-card";
import { LojaPanel } from "@/components/loja/loja-panel";
import { Link } from "@tanstack/react-router";

type Filter = "all" | "income" | "expense";

function sum(transactions: Transaction[], kind: Transaction["kind"]) {
  return transactions.reduce((total, transaction) => total + (transaction.kind === kind ? transaction.amountCents : 0), 0);
}

export function BudgetApp() {
  return (
    <SignInGate fallback={<AccountRequired />}>
      <Planner />
    </SignInGate>
  );
}

function AccountRequired() {
  return (
    <main className="grid min-h-screen place-items-center bg-paper px-5 text-ink">
      <section className="w-full max-w-md rounded-panel border border-line bg-sheet p-5 text-center sm:p-7">
        <p className="font-display text-3xl">FinanceLab</p>
        <h1 className="mt-4 text-xl font-semibold">Entre para acessar suas finanças</h1>
        <p className="mt-2 text-sm text-muted">Crie uma conta ou entre para manter lançamentos e metas sincronizados entre seus dispositivos.</p>
        <Link to="/login" className="mt-6 inline-flex h-11 items-center justify-center rounded-control bg-accent px-5 font-semibold text-white">Entrar ou criar conta</Link>
      </section>
    </main>
  );
}

function Planner() {
  const [syncMessage, setSyncMessage] = useState("Carregando seus dados…");
  const [isLoading, setIsLoading] = useState(true);
  const [showImportPrompt, setShowImportPrompt] = useState(false);
  const [importError, setImportError] = useState("");
  const [localSnapshot, setLocalSnapshot] = useState<{ transactions: Transaction[]; goals: Record<string, number> } | null>(null);
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        await useBudget.persist.rehydrate();
        const remote = await initializeBudget();
        if (!active) return;
        if (remote.transactions.length > 0 || Object.keys(remote.goals).length > 0) {
          useBudget.setState({
            transactions: remote.transactions,
            goalCentsByMonth: remote.goals,
            initialized: true,
          });
          setSyncMessage("Conta sincronizada");
        } else {
          // Conta nova/vazia abre tudo zerado. Só oferece importar se o
          // aparelho tiver lançamento real (demonstrativo seed-* nunca).
          const local = useBudget.getState();
          const realLocal = withoutSeedTransactions(local.transactions);
          useBudget.setState({ transactions: [], goalCentsByMonth: {}, initialized: true });
          if (realLocal.length > 0) {
            setLocalSnapshot({ transactions: realLocal, goals: local.goalCentsByMonth });
            setShowImportPrompt(true);
          }
          setSyncMessage("Conta sem lançamentos");
        }
        setIsLoading(false);
      } catch (error) {
        if (!active) return;
        setSyncMessage(error instanceof Error ? "Não foi possível sincronizar. Verifique sua conexão." : "Falha na sincronização.");
        setIsLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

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

  // Comando de voz do MAGNATA (v15): novo lançamento abre o
  // formulário; voltar ao painel rola para o topo.
  useEffect(() => {
    const newLaunch = () => setEditor("new");
    const showPanel = () => window.scrollTo({ top: 0, behavior: "smooth" });
    window.addEventListener("magnata:new-launch", newLaunch);
    window.addEventListener("magnata:show-panel", showPanel);
    return () => {
      window.removeEventListener("magnata:new-launch", newLaunch);
      window.removeEventListener("magnata:show-panel", showPanel);
    };
  }, []);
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
    void saveBudgetGoal({ data: { month, cents } }).then(() => setSyncMessage("Conta sincronizada")).catch(() => setSyncMessage("Alteração salva neste aparelho; sincronização pendente."));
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

  if (isLoading) {
    return (
      <main className="grid min-h-screen place-items-center bg-paper text-ink">
        <p className="text-sm text-muted">Carregando seus dados financeiros…</p>
      </main>
    );
  }

  let lastDay = "";

  return (
    <div className="min-h-screen bg-paper text-ink">
      <div className="h-1.5 bg-accent" />
      <main className="mx-auto grid w-full min-w-0 max-w-6xl gap-4 px-3 pt-4 pb-24 sm:gap-6 sm:px-6 sm:pt-5 md:pb-10">
        {showImportPrompt ? (
          <section className="rounded-panel border border-line bg-sheet p-4 sm:p-5">
            <h2 className="font-semibold">Dados encontrados neste aparelho</h2>
            <p className="mt-1 text-sm text-muted">A conta está vazia. Você pode importar os lançamentos locais para esta conta. A importação só acontece com sua confirmação.</p>
            {importError ? <p role="alert" className="mt-2 text-sm text-expense">{importError}</p> : null}
            <div className="mt-4 flex flex-wrap gap-2">
              <Button onClick={() => {
                const local = localSnapshot ?? { transactions: [], goals: {} };
                void importLocalBudget({ data: { transactions: withoutSeedTransactions(local.transactions), goals: local.goals } })
                  .then((remote) => {
                    useBudget.setState({ transactions: remote.transactions, goalCentsByMonth: remote.goals, initialized: true });
                    setShowImportPrompt(false);
                    setSyncMessage("Conta sincronizada");
                  })
                  .catch((error) => setImportError(error instanceof Error ? error.message : "Não foi possível importar os dados."));
              }}>Importar dados locais</Button>
              <Button variant="secondary" onClick={() => {
                useBudget.setState({ transactions: [], goalCentsByMonth: {}, initialized: true });
                setLocalSnapshot(null);
                setSyncMessage("Conta sincronizada");
                setShowImportPrompt(false);
              }}>Começar do zero</Button>
            </div>
          </section>
        ) : null}
        <header className="flex flex-col gap-3 border-b border-line pb-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-5 sm:pb-5">
          <div className="flex min-w-0 flex-wrap items-center gap-3 sm:gap-4">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-line-strong bg-sheet sm:size-12">
              <svg
                viewBox="0 0 48 48"
                className="size-7 sm:size-8"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M7 15L15 23L24 7L33 23L41 15L37 36H11L7 15Z"
                  fill="var(--color-accent)"
                  stroke="var(--color-accent)"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
                <path d="M12 40H36" stroke="var(--color-accent)" strokeWidth="2" strokeLinecap="round"/>
                <circle cx="7" cy="12" r="2.5" fill="var(--color-accent)"/>
                <circle cx="24" cy="5" r="2.5" fill="var(--color-accent)"/>
                <circle cx="41" cy="12" r="2.5" fill="var(--color-accent)"/>
              </svg>
            </div>

            <div className="min-w-0 border-r border-line pr-3 sm:pr-4">
              <p className="text-[10px] font-semibold uppercase tracking-[0.18em]">
                <span className="text-accent">IMPÉRIO</span>{" "}
                <span className="text-ink">DIGITAL LAB</span>
              </p>
              <p className="mt-1 hidden text-xs tracking-[0.12em] text-muted min-[430px]:block">
                TECNOLOGIA · INTELIGÊNCIA · FINANÇAS
              </p>
            </div>

            <div className="min-w-0">
              <p className="font-display text-2xl leading-none tracking-tight sm:text-3xl">
                <span className="text-accent">FINANCE</span><span className="text-ink">LAB</span>
              </p>
              <p className="mt-1 text-xs text-muted">
                Orçamento do mês · {syncMessage}
              </p>
            </div>
          </div>

          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto sm:gap-3">
            <UserButton />
            <div className="flex min-w-0 flex-1 items-center gap-1 rounded-xl border border-line bg-sheet px-1 sm:flex-none">
              <Button
                variant="ghost"
                size="icon"
                aria-label="Mês anterior"
                onClick={() => setMonth((current) => shiftMonth(current, -1))}
              >
                <ChevronLeft className="size-5" />
              </Button>
              <p className="min-w-0 flex-1 truncate text-center text-sm font-semibold sm:min-w-36 sm:flex-none">
                {monthLabel(month)}
              </p>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Próximo mês"
                onClick={() => setMonth((current) => shiftMonth(current, 1))}
              >
                <ChevronRight className="size-5" />
              </Button>
            </div>
          </div>
        </header>

        {/* MAGNATA no espaço preto abaixo do nome (teste 28/12/2026):
            rosto oficial, saudação, conversa com memória por usuário. */}
        <MagnataPanel
          month={month}
          screen={`orçamento de ${monthLabel(month)}`}
          incomeCents={income}
          expenseCents={expenses}
          balanceCents={balance}
          goalCents={goal}
          transactionCount={monthTransactions.length}
          onConfirmLaunch={(draft) => {
            // Mesmo caminho do formulário: grava local na hora (painel e
            // saldo mudam já) e sincroniza; falha mantém o lançamento
            // local e mostra sincronização pendente, sem fingir.
            const id = addTransaction(draft);
            const balanceCents = draft.date.startsWith(month)
              ? balance + (draft.kind === "income" ? draft.amountCents : -draft.amountCents)
              : balance;
            const synced = saveBudgetTransaction({ data: { ...draft, id } })
              .then(() => {
                setSyncMessage("Conta sincronizada");
                return true;
              })
              .catch(() => {
                setSyncMessage("Alteração salva neste aparelho; sincronização pendente.");
                return false;
              });
            return { id, balanceCents, synced };
          }}
          onUpdateLaunch={(id, draft, previous) => {
            updateTransaction(id, draft);
            const signed = (item: typeof draft) =>
              item.date.startsWith(month)
                ? item.kind === "income"
                  ? item.amountCents
                  : -item.amountCents
                : 0;
            const balanceCents = balance - signed(previous) + signed(draft);
            const synced = saveBudgetTransaction({ data: { ...draft, id } })
              .then(() => {
                setSyncMessage("Conta sincronizada");
                return true;
              })
              .catch(() => {
                setSyncMessage("Alteração salva neste aparelho; sincronização pendente.");
                return false;
              });
            return { balanceCents, synced };
          }}
          onRemoveLaunch={(id, draft) => {
            removeTransaction(id);
            const balanceCents = draft.date.startsWith(month)
              ? balance - (draft.kind === "income" ? draft.amountCents : -draft.amountCents)
              : balance;
            const synced = deleteBudgetTransaction({ data: id })
              .then(() => {
                setSyncMessage("Conta sincronizada");
                return true;
              })
              .catch(() => {
                setSyncMessage("Exclusão salva neste aparelho; sincronização pendente.");
                return false;
              });
            return { balanceCents, synced };
          }}
          onSetGoal={(cents) => {
            // Mesmo caminho do formulário de meta: grava local na hora
            // (painel muda já) e sincroniza; falha mantém a meta local
            // e mostra sincronização pendente, sem fingir.
            setMonthGoal(month, cents);
            const synced = saveBudgetGoal({ data: { month, cents } })
              .then(() => {
                setSyncMessage("Conta sincronizada");
                return true;
              })
              .catch(() => {
                setSyncMessage("Alteração salva neste aparelho; sincronização pendente.");
                return false;
              });
            return { balanceCents: balance, synced };
          }}
        />

        <OpenFinanceCard />

        <LojaPanel />

        <section className="grid items-start gap-4 sm:gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,0.85fr)]">
          <div className="grid min-w-0 gap-4 sm:gap-6">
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
              <Stat label="Entradas" cents={income} tone="income" />
              <Stat label="Saídas" cents={expenses} tone="expense" />
              <Stat label="Meta" cents={goal} tone="accent" />
            </dl>
          </div>

          <section className="rounded-panel border border-line bg-sheet p-4 sm:p-6">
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

            <div className="mt-4 border-t border-line pt-4 sm:mt-6 sm:pt-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold">Meta de poupança</h2>
                  <p className="text-sm text-muted">
                    {goalIsCustom ? "Definida para este mês." : "Sem meta definida. Começa zerada, você define a sua."}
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

        <section className="grid items-start gap-4 sm:gap-6 lg:grid-cols-2">
          <section className="rounded-panel border border-line bg-sheet p-4 sm:p-6">
            <h2 className="text-lg font-semibold">Gastos por categoria</h2>
            <p className="mt-1 mb-5 text-sm text-muted">Só saídas deste mês, do maior para o menor.</p>
            <SpendChart transactions={monthTransactions} />
          </section>

          <section className="rounded-panel border border-line bg-sheet p-4 sm:p-6">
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
                      ? "h-11 rounded-sm bg-sheet text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      : "h-11 rounded-sm text-sm font-medium text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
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
          Sua conta começa zerada: saldo, entradas, saídas e meta em zero. O saldo aparece conforme você lança. Seus dados são vinculados à sua conta.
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
            if (editor && editor !== "new") {
              updateTransaction(editor.id, draft);
              void saveBudgetTransaction({ data: { ...draft, id: editor.id } }).then(() => setSyncMessage("Conta sincronizada")).catch(() => setSyncMessage("Alteração salva neste aparelho; sincronização pendente."));
            } else {
              const id = addTransaction(draft);
              void saveBudgetTransaction({ data: { ...draft, id } }).then(() => setSyncMessage("Conta sincronizada")).catch(() => setSyncMessage("Alteração salva neste aparelho; sincronização pendente."));
            }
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
          if (pendingDelete) {
            removeTransaction(pendingDelete.id);
            void deleteBudgetTransaction({ data: pendingDelete.id }).then(() => setSyncMessage("Conta sincronizada")).catch(() => setSyncMessage("Exclusão salva neste aparelho; sincronização pendente."));
          }
          setPendingDelete(null);
        }}
      />
    </div>
  );
}

function Stat({
  label,
  cents,
  tone,
}: {
  label: string;
  cents: number;
  tone: "income" | "expense" | "accent";
}) {
  const valueColor = {
    income: "text-income",
    expense: "text-expense",
    accent: "text-accent",
  }[tone];

  return (
    <div className="min-w-0 px-2 py-3 sm:px-5 sm:py-4">
      <dt className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted sm:text-xs">
        {label}
      </dt>
      <dd className={`mt-2 truncate text-sm font-bold tabular-nums tracking-tight sm:text-xl ${valueColor}`}>
        {formatBRL(cents)}
      </dd>
    </div>
  );
}
