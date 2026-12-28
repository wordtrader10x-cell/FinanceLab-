import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  chargeMessage,
  lojaAlerts,
  marginPercent,
  marginWarning,
  pixPayload,
  whatsappChargeUrl,
  type Product,
  type Receivable,
} from "./logic.ts";

const product = (over: Partial<Product>): Product => ({
  id: "1", code: "789", name: "Pão", costCents: 100, priceCents: 200, stock: 10,
  lastSoldAt: "2026-12-27T12:00:00Z", createdAt: "2026-12-01T12:00:00Z", ...over,
});
const receivable = (over: Partial<Receivable>): Receivable => ({
  id: "1", debtorName: "Maria Silva", phone: "11999998888", amountCents: 5000,
  description: "compra", kind: "fiado", createdDate: "2026-12-20", dueDate: "2026-12-27",
  paidAt: null, ...over,
});

describe("Loja MEI — margem e alertas", () => {
  it("calcula margem e avisa prejuízo", () => {
    assert.equal(marginPercent(100, 200), 50);
    assert.match(marginWarning(300, 200) ?? "", /Prejuízo/);
    assert.equal(marginWarning(100, 200), null);
  });
  it("avisa estoque baixo, parado e fiado vencido", () => {
    const alerts = lojaAlerts(
      [product({ stock: 2 }), product({ id: "2", name: "Bolo", lastSoldAt: "2026-11-01T12:00:00Z" })],
      [receivable({})],
      "2026-12-28",
    );
    assert.ok(alerts.some((a) => a.kind === "estoque"));
    assert.ok(alerts.some((a) => a.kind === "parado"));
    assert.ok(alerts.some((a) => a.kind === "fiado"));
  });
});

describe("Caderneta — cobrança educada e Pix do usuário", () => {
  it("mensagem de cobrança com Pix direto na chave do dono", () => {
    const msg = chargeMessage({
      debtorName: "Maria Silva", amountCents: 5000, description: "compra",
      pixKey: "maria@pix", ownerName: "Padaria",
    });
    assert.match(msg, /Olá, Maria/);
    assert.match(msg, /50,00/);
    assert.match(msg, /maria@pix/);
    assert.match(whatsappChargeUrl("11999998888", msg) ?? "", /^https:\/\/wa\.me\/5511999998888\?text=/);
    assert.equal(whatsappChargeUrl("123", msg), null);
  });
  it("payload Pix EMV com valor, chave e CRC", () => {
    const payload = pixPayload({
      pixKey: "dono@pix.com", amountCents: 1234, receiverName: "Paulo Fonseca", receiverCity: "São Paulo",
    }) ?? "";
    assert.match(payload, /^000201/);
    assert.match(payload, /BR\.GOV\.BCB\.PIX/);
    assert.match(payload, /dono@pix\.com/);
    assert.match(payload, /540512\.34/);
    assert.match(payload, /6304[0-9A-F]{4}$/);
    assert.equal(pixPayload({ pixKey: "", amountCents: 100, receiverName: "A", receiverCity: "B" }), null);
  });
});

import { parseProductCommand } from "./logic.ts";
describe("cadastro de produto por voz/texto", () => {
  it("entende nome, custo, preço, estoque e código", () => {
    const cmd = parseProductCommand("cadastra produto coca 2l custo 6,50 preço 10 estoque 12 código 789123");
    assert.deepEqual(cmd, { code: "789123", name: "Coca 2l", costCents: 650, priceCents: 1000, stock: 12 });
  });
  it("sem custo/preço não cadastra no escuro", () => {
    assert.equal(parseProductCommand("cadastra produto coca"), null);
  });
});
