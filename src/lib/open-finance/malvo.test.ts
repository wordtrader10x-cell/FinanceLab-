import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CONSENT_COST_CENTS, malvoConfigured, mapMalvoTransaction } from "./malvo.ts";

describe("Malvo → FinanceLab", () => {
  it("crédito bancário vira entrada, débito vira saída", () => {
    assert.equal(mapMalvoTransaction({ id: "1", description: "PIX recebido", amount: 150.5, date: "2026-12-28" })?.kind, "income");
    const out = mapMalvoTransaction({ id: "2", description: "Mercado", amount: -80, date: "2026-12-28" });
    assert.equal(out?.kind, "expense");
    assert.equal(out?.amountCents, 8000);
    assert.equal(out?.categoryId, "alimentacao");
    assert.equal(out?.externalId, "malvo:2");
  });
  it("cartão: compra positiva é saída", () => {
    assert.equal(mapMalvoTransaction({ id: "3", description: "Loja", amount: 50, date: "2026-12-28" }, "CREDIT")?.kind, "expense");
  });
  it("rejeita zero e data inválida", () => {
    assert.equal(mapMalvoTransaction({ id: "4", description: "x", amount: 0, date: "2026-12-28" }), null);
    assert.equal(mapMalvoTransaction({ id: "5", description: "x", amount: 10, date: "ontem" }), null);
  });
  it("sem chaves não está configurado; consentimento ~R$4", () => {
    assert.equal(malvoConfigured({}), false);
    assert.equal(malvoConfigured({ MALVO_CLIENT_ID: "a", MALVO_CLIENT_SECRET: "b" }), true);
    assert.equal(CONSENT_COST_CENTS, 400);
  });
});
