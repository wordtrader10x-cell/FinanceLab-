import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  capabilitiesAnswer,
  financeAnswer,
  freshListeningState,
  greetingAudioPath,
  greetingForHour,
  LISTENING_SILENCE_MS,
  MAGNATA_VOICE_RATE,
  isCapabilityQuestion,
  nextListeningAction,
  splitTtsText,
  cleanTtsText,
  moneyInWords,
  spokenMoneyText,
  shortenSpokenReply,
  TTS_MAX_CHARS,
  routeToBrain,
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
  parseSpokenAmountCents,
  launchDecision,
  launchIntentMissingAmount,
  launchProposalReply,
  launchRecordedReply,
  launchCancelledReply,
  launchNothingPendingReply,
  parseLaunchClarification,
  completeLaunchClarification,
  launchClarificationReply,
  parseLaunchCorrection,
  launchCorrectedReply,
  launchUndoneReply,
  claimsGoalChanged,
  claimsLaunchRecorded,
  capabilityTrapReply,
  completeGoalClarification,
  deniesOwnCapability,
  goalClarificationReply,
  goalRecordedReply,
  parseGoalClarification,
  otherAppScreenReply,
  parseGoalCommand,
  resumeCallDecision,
  treatmentRequest,
  correctTranscript,
  parsePanelCommand,
  panelCommandReply,
  inventedMoneyCents,
  guardBrainReply,
  asksAboutMoney,
  claimsPanelAction,
  phoneScreenAnswer,
  parseFiadoCommand,
  parsePhoneCommand,
  canonicalAppName,
  phoneCommandCode,
  parseAlarmTime,
  parseAlarmAnswer,
  looksLikeUnclearCommand,
  unclearCommandReply,
  lowConfidenceReply,
  isLowConfidenceTranscription,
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

describe("MAGNATA — ordem explícita grava direto, tipo certo", () => {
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
    assert.equal(launchIntentMissingAmount("lança um gasto no mercado"), true);
    assert.equal(launchIntentMissingAmount("quanto sobra?"), false);
  });
  it("valor falado por extenso, como sai da transcrição de voz", () => {
    assert.equal(parseSpokenAmountCents("cinquenta reais"), 5_000);
    assert.equal(parseSpokenAmountCents("mil e duzentos reais"), 120_000);
    assert.equal(parseSpokenAmountCents("cento e vinte e cinco"), 12_500);
    assert.equal(parseSpokenAmountCents("cinquenta reais e cinquenta centavos"), 5_050);
    // "um gasto"/"um cliente" não viram R$ 1,00.
    assert.equal(parseSpokenAmountCents("lança um gasto no mercado"), null);
    const falado = parseLaunchIntent("lança cinquenta reais no mercado");
    assert.equal(falado?.kind, "expense");
    assert.equal(falado?.amountCents, 5_000);
    assert.equal(falado?.categoryId, "alimentacao");
    assert.equal(falado?.note, "Mercado");
    const entrada = parseLaunchIntent("recebi mil e duzentos de um cliente");
    assert.equal(entrada?.kind, "income");
    assert.equal(entrada?.amountCents, 120_000);
  });
  it("formato falado curto e valor certo, sem dado errado", () => {
    const curto = parseLaunchIntent("50 no mercado");
    assert.equal(curto?.kind, "expense");
    assert.equal(curto?.amountCents, 5_000);
    assert.equal(curto?.categoryId, "alimentacao");
    assert.equal(curto?.note, "Mercado");
    const farmacia = parseLaunchIntent("vinte reais na farmácia");
    assert.equal(farmacia?.amountCents, 2_000);
    assert.equal(farmacia?.categoryId, "saude");
    // Dia do mês não rouba o valor.
    assert.equal(parseLaunchIntent("dia 5 paguei 50 no mercado")?.amountCents, 5_000);
    assert.equal(parseLaunchIntent("recebi 1.200 de um cliente")?.amountCents, 120_000);
    assert.equal(parseLaunchIntent("gastei 49,90 no mercado")?.amountCents, 4_990);
    // Menção solta a conta não vira lançamento.
    assert.equal(parseLaunchIntent("minha conta tem 50"), null);
  });
});

