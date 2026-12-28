import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  financeAnswer,
  greetingForHour,
  greetingPhrase,
  parseLaunchIntent,
  treatmentRequest,
  type FinanceSummary,
} from "./logic.ts";

const zero: FinanceSummary = {
  month: "2026-12",
  incomeCents: 0,
  expenseCents: 0,
  balanceCents: 0,
  goalCents: 0,
  transactionCount: 0,
};
const real: FinanceSummary = {
  month: "2026-12",
  incomeCents: 500_000,
  expenseCents: 123_456,
  balanceCents: 376_544,
  goalCents: 100_000,
  transactionCount: 7,
};

describe("MAGNATA — saudação e tratamento", () => {
  it("saúda conforme a hora, senhor/madame", () => {
    assert.equal(greetingForHour(9, "senhor"), "Bom dia, senhor.");
    assert.equal(greetingForHour(15, "madame"), "Boa tarde, madame.");
    assert.equal(greetingForHour(21, "senhor"), "Boa noite, senhor.");
  });
  it("frase de entrada é a cravada por Paulo", () => {
    assert.equal(greetingPhrase(9, "senhor"), "Bom dia, senhor. Em que posso te ajudar?");
    assert.equal(greetingPhrase(20, "madame"), "Boa noite, madame. Em que posso te ajudar?");
  });
  it("entende pedido de tratamento", () => {
    assert.equal(treatmentRequest("me chama de madame"), "madame");
    assert.equal(treatmentRequest("pode me chamar de senhor"), "senhor");
    assert.equal(treatmentRequest("quanto sobra?"), null);
  });
});

describe("MAGNATA — números só do FinanceLab", () => {
  it("conta zerada responde zerado, sem inventar", () => {
    const answer = financeAnswer("quanto sobra?", zero, "senhor") ?? "";
    assert.match(answer, /tudo zerado/);
    assert.match(answer, /R\$\s?0,00/);
  });
  it("resumo usa entrada, saída e sobra calculadas", () => {
    const answer = financeAnswer("quanto sobra?", real, "senhor") ?? "";
    assert.match(answer, /5\.000,00/);
    assert.match(answer, /1\.234,56/);
    assert.match(answer, /3\.765,44/);
  });
  it("pergunta fora do financeiro não vira número inventado", () => {
    assert.equal(financeAnswer("qual a capital da França?", real, "senhor"), null);
  });
});

describe("MAGNATA — proposta de lançamento (só com confirmação)", () => {
  it("propõe gasto com valor e categoria", () => {
    const proposal = parseLaunchIntent("lança um gasto de 50 no mercado");
    assert.equal(proposal?.kind, "expense");
    assert.equal(proposal?.amountCents, 5_000);
    assert.equal(proposal?.categoryId, "alimentacao");
  });
  it("propõe entrada", () => {
    const proposal = parseLaunchIntent("recebi 1.200 de um cliente");
    assert.equal(proposal?.kind, "income");
    assert.equal(proposal?.amountCents, 120_000);
  });
  it("sem valor ou sem intenção, não propõe nada", () => {
    assert.equal(parseLaunchIntent("lança um gasto no mercado"), null);
    assert.equal(parseLaunchIntent("quanto sobra?"), null);
  });
});
