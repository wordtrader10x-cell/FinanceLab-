import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { getSql } from "@/lib/db";
import type { Product, Receivable } from "@/lib/loja/logic";

/**
 * Loja do MEI + caderneta de fiado (28/12/2026).
 * Tudo escopado pelo usuário autenticado. Pix é sempre na chave do próprio
 * usuário: aqui não entra dinheiro de ninguém, só registro e cobrança pronta.
 */

export type PixConfig = { pixKey: string; pixName: string; pixCity: string };
export type DayReport = {
  salesCount: number;
  soldCents: number;
  profitCents: number;
  fiadoCents: number;
};

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function readPixConfig(userId: string): Promise<PixConfig> {
  const sql = await getSql();
  const rows = await sql<{ pix_key: string | null; pix_name: string | null; pix_city: string | null }>`
    SELECT pix_key, pix_name, pix_city FROM magnata_preferences WHERE user_id = ${userId}
  `;
  return {
    pixKey: rows[0]?.pix_key ?? "",
    pixName: rows[0]?.pix_name ?? "",
    pixCity: rows[0]?.pix_city ?? "",
  };
}

export async function readProducts(userId: string): Promise<Product[]> {
  const sql = await getSql();
  const rows = await sql<{
    id: string; code: string; name: string; cost_cents: number; price_cents: number;
    stock: number; last_sold_at: string | null; created_at: string;
  }>`
    SELECT id, code, name, cost_cents, price_cents, stock, last_sold_at, created_at
    FROM loja_products WHERE user_id = ${userId} ORDER BY name
  `;
  return rows.map((r) => ({
    id: r.id, code: r.code, name: r.name, costCents: Number(r.cost_cents),
    priceCents: Number(r.price_cents), stock: Number(r.stock),
    lastSoldAt: r.last_sold_at ? String(r.last_sold_at) : null,
    createdAt: String(r.created_at),
  }));
}

export async function readReceivables(userId: string): Promise<Receivable[]> {
  const sql = await getSql();
  const rows = await sql<{
    id: string; debtor_name: string; phone: string | null; amount_cents: number;
    description: string; kind: "fiado" | "emprestimo"; created_date: string;
    due_date: string | null; paid_at: string | null;
  }>`
    SELECT id, debtor_name, phone, amount_cents, description, kind,
           created_date::text AS created_date, due_date::text AS due_date, paid_at
    FROM fiado_receivables WHERE user_id = ${userId}
    ORDER BY paid_at IS NOT NULL, due_date NULLS LAST, created_at DESC
    LIMIT 200
  `;
  return rows.map((r) => ({
    id: r.id, debtorName: r.debtor_name, phone: r.phone,
    amountCents: Number(r.amount_cents), description: r.description, kind: r.kind,
    createdDate: String(r.created_date).slice(0, 10),
    dueDate: r.due_date ? String(r.due_date).slice(0, 10) : null,
    paidAt: r.paid_at ? String(r.paid_at) : null,
  }));
}

export async function dayReport(userId: string, date: string): Promise<DayReport> {
  const sql = await getSql();
  const rows = await sql<{ count: number; sold: number; profit: number; fiado: number }>`
    SELECT count(*)::int AS count,
           COALESCE(SUM(quantity * unit_price_cents), 0)::int AS sold,
           COALESCE(SUM(quantity * (unit_price_cents - unit_cost_cents)), 0)::int AS profit,
           COALESCE(SUM(CASE WHEN payment_method = 'fiado' THEN quantity * unit_price_cents ELSE 0 END), 0)::int AS fiado
    FROM loja_sales WHERE user_id = ${userId} AND sale_date = ${date}
  `;
  const row = rows[0];
  return {
    salesCount: Number(row?.count ?? 0),
    soldCents: Number(row?.sold ?? 0),
    profitCents: Number(row?.profit ?? 0),
    fiadoCents: Number(row?.fiado ?? 0),
  };
}

export const loadLoja = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ date: dateSchema }).parse(input))
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const [products, receivables, report, pix] = await Promise.all([
      readProducts(context.userId),
      readReceivables(context.userId),
      dayReport(context.userId, data.date),
      readPixConfig(context.userId),
    ]);
    return { products, receivables, report, pix };
  });

export const saveProduct = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({
      code: z.string().trim().min(1).max(80),
      name: z.string().trim().min(1).max(120),
      costCents: z.number().int().min(0).max(1_000_000_000),
      priceCents: z.number().int().min(0).max(1_000_000_000),
      stock: z.number().int().min(0).max(1_000_000),
    }).parse(input),
  )
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    await upsertProduct(context.userId, data);
    return { products: await readProducts(context.userId) };
  });