describe("MAGNATA — entrada não vira saída; agir sem questionar (28/12/2026)", () => {
  it("tipo explícito vence o verbo genérico, nos dois sentidos", () => {
    const casos: Array<[string, string, number]> = [
      ["lançamento de uma entrada de trezentos", "income", 30_000],
      ["lança uma entrada de trezentos", "income", 30_000],
      ["lança uma entrada de 300", "income", 30_000],
      ["faz um lançamento de uma entrada de trezentos", "income", 30_000],
      ["registra uma saída de cinquenta", "expense", 5_000],
      ["lança uma saída de 300", "expense", 30_000],
      ["anota um gasto de 50 no mercado", "expense", 5_000],
      ["recebi trezentos", "income", 30_000],
      ["entrou 300", "income", 30_000],
    ];
    for (const [fala, kind, cents] of casos) {
      const proposal = parseLaunchIntent(fala);
      assert.equal(proposal?.kind, kind, fala);
      assert.equal(proposal?.amountCents, cents, fala);
      // Ordem explícita: grava direto, sem pergunta de confirmação.
      assert.equal(proposal?.direct, true, fala);
    }
    assert.equal(parseLaunchIntent("lança uma entrada de trezentos")?.note, "Entrada");
    assert.equal(parseLaunchIntent("registra uma saída de cinquenta")?.note, "Gasto");
    assert.equal(parseLaunchIntent("anota um gasto de 50 no mercado")?.note, "Mercado");
  });
  it("pergunta sobre lançamento não grava nada", () => {
    assert.equal(parseLaunchIntent("quanto foi a entrada de 300?"), null);
    assert.equal(parseLaunchIntent("qual foi a saída de cinquenta?"), null);
  });
  it("sem tipo ou sem valor pergunta uma vez; resposta grava direto", () => {
    const semTipo = parseLaunchClarification("lança trezentos");
    assert.equal(semTipo?.kind, null);
    assert.equal(semTipo?.amountCents, 30_000);
    assert.match(launchClarificationReply(semTipo!, "senhor"), /entrada ou saída\?/);
    const completado = completeLaunchClarification(semTipo!, "entrada");
    assert.equal(completado.proposal?.kind, "income");
    assert.equal(completado.proposal?.amountCents, 30_000);
    assert.equal(completado.proposal?.direct, true);

    const semValor = parseLaunchClarification("lança uma entrada");
    assert.equal(semValor?.kind, "income");
    assert.equal(semValor?.amountCents, null);
    assert.match(launchClarificationReply(semValor!, "senhor"), /Quanto foi essa entrada\?/);
    const comValor = completeLaunchClarification(semValor!, "trezentos");
    assert.equal(comValor.proposal?.kind, "income");
    assert.equal(comValor.proposal?.amountCents, 30_000);

    // Com tipo e valor não há pergunta nenhuma.
    assert.equal(parseLaunchClarification("lança uma entrada de trezentos"), null);
  });
  it("correção e desfazer do último lançamento", () => {
    assert.deepEqual(parseLaunchCorrection("errou, era entrada"), { action: "flip", kind: "income" });
    assert.deepEqual(parseLaunchCorrection("corrige, era saída"), { action: "flip", kind: "expense" });
    assert.deepEqual(parseLaunchCorrection("não era saída, era entrada"), { action: "flip", kind: "income" });
    assert.deepEqual(parseLaunchCorrection("desfaz esse lançamento"), { action: "undo" });
    assert.deepEqual(parseLaunchCorrection("apaga o último lançamento"), { action: "undo" });
    assert.equal(parseLaunchCorrection("quanto sobra?"), null);
    const entrada = parseLaunchIntent("lança uma entrada de trezentos")!;
    assert.match(launchCorrectedReply(entrada, "senhor", 730_000), /^Corrigido, senhor: agora é entrada de R\$\s?300,00/);
    assert.match(launchCorrectedReply(entrada, "senhor", 730_000), /sobra do mês agora é R\$\s?7\.300,00/);
    assert.match(launchUndoneReply(entrada, "senhor", 700_000), /^Desfeito, senhor/);
  });
});

