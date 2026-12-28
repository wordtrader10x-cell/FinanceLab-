import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  financeAnswer,
  greetingAudioPath,
  greetingForHour,
  memoryAnswer,
  sanitizeHistory,
  ttsRequestBody,
  greetingPhrase,
  localButlerReply,
  lojaAnswer,
  pickButlerVoice,
  proactiveAlert,
  screenAnswer,
  parseLaunchIntent,
  treatmentRequest,
  type FinanceSummary,
  type LojaContext,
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


const loja: LojaContext = {
  productCount: 2,
  lowStock: ["Pão está acabando: restam 2"],
  stale: [],
  openFiadoCents: 5000,
  overdueFiado: ["Maria está devendo R$ 50,00 desde 2026-12-20, venceu em 2026-12-27"],
  soldTodayCents: 12000,
  profitTodayCents: 6000,
  salesToday: 3,
};

describe("MAGNATA — voz masculina grave, nunca feminina", () => {
  it("exclui voz feminina e prefere masculina pt", () => {
    const choice = pickButlerVoice([
      { name: "Microsoft Maria", lang: "pt-BR" },
      { name: "Microsoft Daniel", lang: "pt-BR" },
    ]);
    assert.equal(choice?.name, "Microsoft Daniel");
    assert.ok((choice?.pitch ?? 1) < 0.8);
  });
  it("sem masculina nomeada, tom bem grave; só feminina, nenhuma", () => {
    assert.equal(pickButlerVoice([{ name: "Google português", lang: "pt-BR" }])?.pitch, 0.5);
    assert.equal(pickButlerVoice([{ name: "Microsoft Maria", lang: "pt-BR" }]), null);
  });
});

describe("MAGNATA — sem mensagem técnica para o cliente", () => {
  it("conversa local não menciona chave/servidor/cérebro", () => {
    for (const text of ["oi", "quem é você", "me conta uma piada", "qual a capital da França?"]) {
      const reply = localButlerReply(text, real, "senhor", 9);
      assert.doesNotMatch(reply, /chave|servidor|cérebro|modelo|configura/i);
    }
  });
});

describe("MAGNATA — enxerga a tela, loja, fiado e avisa antes", () => {
  it("responde o que está na tela sem print", () => {
    const reply = screenAnswer("você está vendo minha tela?", {
      screen: "orçamento de Dezembro de 2026", month: "2026-12",
      incomeCents: real.incomeCents, expenseCents: real.expenseCents,
      balanceCents: real.balanceCents, goalCents: real.goalCents, transactionCount: 7,
    }, "senhor") ?? "";
    assert.match(reply, /Estou vendo/);
    assert.match(reply, /3\.765,44/);
  });
  it("responde fiado, estoque e relatório do dia com números reais", () => {
    assert.match(lojaAnswer("quem me deve no fiado?", loja, "senhor") ?? "", /50,00/);
    assert.match(lojaAnswer("como está o estoque?", loja, "senhor") ?? "", /Pão/);
    assert.match(lojaAnswer("relatório de hoje", loja, "senhor") ?? "", /120,00/);
  });
  it("aviso proativo prioriza fiado vencido", () => {
    assert.match(proactiveAlert(real, loja, "senhor") ?? "", /Maria/);
  });
});

describe("MAGNATA — correção 28/12 tarde (11 itens)", () => {
  it("saudação pré-gravada certa por hora e tratamento", () => {
    assert.equal(greetingAudioPath(9, "senhor"), "/voz/saudacao-dia-senhor.mp3");
    assert.equal(greetingAudioPath(15, "madame"), "/voz/saudacao-tarde-madame.mp3");
    assert.equal(greetingAudioPath(22, "senhor"), "/voz/saudacao-noite-senhor.mp3");
  });
  it("'fala comigo' conversa de verdade, sem frase pronta reprovada", () => {
    const reply = localButlerReply("fala comigo", real, "senhor", 15);
    assert.match(reply, /Estou aqui, senhor/);
    assert.doesNotMatch(reply, /ainda estou aprendendo/);
    assert.doesNotMatch(localButlerReply("qualquer coisa", real, "senhor", 15), /ainda estou aprendendo/);
  });
  it("memória retoma os últimos passos", () => {
    const history = [
      { role: "user" as const, content: "lança 50 de mercado" },
      { role: "assistant" as const, content: "Confirmo a saída de R$ 50,00?" },
    ];
    const reply = memoryAnswer("onde a gente parou?", history, "senhor") ?? "";
    assert.match(reply, /lança 50 de mercado/);
    assert.match(reply, /Continuar daí|continuar daí/);
    assert.equal(memoryAnswer("quanto sobra?", history, "senhor"), null);
  });
  it("histórico técnico antigo some da tela do cliente", () => {
    const clean = sanitizeHistory([
      { role: "assistant" as const, content: "O cérebro ainda não foi ligado no servidor, falta a chave do dono." },
      { role: "user" as const, content: "oi" },
      { role: "assistant" as const, content: "Boa noite, senhor." },
    ]);
    assert.equal(clean.length, 2);
  });
  it("voz de resposta é masculina grave gerada no servidor", () => {
    const body = ttsRequestBody("Boa noite, senhor.");
    assert.equal(body.voice, "Fritz-PlayAI");
    assert.equal(body.response_format, "mp3");
  });
});