export async function upsertProduct(
  userId: string,
  data: { code: string; name: string; costCents: number; priceCents: number; stock: number },
) {
  const sql = await getSql();
  await sql`
    INSERT INTO loja_products (id, user_id, code, name, cost_cents, price_cents, stock)
    VALUES (${crypto.randomUUID()}, ${userId}, ${data.code}, ${data.name}, ${data.costCents}, ${data.priceCents}, ${data.stock})
    ON CONFLICT (user_id, code) DO UPDATE SET
      name = EXCLUDED.name, cost_cents = EXCLUDED.cost_cents,
      price_cents = EXCLUDED.price_cents, stock = EXCLUDED.stock, updated_at = now()
  `;
}

export const sellProduct = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({
      productId: z.string().min(1).max(80),
      quantity: z.number().int().min(1).max(10_000),
      paymentMethod: z.enum(["pix", "dinheiro", "fiado"]),
      date: dateSchema,
      debtorName: z.string().trim().max(120).optional(),
      phone: z.string().trim().max(30).optional(),
      dueDate: dateSchema.optional(),
    }).parse(input),
  )
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    const updated = await sql<{ name: string; price_cents: number; cost_cents: number; stock: number }>`
      UPDATE loja_products
      SET stock = stock - ${data.quantity}, last_sold_at = now(), updated_at = now()
      WHERE user_id = ${context.userId} AND id = ${data.productId} AND stock >= ${data.quantity}
      RETURNING name, price_cents, cost_cents, stock
    `;
    if (!updated[0]) throw new Error("Estoque insuficiente para esta venda.");
    const product = updated[0];
    const totalCents = Number(product.price_cents) * data.quantity;
    await sql`
      INSERT INTO loja_sales (id, user_id, product_id, product_name, quantity, unit_price_cents, unit_cost_cents, payment_method, sale_date)
      VALUES (${crypto.randomUUID()}, ${context.userId}, ${data.productId}, ${product.name}, ${data.quantity},
              ${Number(product.price_cents)}, ${Number(product.cost_cents)}, ${data.paymentMethod}, ${data.date})
    `;
    if (data.paymentMethod === "fiado") {
      await sql`
        INSERT INTO fiado_receivables (id, user_id, debtor_name, phone, amount_cents, description, kind, created_date, due_date)
        VALUES (${crypto.randomUUID()}, ${context.userId}, ${data.debtorName?.trim() || "Cliente"},
                ${data.phone?.trim() || null}, ${totalCents},
                ${`${data.quantity}x ${product.name}`}, 'fiado', ${data.date}, ${data.dueDate ?? null})
      `;
    }
    const [products, receivables, report] = await Promise.all([
      readProducts(context.userId),
      readReceivables(context.userId),
      dayReport(context.userId, data.date),
    ]);
    return { products, receivables, report, totalCents, productName: product.name, stockLeft: Number(product.stock) };
  });

export const addReceivable = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({
      debtorName: z.string().trim().min(1).max(120),
      phone: z.string().trim().max(30).optional(),
      amountCents: z.number().int().min(1).max(1_000_000_000),
      description: z.string().trim().max(200).default(""),
      kind: z.enum(["fiado", "emprestimo"]),
      date: dateSchema,
      dueDate: dateSchema.optional(),
    }).parse(input),
  )
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await sql`
      INSERT INTO fiado_receivables (id, user_id, debtor_name, phone, amount_cents, description, kind, created_date, due_date)
      VALUES (${crypto.randomUUID()}, ${context.userId}, ${data.debtorName}, ${data.phone?.trim() || null},
              ${data.amountCents}, ${data.description}, ${data.kind}, ${data.date}, ${data.dueDate ?? null})
    `;
    return { receivables: await readReceivables(context.userId) };
  });

export const settleReceivable = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1).max(80), paid: z.boolean() }).parse(input))
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    if (data.paid) {
      await sql`UPDATE fiado_receivables SET paid_at = now() WHERE user_id = ${context.userId} AND id = ${data.id}`;
    } else {
      await sql`UPDATE fiado_receivables SET paid_at = NULL WHERE user_id = ${context.userId} AND id = ${data.id}`;
    }
    return { receivables: await readReceivables(context.userId) };
  });

export const markReminded = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ id: z.string().min(1).max(80) }).parse(input))
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await sql`UPDATE fiado_receivables SET reminded_at = now() WHERE user_id = ${context.userId} AND id = ${data.id}`;
    return { ok: true };
  });

export const savePixConfig = createServerFn({ method: "POST" })
  .validator((input: unknown) =>
    z.object({
      pixKey: z.string().trim().max(120),
      pixName: z.string().trim().max(80),
      pixCity: z.string().trim().max(60),
    }).parse(input),
  )
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const sql = await getSql();
    await sql`
      INSERT INTO magnata_preferences (user_id, pix_key, pix_name, pix_city, updated_at)
      VALUES (${context.userId}, ${data.pixKey || null}, ${data.pixName || null}, ${data.pixCity || null}, now())
      ON CONFLICT (user_id) DO UPDATE SET
        pix_key = EXCLUDED.pix_key, pix_name = EXCLUDED.pix_name,
        pix_city = EXCLUDED.pix_city, updated_at = now()
    `;
    return { pix: await readPixConfig(context.userId) };
  });