describe("MAGNATA — confirmar falando grava; nunca diz lançado sem gravar", () => {
  it("entende confirmação falada/digitada", () => {
    for (const fala of ["confirma", "confirmo", "pode lançar", "sim", "lança aí", "pode gravar", "isso mesmo", "ok", "sim, confirma por favor"])
      assert.equal(launchDecision(fala), "confirm", fala);
  });
  it("entende cancelamento falado/digitado", () => {
    for (const fala of ["não", "cancela", "cancelar", "não lança", "deixa pra lá", "não quero"])
      assert.equal(launchDecision(fala), "cancel", fala);
  });
  it("ressalva ou conversa comum não confirma nada", () => {
    assert.equal(launchDecision("sim, mas muda o valor para 60"), null);
    assert.equal(launchDecision("quanto sobra?"), null);
    assert.equal(launchDecision("lança 50 no mercado"), null);
    assert.equal(launchDecision(""), null);
  });
  it("proposta de imagem pede confirmação e não afirma lançamento", () => {
    const proposal = parseLaunchIntent("lança cinquenta reais no mercado")!;
    const reply = launchProposalReply(proposal, "senhor");
    assert.match(reply, /Posso lançar a saída de R\$\s?50,00 em Mercado/);
    assert.match(reply, /confirma/);
    assert.equal(claimsLaunchRecorded(reply), false);
  });
  it("só anuncia lançado com sobra nova real; pendente é honesto", () => {
    const proposal = parseLaunchIntent("50 no mercado")!;
    const ok = launchRecordedReply(proposal, "senhor", -5_000);
    assert.match(ok, /^Lançado, senhor: saída de R\$\s?50,00 em Mercado/);
    assert.match(ok, /sobra do mês agora é -R\$\s?50,00/);
    assert.doesNotMatch(ok, /pendente/);
    const pendente = launchRecordedReply(proposal, "senhor", -5_000, true);
    assert.match(pendente, /salvo neste aparelho; a sincronização ficou pendente/);
    assert.match(launchCancelledReply("senhor"), /Não lancei nada/);
    assert.match(launchNothingPendingReply("senhor"), /Ainda não lancei nada/);
  });
  it("trava anti-fachada reconhece afirmação de lançamento", () => {
    for (const fala of [
      "Pronto, senhor, lancei os 50 reais no mercado.",
      "Foi lançado, senhor.",
      "Lançamento gravado com sucesso.",
      "Registrei a saída para o senhor.",
    ])
      assert.equal(claimsLaunchRecorded(fala), true, fala);
    for (const fala of [
      "Posso lançar 50 reais no mercado, senhor?",
      "Ainda não lancei nada, senhor.",
      "Quer que eu lance esse gasto?",
    ])
      assert.equal(claimsLaunchRecorded(fala), false, fala);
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
  it("voz de resposta é masculina grave gerada no servidor, em WAV (limite do Orpheus)", () => {
    const body = ttsRequestBody("Boa noite, senhor.");
    assert.equal(body.model, "canopylabs/orpheus-v1-english");
    assert.equal(body.voice, "troy");
    assert.equal(body.response_format, "wav");
    assert.ok(body.input.length <= TTS_MAX_CHARS);
  });
  it("resposta longa é quebrada em pedaços <=200 respeitando frases/palavras", () => {
    const text =
      "Boa tarde, senhor. " +
      "O senhor gastou cinquenta reais no mercado hoje e ainda sobram trezentos reais neste mês. ".repeat(4) +
      "Quer que eu lance mais alguma coisa?";
    const chunks = splitTtsText(text);
    for (const chunk of chunks) assert.ok(chunk.length <= 200, chunk);
    // v17: a fala é curta (2 frases); o resto não é falado.
    assert.equal(chunks.join(" "), shortenSpokenReply(text));
    assert.deepEqual(splitTtsText("   "), []);
    assert.deepEqual(splitTtsText("Oi, senhor."), ["Oi, senhor."]);
    const longWord = splitTtsText("a".repeat(450));
    assert.deepEqual(longWord.map((c) => c.length), [200, 101]);
  });
  it("velocidade da voz é 1,2x (Paulo aprovou a voz e mandou só acelerar)", () => {
    assert.equal(MAGNATA_VOICE_RATE, 1.2);
  });
});

describe("MAGNATA — roteamento (Paulo, 28/12/2026 15:13)", () => {
  const paulo: FinanceSummary = {
    month: "2026-12", incomeCents: 700_000, expenseCents: 0,
    balanceCents: 700_000, goalCents: 150_000, transactionCount: 2,
  };
  it("'faz um resumo do que vc pode fazer' NÃO cai no resumo financeiro", () => {
    const q = "Faz um resumo do que vc pode fazer aqui nesse app";
    assert.equal(isCapabilityQuestion(q), true);
    assert.equal(financeAnswer(q, paulo, "senhor"), null);
    assert.equal(routeToBrain(q), true);
  });
  it("capacidades reais, sem inventar banco conectado nem voo na web", () => {
    const reply = capabilitiesAnswer("senhor");
    assert.match(reply, /QR Code/);
    assert.match(reply, /caderneta de fiado/);
    assert.match(reply, /imagem/);
    assert.match(reply, /ainda não está ligada/);
    assert.match(reply, /aplicativo instalado/);
    assert.doesNotMatch(reply, /7\.000|1\.500/);
    assert.match(localButlerReply("o que vc pode fazer aqui?", paulo, "senhor", 15), /caderneta/);
  });
  it("'quanto entrou esse mês' continua certo e local", () => {
    assert.match(financeAnswer("quanto entrou esse mês?", paulo, "senhor") ?? "", /7\.000,00/);
    assert.equal(routeToBrain("quanto entrou esse mês?"), false);
    assert.match(financeAnswer("faz um resumo do mês", paulo, "senhor") ?? "", /7\.000,00/);
    assert.match(financeAnswer("qual minha meta?", paulo, "senhor") ?? "", /1\.500,00/);
  });
  it("pergunta geral vai ao cérebro (mock), comando financeiro não", async () => {
    const calls: string[] = [];
    const mockBrain = async (q: string) => { calls.push(q); return "resposta do cérebro"; };
    const answer = async (q: string) =>
      routeToBrain(q) ? mockBrain(q) : financeAnswer(q, paulo, "senhor");
    assert.equal(await answer("qual a capital da França?"), "resposta do cérebro");
    assert.equal(await answer("me conta uma novidade"), "resposta do cérebro");
    assert.match((await answer("quanto sobra?")) ?? "", /7\.000,00/);
    assert.deepEqual(calls, ["qual a capital da França?", "me conta uma novidade"]);
  });
});

describe("MAGNATA — escuta sem interromper (Paulo, 28/12/2026)", () => {
  it("não envia no final nem em pausa curta; envia após a pausa clara", () => {
    let s = freshListeningState();
    let r = nextListeningAction(s, { type: "interim", transcript: "lança cinquenta", at: 1_000 });
    assert.equal(r.action.type, "wait");
    s = r.state;
    // Android fecha a frase no meio: final NÃO pode disparar resposta.
    r = nextListeningAction(s, { type: "final", transcript: "lança cinquenta no mercado", at: 1_800 });
    assert.equal(r.action.type, "wait");
    s = r.state;
    // Pausa curta (800ms): continua ouvindo, sem enviar.
    r = nextListeningAction(s, { type: "silence", at: 2_600 });
    assert.equal(r.action.type, "wait");
    // Reconhecimento encerrou na pausa curta: reinicia preservando o ouvido.
    r = nextListeningAction(s, { type: "end", at: 2_700 });
    assert.equal(r.action.type, "restart");
    assert.equal(r.state.heard, "lança cinquenta no mercado");
    s = r.state;
    // Ele continua falando depois da pausa: acumula, não envia ainda.
    r = nextListeningAction(s, {
      type: "interim",
      transcript: "lança cinquenta no mercado e vinte na farmácia",
      at: 3_200,
    });
    assert.equal(r.action.type, "wait");
    s = r.state;
    // Pausa clara de silêncio: agora sim, envia a fala inteira uma vez.
    r = nextListeningAction(s, { type: "silence", at: 3_200 + LISTENING_SILENCE_MS });
    assert.deepEqual(r.action, {
      type: "send",
      transcript: "lança cinquenta no mercado e vinte na farmácia",
    });
    assert.equal(nextListeningAction(r.state, { type: "end", at: 9_999 }).action.type, "wait");
  });
  it("parcial sem final também espera a pausa e depois responde", () => {
    let r = nextListeningAction(freshListeningState(), {
      type: "interim",
      transcript: "Fala comigo, magnata",
      at: 0,
    });
    r = nextListeningAction(r.state, { type: "end", at: 500 });
    assert.equal(r.action.type, "restart");
    r = nextListeningAction(r.state, { type: "silence", at: LISTENING_SILENCE_MS });
    assert.deepEqual(r.action, { type: "send", transcript: "Fala comigo, magnata" });
  });
  it("v19: silêncio/erro repetido NÃO para a conversa (responde e para, nunca mais)", () => {
    let s = freshListeningState();
    for (let i = 0; i < 10; i++) {
      const r = nextListeningAction(s, { type: "end", at: i });
      assert.equal(r.action.type, "restart");
      s = r.state;
    }
    assert.equal(
      nextListeningAction(s, { type: "error", error: "transcricao-rede" }).action.type,
      "restart",
    );
    // Só microfone negado pede toque.
    assert.equal(
      nextListeningAction(freshListeningState(), { type: "error", error: "not-allowed" }).action.type,
      "ask-touch",
    );
  });
});

describe("MAGNATA — meta por ordem direta, sem mandar fazer na mão (28/12/2026 19:26)", () => {
  it("ordens exatas viram comando com o valor certo", () => {
    assert.deepEqual(parseGoalCommand("altera a meta para três mil"), { amountCents: 300_000 });
    assert.deepEqual(parseGoalCommand("muda a meta de poupança para 3.000"), { amountCents: 300_000 });
    assert.deepEqual(parseGoalCommand("coloca a meta em R$ 3.000,00"), { amountCents: 300_000 });
    assert.deepEqual(parseGoalCommand("define a meta do mês em dois mil e quinhentos"), { amountCents: 250_000 });
    assert.deepEqual(parseGoalCommand("ajusta a meta para 3000"), { amountCents: 300_000 });
    // Valor antigo citado não rouba o novo.
    assert.deepEqual(
      parseGoalCommand("a meta atual é 1.500, altera a meta para 3.000"),
      { amountCents: 300_000 },
    );
  });
  it("meta zero é permitida, como no formulário", () => {
    assert.deepEqual(parseGoalCommand("zera a meta"), { amountCents: 0 });
    assert.deepEqual(parseGoalCommand("meta zero"), { amountCents: 0 });
    assert.deepEqual(parseGoalCommand("coloca a meta em 0"), { amountCents: 0 });
    assert.match(goalRecordedReply(0, "senhor", 400_000), /Meta zerada.*sem meta.*4\.000,00/);
  });
  it("pergunta sobre a meta NÃO altera nada", () => {
    for (const q of ["qual minha meta?", "quanto falta pra meta?", "como está a meta?", "qual a meta do mês?"]) {
      assert.equal(parseGoalCommand(q), null, q);
      assert.equal(parseGoalClarification(q), false, q);
    }
    const paulo: FinanceSummary = {
      month: "2026-12", incomeCents: 400_000, expenseCents: 0,
      balanceCents: 400_000, goalCents: 150_000, transactionCount: 2,
    };
    assert.match(financeAnswer("qual minha meta?", paulo, "senhor") ?? "", /1\.500,00.*4\.000,00.*já cobre/);
    assert.match(financeAnswer("quanto falta pra meta?", { ...paulo, balanceCents: 100_000 }, "senhor") ?? "", /faltam R\$\s500,00/);
  });
  it("ordem sem valor pergunta uma vez; resposta executa direto", () => {
    assert.equal(parseGoalCommand("altera a meta"), null);
    assert.equal(parseGoalClarification("altera a meta"), true);
    assert.match(goalClarificationReply("senhor"), /Ainda não alterei a meta, senhor\. Para quanto\?/);
    assert.equal(completeGoalClarification("três mil"), 300_000);
    assert.equal(completeGoalClarification("3.000"), 300_000);
    assert.equal(completeGoalClarification("zero"), 0);
    assert.equal(completeGoalClarification("não sei"), null);
  });
  it("anúncio só depois de gravar, com sobra real: cobre ou quanto falta", () => {
    assert.match(
      goalRecordedReply(300_000, "senhor", 400_000),
      /Meta alterada, senhor: R\$\s3\.000,00\. A sobra atual é R\$\s4\.000,00 e já cobre a meta\./,
    );
    assert.match(
      goalRecordedReply(300_000, "senhor", 100_000),
      /faltam R\$\s2\.000,00 para cobrir a meta/,
    );
    assert.match(goalRecordedReply(300_000, "senhor", 400_000, true), /sincronização ficou pendente/);
  });
  it("trava: 'não tenho capacidade técnica' e mandar tocar em Alterar caem", () => {
    const defeito =
      "Vejo na imagem que a meta ainda aparece como R$ 1.500,00, senhor. Peço desculpas pela confusão, mas não tenho a capacidade técnica de alterar a meta de poupança diretamente no painel. Por favor, toque no botão \"Alterar\" ao lado de \"Meta de poupança\" na tela para ajustar o valor para R$ 3.000,00.";
    assert.equal(deniesOwnCapability(defeito), true);
    assert.equal(claimsGoalChanged("Alterei a meta para R$ 3.000,00, senhor."), true);
    assert.equal(claimsGoalChanged("Ainda não alterei a meta, senhor. Para quanto?"), false);
    assert.match(capabilityTrapReply("senhor"), /eu faço aqui mesmo/);
    assert.match(capabilitiesAnswer("senhor"), /alterar a meta de poupança/);
    assert.equal(routeToBrain("altera a meta para três mil"), false);
  });
});

describe("MAGNATA — retoma sozinho ao voltar; vê a tela do FinanceLab (28/12/2026 19:29)", () => {
  const base = {
    voiceOn: true, mode: "voz" as const, callIntent: true,
    greeted: true, busy: false, alreadyListening: false,
  };
  it("saiu com a ligação ligada e voltou: retoma ouvindo, sem saudação de novo", () => {
    assert.equal(resumeCallDecision(base), "resume-listening");
    assert.equal(resumeCallDecision({ ...base, greeted: false }), "greet");
  });
  it("voz desligada de propósito ou modo texto: não religa por cima", () => {
    assert.equal(resumeCallDecision({ ...base, voiceOn: false }), "none");
    assert.equal(resumeCallDecision({ ...base, mode: "texto" }), "none");
    assert.equal(resumeCallDecision({ ...base, callIntent: false }), "none");
    assert.equal(resumeCallDecision({ ...base, busy: true }), "none");
    assert.equal(resumeCallDecision({ ...base, alreadyListening: true }), "none");
  });
  it("responde sobre a tela com os números atuais e a última ação", () => {
    const reply = screenAnswer("você está vendo minha tela?", {
      screen: "orçamento de dezembro de 2026", month: "2026-12",
      incomeCents: 400_000, expenseCents: 0, balanceCents: 400_000,
      goalCents: 300_000, transactionCount: 2,
      lastAction: "alterou a meta para R$ 3.000,00",
    }, "senhor") ?? "";
    assert.match(reply, /Estou vendo, senhor/);
    assert.match(reply, /sobra R\$\s4\.000,00 e meta de R\$\s3\.000,00/);
    assert.match(reply, /Última ação: alterou a meta/);
  });
  it("tela de outros apps na web: honesto, etapa de APK, sem fingir", () => {
    assert.match(
      otherAppScreenReply("você consegue ver a tela do WhatsApp?", "senhor") ?? "",
      /aplicativo instalado.*permissões/,
    );
    assert.match(
      otherAppScreenReply("fica por cima dos outros apps", "senhor") ?? "",
      /não vou fingir/,
    );
    assert.equal(otherAppScreenReply("qual minha meta?", "senhor"), null);
  });
});

describe("MAGNATA v15 — precisão, painel e anti-delírio", () => {
  it("corrige transcrição das palavras de comando", () => {
    assert.equal(correctTranscript("abre o que erre code"), "abre o QR Code");
    assert.equal(correctTranscript("lansa uma em trada de trezentos"), "lança uma entrada de trezentos");
    assert.equal(correctTranscript("quanto saiu esse mês"), "quanto saiu esse mês");
  });
  it("ordem falada com transcrição corrigida lança tipo e valor certos", () => {
    const entrada = parseLaunchIntent(correctTranscript("lansa uma em trada de trezentos"));
    assert.equal(entrada?.kind, "income");
    assert.equal(entrada?.amountCents, 30_000);
    const saida = parseLaunchIntent(correctTranscript("lança uma saída de cinquenta reais no mercado"));
    assert.equal(saida?.kind, "expense");
    assert.equal(saida?.amountCents, 5_000);
  });
  it("abrir QR Code é comando de painel, pergunta não abre", () => {
    assert.deepEqual(parsePanelCommand("abre o QR Code"), { type: "open-qr" });
    assert.deepEqual(parsePanelCommand("manda abrir o que erre code"), { type: "open-qr" });
    assert.deepEqual(parsePanelCommand("lê o código de barras"), { type: "open-qr" });
    assert.equal(parsePanelCommand("o que é QR Code?"), null);
    assert.deepEqual(parsePanelCommand("mostra a caderneta"), { type: "show-fiado" });
    assert.match(panelCommandReply({ type: "open-qr" }, "senhor"), /câmera do QR Code/);
  });
  it("número inventado e ação afirmada sem executar são detectados", () => {
    assert.equal(inventedMoneyCents("Sobram R$ 9.999,00, senhor.", [376_544]), 999_900);
    assert.equal(inventedMoneyCents("Sobram R$ 3.765,44, senhor.", [376_544]), null);
    assert.equal(claimsPanelAction("Abri a câmera, senhor."), true);
    assert.equal(claimsPanelAction("Não abri a câmera ainda, senhor."), false);
  });
});

describe("MAGNATA v15 — tela do celular sem mentir", () => {
  it("sem dado real, diz que não está vendo", () => {
    const r = phoneScreenAnswer("tu está vendo a tela do meu celular?", null, null, "senhor") ?? "";
    assert.match(r, /não estou vendo/);
    assert.doesNotMatch(r, /sobra|R\$/);
  });
  it("com texto real da acessibilidade, descreve a tela atual", () => {
    const r = phoneScreenAnswer(
      "o que eu estou fazendo?",
      "Configurações | Acessibilidade | MAGNATA vendo a tela | Ativado",
      "com.android.settings",
      "senhor",
    ) ?? "";
    assert.match(r, /Configurações do Android/);
    assert.match(r, /Acessibilidade/);
  });
  it("pergunta financeira não vira tela do celular", () => {
    assert.equal(phoneScreenAnswer("quanto sobra?", "x | y", null, "senhor"), null);
  });
});

describe("MAGNATA v15 — três mil não vira três reais", () => {
  it("valor com mil por extenso e em algarismo", () => {
    assert.equal(parseLaunchIntent("lança uma entrada de três mil reais")?.amountCents, 300_000);
    assert.equal(parseLaunchIntent("entrada de 3 mil")?.amountCents, 300_000);
    assert.equal(parseLaunchIntent("lança uma saída de três mil e quinhentos")?.amountCents, 350_000);
    assert.equal(parseLaunchIntent("lança três mil de entrada")?.kind, "income");
  });
});

describe("MAGNATA v15 — caderneta por voz grava", () => {
  it("nome, valor e tipo falados", () => {
    assert.deepEqual(parseFiadoCommand("nome Zé, valor trezentos reais, tipo fiado"),
      { debtorName: "Zé", amountCents: 30_000, kind: "fiado" });
    assert.deepEqual(parseFiadoCommand("empresta quinhentos pro Carlos"),
      { debtorName: "Carlos", amountCents: 50_000, kind: "emprestimo" });
    assert.equal(parseFiadoCommand("quem me deve?"), null);
  });
});

describe("MAGNATA v16 — frases exatas do Paulo executam sem cérebro", () => {
  it("lançar entrada/saída de três mil grava direto com tipo certo", () => {
    assert.deepEqual(
      (({ kind, amountCents }) => ({ kind, amountCents }))(
        parseLaunchIntent("lança uma entrada de três mil reais")!,
      ),
      { kind: "income", amountCents: 300_000 },
    );
    assert.equal(parseLaunchIntent("lança uma saída de três mil reais")?.kind, "expense");
    assert.equal(parseLaunchIntent("executa aí, lança uma entrada de trezentos")?.amountCents, 30_000);
  });
  it("abrir QR Code, meta e caderneta Zé trezentos fiado", () => {
    assert.deepEqual(parsePanelCommand("abre o QR Code"), { type: "open-qr" });
    assert.deepEqual(parseGoalCommand("altera a meta para três mil"), { amountCents: 300_000 });
    assert.deepEqual(parseFiadoCommand("coloca na caderneta o Zé, trezentos reais, fiado"),
      { debtorName: "Zé", amountCents: 30_000, kind: "fiado" });
    assert.deepEqual(parseFiadoCommand("nome Zé valor trezentos tipo fiado"),
      { debtorName: "Zé", amountCents: 30_000, kind: "fiado" });
  });
  it("controlar o celular: despertador, app, menu, voltar, tocar, rolar", () => {
    assert.deepEqual(parsePhoneCommand("liga o despertador para as sete"),
      { type: "alarme", hour: 7, minute: 0 });
    assert.deepEqual(parsePhoneCommand("coloca o despertador para sete e meia da noite"),
      { type: "alarme", hour: 19, minute: 30 });
    assert.deepEqual(parsePhoneCommand("liga o despertador"), { type: "alarme-sem-hora" });
    assert.deepEqual(parsePhoneCommand("abre o WhatsApp"), { type: "abrir-app", app: "whatsapp" });
    assert.deepEqual(parsePhoneCommand("abre meu menu de ferramentas"), { type: "menu-apps" });
    assert.deepEqual(parsePanelCommand("fecha o QR Code"), { type: "close-qr" });
    assert.deepEqual(parsePanelCommand("fecha a câmera"), { type: "close-qr" });
    assert.deepEqual(parsePanelCommand("sai da câmera"), { type: "close-qr" });
    assert.deepEqual(parsePanelCommand("fecha"), { type: "close-qr" });
    assert.equal(panelCommandReply({ type: "close-qr" }, "senhor"), "Fechei a câmera, senhor.");
    assert.deepEqual(parsePhoneCommand("volta"), { type: "voltar" });
    assert.deepEqual(parsePhoneCommand("toca em configurações"),
      { type: "tocar", target: "configuracoes" });
    assert.deepEqual(parsePhoneCommand("rola para baixo"), { type: "rolar-baixo" });
    assert.equal(phoneCommandCode({ type: "alarme", hour: 7, minute: 5 }), "alarme:7:05");
    assert.deepEqual(parseAlarmTime("19:45"), { hour: 19, minute: 45 });
  });
  it("comando de painel não vira comando do celular e pergunta não executa", () => {
    assert.equal(parsePhoneCommand("abre o QR Code"), null);
    assert.equal(parsePhoneCommand("abre a loja"), null);
    assert.equal(parsePhoneCommand("como eu ligo o despertador?"), null);
    assert.equal(parsePhoneCommand("quanto sobra?"), null);
  });
  it("ordem confusa repete o que ouviu e não executa", () => {
    assert.equal(looksLikeUnclearCommand("lança o negócio dos reais aí"), true);
    assert.equal(looksLikeUnclearCommand("quanto sobra esse mês?"), false);
    assert.match(unclearCommandReply("lança o negócio", "senhor"), /Ouvi "lança o negócio".*não executei nada/i);
  });
  it("v17: frases exatas do Paulo executam (abro o Google etc.)", () => {
    assert.deepEqual(parsePhoneCommand("Abro o Google."), { type: "abrir-app", app: "google" });
    assert.deepEqual(parsePhoneCommand("abre o Google"), { type: "abrir-app", app: "google" });
    assert.deepEqual(parsePhoneCommand("abre o WhatsApp"), { type: "abrir-app", app: "whatsapp" });
    assert.deepEqual(parsePhoneCommand("abre as configurações"), { type: "abrir-app", app: "configuracoes" });
    assert.deepEqual(parsePhoneCommand("liga o despertador para as sete"), { type: "alarme", hour: 7, minute: 0 });
    assert.deepEqual(parsePhoneCommand("abre meu menu de ferramentas"), { type: "menu-apps" });
    assert.deepEqual(parsePanelCommand("fecha o QR Code"), { type: "close-qr" });
    assert.deepEqual(parsePanelCommand("fecha a câmera"), { type: "close-qr" });
    assert.deepEqual(parsePanelCommand("sai da câmera"), { type: "close-qr" });
    assert.deepEqual(parsePanelCommand("fecha"), { type: "close-qr" });
    assert.equal(panelCommandReply({ type: "close-qr" }, "senhor"), "Fechei a câmera, senhor.");
    assert.equal(looksLikeUnclearCommand("abro o negócio aí"), true); // v24: ordem não entendida repete o ouvido
  });
  it("v19: despertador sem hora pergunta e a resposta cria (sete etc.)", () => {
    assert.deepEqual(parsePhoneCommand("liga o despertador"), { type: "alarme-sem-hora" });
    assert.deepEqual(parseAlarmAnswer("sete"), { hour: 7, minute: 0 });
    assert.deepEqual(parseAlarmAnswer("para as sete"), { hour: 7, minute: 0 });
    assert.deepEqual(parseAlarmAnswer("sete e meia da manhã"), { hour: 7, minute: 30 });
    assert.deepEqual(parseAlarmAnswer("7h30"), { hour: 7, minute: 30 });
    assert.equal(parseAlarmAnswer("cancela"), null);
    assert.deepEqual(parsePhoneCommand("liga o despertador para as sete"),
      { type: "alarme", hour: 7, minute: 0 });
    assert.deepEqual(parsePhoneCommand("abre o Google"), { type: "abrir-app", app: "google" });
    assert.deepEqual(parsePhoneCommand("abre a Play Store"), { type: "abrir-app", app: "play store" });
  });
  it("v21: grafia errada de app conhecido abre o app certo (yotube)", () => {
    assert.deepEqual(parsePhoneCommand("abre o yotube"), { type: "abrir-app", app: "youtube" });
    assert.deepEqual(parsePhoneCommand("abro o iutube"), { type: "abrir-app", app: "youtube" });
    assert.deepEqual(parsePhoneCommand("abre o uatizapi"), { type: "abrir-app", app: "whatsapp" });
    assert.deepEqual(parsePhoneCommand("abre o gugou"), { type: "abrir-app", app: "google" });
    assert.deepEqual(parsePhoneCommand("abre o instagran"), { type: "abrir-app", app: "instagram" });
    assert.deepEqual(parsePhoneCommand("abre o tique toque"), { type: "abrir-app", app: "tiktok" });
    assert.equal(canonicalAppName("yotube"), "youtube");
    assert.equal(correctTranscript("abre o yotube"), "abre o YouTube");
  });
  it("v23: frase exata do print 06:04 cria despertador (ative 07h)", () => {
    assert.deepEqual(parsePhoneCommand("Ative o despertador para as 07h"),
      { type: "alarme", hour: 7, minute: 0 });
    for (const phrase of [
      "ative o despertador para as 7h",
      "ativar o alarme para as sete",
      "ativa o despertador para sete da manhã",
      "ativo o despertador para as 07:00",
      "ligue o despertador para as sete",
      "configure o alarme para as sete e meia",
      "crie um despertador para as sete",
      "defina o alarme para as 7 horas",
      "programe o despertador para as sete",
      "agende o alarme para as sete da noite",
      "configuro o despertador para as sete",
      "me acorde às sete",
    ]) {
      assert.equal(parsePhoneCommand(phrase)?.type, "alarme", phrase);
    }
    assert.deepEqual(parsePhoneCommand("ative o despertador"), { type: "alarme-sem-hora" });
    assert.deepEqual(parsePhoneCommand("agende o alarme para as sete da noite"),
      { type: "alarme", hour: 19, minute: 0 });
  });
  it("v23: nenhuma conjugação de ordem cai em sem comando", () => {
    // Abrir/fechar app e QR
    assert.deepEqual(parsePhoneCommand("abra o Google"), { type: "abrir-app", app: "google" });
    assert.deepEqual(parsePhoneCommand("inicie o WhatsApp"), { type: "abrir-app", app: "whatsapp" });
    assert.deepEqual(parsePhoneCommand("execute o YouTube"), { type: "abrir-app", app: "youtube" });
    assert.deepEqual(parsePanelCommand("abra o QR Code"), { type: "open-qr" });
    assert.deepEqual(parsePanelCommand("feche o QR Code"), { type: "close-qr" });
    assert.deepEqual(parsePanelCommand("fecho a câmera"), { type: "close-qr" });
    assert.deepEqual(parsePanelCommand("mostre a caderneta"), { type: "show-fiado" });
    assert.deepEqual(parsePanelCommand("volte ao painel"), { type: "show-panel" });
    // Lançar / meta / caderneta
    assert.equal(parseLaunchIntent("lance uma entrada de trezentos")?.kind, "income");
    assert.equal(parseLaunchIntent("lanço uma saída de cinquenta")?.kind, "expense");
    assert.equal(parseLaunchIntent("registre uma entrada de trezentos")?.amountCents, 30_000);
    assert.equal(parseLaunchIntent("anote um gasto de cinquenta")?.kind, "expense");
    assert.deepEqual(parseGoalCommand("defina a meta para três mil"), { amountCents: 300_000 });
    assert.deepEqual(parseGoalCommand("configure a meta para três mil"), { amountCents: 300_000 });
    assert.deepEqual(parseGoalCommand("altero a meta para três mil"), { amountCents: 300_000 });
    assert.deepEqual(parseGoalCommand("zere a meta"), { amountCents: 0 });
    assert.equal(parseFiadoCommand("empreste trezentos pro Carlos")?.kind, "emprestimo");
    assert.equal(parseFiadoCommand("empresto trezentos pro Carlos")?.debtorName, "Carlos");
    assert.equal(parseFiadoCommand("anote na caderneta o Zé, trezentos reais, fiado")?.debtorName, "Zé");
    // Menu / tocar / rolar / voltar
    assert.deepEqual(parsePhoneCommand("abra meu menu de ferramentas"), { type: "menu-apps" });
    assert.deepEqual(parsePhoneCommand("toque em configurações"), { type: "tocar", target: "configuracoes" });
    assert.deepEqual(parsePhoneCommand("clique em enviar"), { type: "tocar", target: "enviar" });
    assert.deepEqual(parsePhoneCommand("role para baixo"), { type: "rolar-baixo" });
    assert.deepEqual(parsePhoneCommand("desça a tela"), { type: "rolar-baixo" });
    assert.deepEqual(parsePhoneCommand("volte"), { type: "voltar" });
    // Correção/confirmação
    assert.deepEqual(parseLaunchCorrection("corrija, era entrada"), { action: "flip", kind: "income" });
    assert.deepEqual(parseLaunchCorrection("desfaça esse lançamento"), { action: "undo" });
    assert.equal(launchDecision("confirme"), "confirm");
    assert.equal(launchDecision("cancele"), "cancel");
  });
  it("v23: ordem não entendida repete o ouvido, pergunta não é ordem", () => {
    assert.equal(looksLikeUnclearCommand("ative o negócio do despertador aí"), true);
    assert.equal(looksLikeUnclearCommand("configure o negócio da meta aí"), true);
    assert.equal(looksLikeUnclearCommand("como eu ligo o despertador?"), false);
    assert.equal(looksLikeUnclearCommand("quanto sobra esse mês?"), false);
    assert.match(unclearCommandReply("Ative o despertador", "senhor"), /não entendi a ordem/);
  });
  it("v23: todos os comandos que o Paulo já deu executam", () => {
    assert.deepEqual(parsePhoneCommand("abre o Google"), { type: "abrir-app", app: "google" });
    assert.deepEqual(parsePhoneCommand("abre o YouTube"), { type: "abrir-app", app: "youtube" });
    assert.deepEqual(parsePhoneCommand("Configurar despertador para as 06h da manhã"),
      { type: "alarme", hour: 6, minute: 0 });
    assert.deepEqual(parsePhoneCommand("Ative o despertador para as 07h"),
      { type: "alarme", hour: 7, minute: 0 });
    assert.equal(parseLaunchIntent("lança uma entrada de três mil reais")?.amountCents, 300_000);
    for (const phrase of [
      "lança uma entrada de 400",
      "lançar uma entrada de 400",
      "lance uma entrada de 400",
      "lanço uma entrada de 400",
      "lança uma entrada de quatrocentos",
      "lança 400 de entrada",
      "registra uma entrada de 400 reais",
      "anota uma entrada de 400",
    ]) {
      const launch = parseLaunchIntent(phrase);
      assert.equal(launch?.kind, "income", phrase);
      assert.equal(launch?.amountCents, 40_000, phrase);
      assert.equal(launch?.direct, true, phrase);
    }
    assert.match(launchRecordedReply(parseLaunchIntent("lança uma entrada de 400")!, "senhor", 460_000),
      /entrada de R\$\s400,00/);
    assert.deepEqual(parseGoalCommand("altera a meta para três mil"), { amountCents: 300_000 });
    assert.deepEqual(parseFiadoCommand("coloca na caderneta o Zé, trezentos reais, fiado"),
      { debtorName: "Zé", amountCents: 30_000, kind: "fiado" });
    assert.deepEqual(parsePanelCommand("abre o QR Code"), { type: "open-qr" });
    assert.deepEqual(parsePanelCommand("fecha o QR Code"), { type: "close-qr" });
    assert.deepEqual(parsePhoneCommand("abre meu menu de ferramentas"), { type: "menu-apps" });
  });
  it("v19: frase exata do print cria despertador (configurar 06h)", () => {
    assert.deepEqual(parsePhoneCommand("Configurar despertador para as 06h da manhã"),
      { type: "alarme", hour: 6, minute: 0 });
    assert.deepEqual(parsePhoneCommand("cria um alarme para as seis da manhã"),
      { type: "alarme", hour: 6, minute: 0 });
    assert.deepEqual(parsePhoneCommand("define o despertador para 6 horas"),
      { type: "alarme", hour: 6, minute: 0 });
    assert.deepEqual(parsePhoneCommand("programa o alarme para as 06:30"),
      { type: "alarme", hour: 6, minute: 30 });
    assert.deepEqual(parsePhoneCommand("configurar despertador"),
      { type: "alarme-sem-hora" });
  });
  it("v19: anti-delírio pega número inventado e ação fingida", () => {
    assert.equal(inventedMoneyCents("Você tem 9999 reais, senhor.", [700_000]), 999_900);
    assert.equal(inventedMoneyCents("Sobram R$ 7.000,00, senhor.", [700_000]), null);
    assert.equal(claimsPanelAction("Abri o Google, senhor."), true);
    assert.equal(claimsPanelAction("Despertador ligado para sete, senhor."), true);
    assert.equal(claimsPanelAction("Não abri nada ainda, senhor."), false);
    assert.match(unclearCommandReply("abre o negócio", "senhor"), /Ouvi "abre o negócio".*não executei nada/i);
  });
  it("v17: valor falado por extenso, nunca dígito a dígito", () => {
    assert.equal(moneyInWords(450_000), "quatro mil e quinhentos reais");
    assert.equal(moneyInWords(300_000), "três mil reais");
    assert.equal(moneyInWords(100), "um real");
    assert.equal(moneyInWords(50), "cinquenta centavos");
    assert.equal(moneyInWords(123_456), "mil, duzentos e trinta e quatro reais e cinquenta e seis centavos");
    assert.equal(moneyInWords(100_000_000), "um milhão de reais");
    assert.equal(spokenMoneyText("Sobram R$ 4.500,00, senhor."), "Sobram quatro mil e quinhentos reais, senhor.");
    assert.equal(spokenMoneyText("São 4.500 reais."), "São quatro mil e quinhentos reais.");
    assert.equal(cleanTtsText("Entraram R$ 3.000,00."), "Entraram três mil reais.");
  });
  it("v17: fala curta, no máximo 2 frases", () => {
    const long = "Primeira frase. Segunda frase. Terceira que não deve falar. Quarta também não.";
    assert.equal(shortenSpokenReply(long), "Primeira frase. Segunda frase.");
    assert.ok(cleanTtsText(long).length <= 300);
  });
  it("escuta duvidosa confirma antes de executar", () => {
    assert.equal(isLowConfidenceTranscription(-1.4, 0.1), true);
    assert.equal(isLowConfidenceTranscription(-0.2, 0.8), true);
    assert.equal(isLowConfidenceTranscription(-0.2, 0.1), false);
    assert.equal(isLowConfidenceTranscription(null, null), false);
    assert.match(lowConfidenceReply("lança entrada de trezentos", "senhor"), /É isso mesmo/);
  });
  it("v24: trava final segura delírio do cérebro", () => {
    // valor inventado por extenso cai
    assert.equal(guardBrainReply("Sobram quatro mil e quinhentos reais, senhor.", "e aí", [700_000]), null);
    // promessa de ação cai
    assert.equal(guardBrainReply("Vou abrir o Google agora, senhor.", "abre aí", []), null);
    assert.equal(guardBrainReply("Despertador programado para sete, senhor.", "despertador", []), null);
    // dinheiro não pedido é cortado, sobra só o pedido
    assert.equal(
      guardBrainReply("Estou ouvindo, senhor. A sobra é R$ 7.000,00 e a meta R$ 3.000,00.", "tá aí?", [700_000, 300_000]),
      "Estou ouvindo, senhor.",
    );
    // no máximo 2 frases
    assert.equal(guardBrainReply("Um. Dois. Três. Quatro.", "oi", []), "Um. Dois.");
    // número real quando ele perguntou passa
    assert.match(guardBrainReply("Sobram R$ 7.000,00, senhor.", "quanto sobra?", [700_000]) ?? "", /7\.000/);
    assert.equal(asksAboutMoney("quanto sobra?"), true);
    assert.equal(asksAboutMoney("tá aí?"), false);
    // ordem com verbo no início não vai ao cérebro
    assert.equal(looksLikeUnclearCommand("executa isso aí"), true);
    assert.equal(looksLikeUnclearCommand("despertador 7"), true);
  });
});
