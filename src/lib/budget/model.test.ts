import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_GOAL_CENTS,
  isSeedTransactionId,
  withoutSeedTransactions,
  type Transaction,
} from "./model.ts";

const tx = (id: string, amountCents: number): Transaction => ({
  id,
  kind: "income",
  amountCents,
  categoryId: "salario",
  note: "",
  date: "2026-12-05",
});

describe("começo zerado (28/12/2026)", () => {
  it("meta padrão é zero até o usuário definir a dele", () => {
    assert.equal(DEFAULT_GOAL_CENTS, 0);
  });

  it("reconhece os IDs demonstrativos antigos", () => {
    assert.equal(isSeedTransactionId("seed-salario"), true);
    assert.equal(isSeedTransactionId("seed-aluguel"), true);
    assert.equal(isSeedTransactionId("a1b2c3"), false);
  });

  it("remove demonstrativos e preserva lançamento real do usuário", () => {
    const real = tx("real-1", 50_000);
    const result = withoutSeedTransactions([tx("seed-salario", 820_000), real, tx("seed-mercado", 86_000)]);
    assert.deepEqual(result, [real]);
  });

  it("lista só de demonstrativos vira lista vazia (saldo/entrada/saída zero)", () => {
    assert.deepEqual(withoutSeedTransactions([tx("seed-salario", 820_000)]), []);
    assert.deepEqual(withoutSeedTransactions([]), []);
  });
});
