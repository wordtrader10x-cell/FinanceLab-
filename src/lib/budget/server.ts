import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";

const transactionSchema = z.object({
  id: z.string().min(1).max(100),
  kind: z.enum(["income", "expense"]),
  amountCents: z.number().int().positive().max(1_000_000_000),
  categoryId: z.string().min(1).max(80),
  note: z.string().max(80),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});
const goalSchema = z.record(z.string().regex(/^\d{4}-\d{2}$/), z.number().int().min(0).max(1_000_000_000));
const bootstrapSchema = z.object({
  transactions: z.array(transactionSchema).max(5000),
  goals: goalSchema,
});
const idSchema = z.string().min(1).max(100);
const goalInputSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}$/),
  cents: z.number().int().min(0).max(1_000_000_000),
});

type TransactionRow = {
  id: string;
  kind: "income" | "expense";
  amount_cents: number;
  category_id: string;
  note: string;
  transaction_date: string;
};

async function readBudget(userId: string) {
  const sql = await getSql();
  const rows = await sql<TransactionRow>`
    SELECT id, kind, amount_cents, category_id, note, transaction_date
    FROM budget_transactions WHERE user_id = ${userId}
    ORDER BY transaction_date DESC, created_at DESC
  `;
  const goalRows = await sql<{ month_key: string; amount_cents: number }>`
    SELECT month_key, amount_cents FROM budget_month_goals WHERE user_id = ${userId}
  `;
  return {
    transactions: rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      amountCents: Number(row.amount_cents),
      categoryId: row.category_id,
      note: row.note,
      date: String(row.transaction_date).slice(0, 10),
    })),
    goals: Object.fromEntries(goalRows.map((row) => [row.month_key, Number(row.amount_cents)])),
  };
}

/** Load the signed-in user's records without importing another device's cache. */
export const initializeBudget = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => readBudget(context.userId));

/** Import local records only after the user explicitly confirms the migration. */
export const importLocalBudget = createServerFn({ method: "POST" })
  .validator((input: unknown) => bootstrapSchema.parse(input))
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const count = await sql<{ count: number }>`
      SELECT count(*)::int AS count FROM budget_transactions WHERE user_id = ${context.userId}
    `;
    if (Number(count[0]?.count ?? 0) > 0) {
      throw new Error("Esta conta já possui lançamentos. A importação foi bloqueada para evitar sobrescrever dados.");
    }
    // Demonstrativo antigo (seed-*) nunca é importado para uma conta real,
    // mesmo que um cliente antigo tente enviar.
    for (const tx of data.transactions.filter((item) => !item.id.startsWith("seed-"))) {
      await sql`
        INSERT INTO budget_transactions
          (id, user_id, kind, amount_cents, category_id, note, transaction_date)
        VALUES
          (${tx.id}, ${context.userId}, ${tx.kind}, ${tx.amountCents}, ${tx.categoryId}, ${tx.note}, ${tx.date})
        ON CONFLICT (user_id, id) DO NOTHING
      `;
    }
    for (const [month, cents] of Object.entries(data.goals)) {
      await sql`
        INSERT INTO budget_month_goals (user_id, month_key, amount_cents)
        VALUES (${context.userId}, ${month}, ${cents})
        ON CONFLICT (user_id, month_key) DO NOTHING
      `;
    }
    return readBudget(context.userId);
  });

export const saveBudgetTransaction = createServerFn({ method: "POST" })
  .validator((input: unknown) => transactionSchema.parse(input))
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await sql`
      INSERT INTO budget_transactions
        (id, user_id, kind, amount_cents, category_id, note, transaction_date, updated_at)
      VALUES
        (${data.id}, ${context.userId}, ${data.kind}, ${data.amountCents}, ${data.categoryId}, ${data.note}, ${data.date}, now())
      ON CONFLICT (user_id, id) DO UPDATE SET
        kind = EXCLUDED.kind,
        amount_cents = EXCLUDED.amount_cents,
        category_id = EXCLUDED.category_id,
        note = EXCLUDED.note,
        transaction_date = EXCLUDED.transaction_date,
        updated_at = now()
    `;
    return { ok: true };
  });

export const deleteBudgetTransaction = createServerFn({ method: "POST" })
  .validator((input: unknown) => idSchema.parse(input))
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }) => {
    const sql = await getSql();
    await sql`DELETE FROM budget_transactions WHERE id = ${id} AND user_id = ${context.userId}`;
    return { ok: true };
  });

export const saveBudgetGoal = createServerFn({ method: "POST" })
  .validator((input: unknown) => goalInputSchema.parse(input))
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await sql`
      INSERT INTO budget_month_goals (user_id, month_key, amount_cents, updated_at)
      VALUES (${context.userId}, ${data.month}, ${data.cents}, now())
      ON CONFLICT (user_id, month_key) DO UPDATE SET
        amount_cents = EXCLUDED.amount_cents,
        updated_at = now()
    `;
    return { ok: true };
  });
