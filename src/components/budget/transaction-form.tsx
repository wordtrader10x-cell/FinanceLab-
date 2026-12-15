import { ChevronDown } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  categoriesFor,
  centsToInput,
  defaultDateForMonth,
  monthLabel,
  parseMoneyToCents,
  type Kind,
  type Transaction,
} from "@/lib/budget/model";

type Errors = Partial<Record<"amount" | "note" | "date" | "category", string>>;

export function TransactionForm({
  month,
  editing,
  onCancel,
  onSubmit,
}: {
  month: string;
  editing: Transaction | null;
  onCancel: () => void;
  onSubmit: (draft: Omit<Transaction, "id">) => void;
}) {
  const [kind, setKind] = useState<Kind>(editing?.kind ?? "expense");
  const [amount, setAmount] = useState(editing ? centsToInput(editing.amountCents) : "");
  const [categoryId, setCategoryId] = useState(
    editing?.categoryId ?? categoriesFor(editing?.kind ?? "expense")[0].id,
  );
  const [note, setNote] = useState(editing?.note ?? "");
  const [date, setDate] = useState(editing?.date ?? defaultDateForMonth(month));
  const [errors, setErrors] = useState<Errors>({});

  const dateMonth = date.slice(0, 7);
  const outsideMonth = /^\d{4}-\d{2}-\d{2}$/.test(date) && dateMonth !== month;

  function chooseKind(next: Kind) {
    setKind(next);
    const options = categoriesFor(next);
    if (!options.some((category) => category.id === categoryId)) {
      setCategoryId(options[0].id);
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const nextErrors: Errors = {};
    const cents = parseMoneyToCents(amount);
    if (cents == null) nextErrors.amount = "Informe um valor maior que zero. Ex.: 86,50";
    if (note.trim().length > 80) nextErrors.note = "Use no máximo 80 caracteres.";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) nextErrors.date = "Escolha uma data.";
    if (!categoriesFor(kind).some((category) => category.id === categoryId)) {
      nextErrors.category = "Escolha uma categoria.";
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0 || cents == null) return;
    onSubmit({
      kind,
      amountCents: cents,
      categoryId,
      note: note.trim(),
      date,
    });
  }

  const fieldClass =
    "h-11 w-full rounded-control border border-line-strong bg-sheet px-3 text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent";

  return (
    <form className="grid gap-4" onSubmit={handleSubmit}>
      <div className="grid grid-cols-2 gap-1 rounded-control bg-paper p-1" role="group" aria-label="Tipo">
        {(
          [
            ["expense", "Saída"],
            ["income", "Entrada"],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={kind === value}
            onClick={() => chooseKind(value)}
            className={
              kind === value
                ? "h-11 rounded-sm bg-sheet font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                : "h-11 rounded-sm font-medium text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            }
          >
            {label}
          </button>
        ))}
      </div>

      <label className="grid gap-2">
        <span className="text-sm font-medium">Valor</span>
        <input
          id="tx-amount"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0,00"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          className="h-14 w-full rounded-control border border-line-strong bg-sheet px-3 font-display text-figure text-ink tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-accent"
        />
        {errors.amount ? <span className="text-sm text-expense">{errors.amount}</span> : null}
      </label>

      <label className="grid gap-2">
        <span className="text-sm font-medium">Categoria</span>
        <span className="relative block">
          <select
            id="tx-category"
            value={categoryId}
            onChange={(event) => setCategoryId(event.target.value)}
            className={`${fieldClass} appearance-none pr-10`}
          >
            {categoriesFor(kind).map((category) => (
              <option key={category.id} value={category.id}>
                {category.label}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted" />
        </span>
        {errors.category ? <span className="text-sm text-expense">{errors.category}</span> : null}
      </label>

      <label className="grid gap-2">
        <span className="text-sm font-medium">Descrição</span>
        <input
          id="tx-note"
          value={note}
          maxLength={80}
          placeholder="Ex.: Mercado da semana"
          onChange={(event) => setNote(event.target.value)}
          className={fieldClass}
        />
        {errors.note ? <span className="text-sm text-expense">{errors.note}</span> : null}
      </label>

      <label className="grid gap-2">
        <span className="text-sm font-medium">Data</span>
        <input
          id="tx-date"
          type="date"
          value={date}
          onChange={(event) => setDate(event.target.value)}
          className={fieldClass}
        />
        {errors.date ? <span className="text-sm text-expense">{errors.date}</span> : null}
        {outsideMonth ? (
          <span className="text-sm text-muted">
            Este lançamento aparece em {monthLabel(dateMonth)}, não em {monthLabel(month)}.
          </span>
        ) : null}
      </label>

      <div className="mt-2 grid grid-cols-2 gap-2">
        <Button type="button" variant="secondary" onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="submit">{editing ? "Salvar" : "Adicionar"}</Button>
      </div>
    </form>
  );
}
