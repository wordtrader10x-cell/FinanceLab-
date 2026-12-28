import { formatBRL, parseMoneyToCents, type Kind } from "@/lib/budget/model";

export type Treatment = "senhor" | "madame";

export type FinanceSummary = {
  month: string;
  incomeCents: number;
  expenseCents: number;
  balanceCents: number;
  goalCents: number;
  transactionCount: number;
};

export function greetingForHour(hour: number, treatment: Treatment): string {
  const part = hour >= 5 && hour < 12 ? "Bom dia" : hour >= 12 && hour < 18 ? "Boa tarde" : "Boa noite";
  return `${part}, ${treatment}.`;
}

/** Saudação de entrada cravada por Paulo (28/12/2026). */
export function greetingPhrase(hour: number, treatment: Treatment): string {
  return `${greetingForHour(hour, treatment)} Em que posso te ajudar?`;
}

export function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function treatmentRequest(text: string): Treatment | null {
  const t = normalize(text);
  if (/(me chama|pode me chamar|quero ser chamad[ao])[^.]*\bmadame\b/.test(t)) return "madame";
  if (/(me chama|pode me chamar|quero ser chamad[ao])[^.]*\bsenhor\b/.test(t)) return "senhor";
  return null;
}

export type LaunchProposal = {
  kind: Kind;
  amountCents: number;
  categoryId: string;
  note: string;
};

const EXPENSE_HINTS: Array<[RegExp, string]> = [
  [/mercado|supermercado|feira|comida|almoco|lanche|restaurante/, "alimentacao"],
  [/aluguel|condominio|moradia/, "moradia"],
  [/uber|onibus|transporte|gasolina|combustivel/, "transporte"],
  [/farmacia|remedio|plano de saude|medico/, "saude"],
  [/internet|luz|agua|conta|boleto|telefone/, "contas"],
  [/cinema|lazer|jogo|streaming/, "lazer"],
  [/curso|escola|livro|educacao/, "educacao"],
  [/compra|roupa|sapato/, "compras"],
];
const INCOME_HINTS: Array<[RegExp, string]> = [
  [/salario/, "salario"],
  [/freelance|projeto|servico|venda|cliente/, "freelance"],
  [/rendimento|juros|dividendo/, "rendimentos"],
];

/**
 * Entende "lança um gasto de 50 no mercado" / "recebi 200 de um cliente".
 * Só PROPÕE: quem grava é o FinanceLab, depois da confirmação do usuário.
 */
export function parseLaunchIntent(text: string): LaunchProposal | null {
  const t = normalize(text);
  const isExpense = /(lanca|registra|anota|gastei|paguei|comprei|gasto|saida|despesa)/.test(t);
  const isIncome = /(recebi|entrou|ganhei|entrada|recebimento)/.test(t);
  if (!isExpense && !isIncome) return null;

  const money = t.match(/(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/);
  if (!money) return null;
  // "1.200" é milhar, não decimal: tira os pontos de milhar antes de converter.
  const rawMoney = /^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(money[1]) ? money[1].replace(/\./g, "") : money[1];
  const amountCents = parseMoneyToCents(rawMoney);
  if (!amountCents) return null;

  const kind: Kind = isIncome && !isExpense ? "income" : "expense";
  const hints = kind === "income" ? INCOME_HINTS : EXPENSE_HINTS;
  const categoryId = hints.find(([re]) => re.test(t))?.[1] ?? (kind === "income" ? "outros-entrada" : "outros-saida");

  const noteMatch = text.match(/(?:no|na|em|de|do|da)\s+([a-záéíóúâêôãõç][a-záéíóúâêôãõç ]{1,40})$/i);
  const note = (noteMatch?.[1] ?? (kind === "income" ? "Entrada" : "Gasto")).trim().slice(0, 80);
  return { kind, amountCents, categoryId, note: note.charAt(0).toUpperCase() + note.slice(1) };
}

/** Resposta financeira determinística: número vem do FinanceLab, nunca inventado. */
export function financeAnswer(text: string, summary: FinanceSummary, treatment: Treatment): string | null {
  const t = normalize(text);
  const { incomeCents, expenseCents, balanceCents, goalCents, transactionCount } = summary;
  const zero = transactionCount === 0;

  if (/(quanto entrou|entradas|recebi quanto|quanto ganhei)/.test(t)) {
    return zero
      ? `Ainda não entrou nada neste mês, ${treatment}. Está tudo zerado até o senhor lançar a primeira entrada.`.replace("o senhor", treatment === "madame" ? "a senhora" : "o senhor")
      : `Entraram ${formatBRL(incomeCents)} neste mês, ${treatment}.`;
  }
  if (/(quanto saiu|saidas|gastei quanto|quanto gastei|despesas)/.test(t)) {
    return zero
      ? `Ainda não saiu nada neste mês, ${treatment}. Nenhum lançamento até agora.`
      : `Saíram ${formatBRL(expenseCents)} neste mês, ${treatment}.`;
  }
  if (/(quanto sobra|sobra|saldo|remanescente|como (esta|ta) (meu|o) dinheiro|resumo)/.test(t)) {
    if (zero) {
      return `Está tudo zerado, ${treatment}: entradas ${formatBRL(0)}, saídas ${formatBRL(0)}, saldo ${formatBRL(0)} e meta ${formatBRL(goalCents)}. O saldo aparece conforme ${treatment === "madame" ? "a senhora" : "o senhor"} lança.`;
    }
    const goalPart =
      goalCents > 0
        ? balanceCents >= goalCents
          ? ` A meta de ${formatBRL(goalCents)} já cabe no saldo.`
          : ` Para a meta de ${formatBRL(goalCents)} faltam ${formatBRL(goalCents - balanceCents)}.`
        : " Sem meta definida neste mês.";
    return `Neste mês, ${treatment}: entraram ${formatBRL(incomeCents)}, saíram ${formatBRL(expenseCents)} e sobram ${formatBRL(balanceCents)}.${goalPart}`;
  }
  if (/\bmeta\b/.test(t)) {
    return goalCents > 0
      ? `Sua meta deste mês é ${formatBRL(goalCents)}, ${treatment}. O saldo atual é ${formatBRL(balanceCents)}.`
      : `Ainda não há meta neste mês, ${treatment}. Ela começa zerada; defina a sua no painel da meta ou me diga o valor.`;
  }
  return null;
}

export function isGreeting(text: string): boolean {
  return /^(oi|ola|bom dia|boa tarde|boa noite|e ai|magnata)\b/.test(normalize(text).trim());
}

/**
 * Conversa local do MAGNATA quando não há cérebro externo ligado.
 * Natural e útil, sem mencionar chave/servidor/dono para o cliente
 * (reprovação de Paulo, 28/12/2026). Número só vem do FinanceLab.
 */
export function localButlerReply(
  text: string,
  summary: FinanceSummary,
  treatment: Treatment,
  hour: number,
): string {
  const t = normalize(text);
  const pronome = treatment === "madame" ? "a senhora" : "o senhor";
  if (/(quem e voce|seu nome|voce e o magnata)/.test(t)) {
    return `Sou o MAGNATA, ${treatment}, o mordomo do seu FinanceLab. Cuido das entradas, saídas, sobra e meta, e lanço o que ${pronome} mandar — sempre confirmando antes de gravar.`;
  }
  if (/(o que voce faz|como voce ajuda|ajuda|o que posso (pedir|falar))/.test(t)) {
    return `Posso dizer quanto entrou, saiu e sobra neste mês, como está a meta, e lançar entrada ou gasto por voz — por exemplo: "lança um gasto de 50 no mercado". Também guardo nossa conversa para ${pronome} não perder nada.`;
  }
  if (/(obrigad|valeu|muito bem|parabens)/.test(t)) {
    return `Às ordens, ${treatment}. Estou aqui para cuidar do seu dinheiro.`;
  }
  if (/(tchau|ate logo|ate mais|vou sair)/.test(t)) {
    return `Até logo, ${treatment}. Nossa conversa e seus lançamentos ficam guardados aqui.`;
  }
  if (/(que horas|hora certa|que dia|data de hoje)/.test(t)) {
    return `${greetingForHour(hour, treatment)} São ${hour} horas por aqui. Quer que eu diga como está o dinheiro do mês?`;
  }
  if (/(economizar|guardar dinheiro|poupar|dica)/.test(t)) {
    return summary.transactionCount === 0
      ? `Primeiro passo, ${treatment}: lançar o que entra e o que sai. Com tudo registrado, eu mostro a sobra de verdade e ${pronome} define uma meta que caiba na realidade.`
      : `Olhando seu mês, ${treatment}: entraram ${formatBRL(summary.incomeCents)}, saíram ${formatBRL(summary.expenseCents)} e sobram ${formatBRL(summary.balanceCents)}. Guardar um pedaço dessa sobra toda semana já vira reserva sem apertar.`;
  }
  if (/(conectar.*banco|open finance|meu banco)/.test(t)) {
    return `Logo abaixo de mim há o cartão "Conectar banco (Open Finance)", ${treatment}. A senha do banco nunca passa por aqui: a autorização é feita no banco, e ${pronome} pode revogar quando quiser.`;
  }
  if (/(foto|print|comprovante|boleto|imagem)/.test(t)) {
    return `Pode anexar a foto ou o print pelo clipe aqui embaixo, ${treatment}. Se eu não conseguir ler o valor, ${pronome} me diz o valor e a descrição que eu proponho o lançamento para confirmar.`;
  }
  if (/(fala comigo|conversa comigo|fale comigo|to aqui|estou aqui|ta ai|esta ai|me ouve|me escuta)/.test(t)) {
    return summary.transactionCount === 0
      ? `Estou aqui, ${treatment}, ouvindo ${pronome}. A conta ainda está zerada: quer lançar a primeira entrada ou saída, ou prefere que eu explique como funciona?`
      : `Estou aqui, ${treatment}, ouvindo ${pronome}. Neste mês entraram ${formatBRL(summary.incomeCents)}, saíram ${formatBRL(summary.expenseCents)} e sobram ${formatBRL(summary.balanceCents)}. O que ${pronome} quer fazer agora?`;
  }
  if (/(fala|fale|conta|conte).*(piada|algo|alguma coisa)/.test(t)) {
    return `Com prazer, ${treatment}: dinheiro sem controle é visita que chega sem avisar e fica para o jantar. Comigo por aqui, ele pelo menos avisa quanto sobra.`;
  }
  return `Entendi, ${treatment}. Me conte um pouco mais do que ${pronome} quer, que eu respondo na hora. Se for do dinheiro: quanto entrou, saiu e sobra eu já sei; lançamento eu proponho e ${pronome} confirma.`;
}

export type ButlerVoiceChoice = { name: string; lang: string; pitch: number; rate: number };

const FEMALE_VOICE =
  /female|femin|maria|francisca|luciana|fernanda|camila|vitoria|leticia|joana|ines|zira|samantha|karen|moira|fiona|serena|allison|ava|susan|catherine|hazel|libby|sonia|natasha|clara|alice|helena|beatriz/i;
const MALE_VOICE =
  /male|mascul|ryan|george|daniel|ricardo|felipe|antonio|joao|paulo|carlos|bruno|diego|thiago|rafael|david|james|brian|arthur|oliver|thomas|christopher|eric|guy|christophe/i;

/**
 * Voz do MAGNATA: masculina grave de mordomo, NUNCA feminina
 * (reprovação de Paulo, 28/12/2026 — saiu voz de mulher no A06).
 * Referência aprovada: en-GB-RyanNeural, tom grave e calmo.
 * Ordem: masculina pt > masculina en-GB (Ryan) > masculina en >
 * masculina qualquer > voz sem gênero no nome (tom bem grave).
 * Voz feminina identificada pelo nome é excluída sempre.
 */
export function pickButlerVoice(
  voices: Array<{ name: string; lang: string }>,
): ButlerVoiceChoice | null {
  const candidates = voices.filter((v) => !FEMALE_VOICE.test(v.name));
  if (candidates.length === 0) return null;
  const score = (v: { name: string; lang: string }) => {
    const lang = v.lang.toLowerCase();
    const male = MALE_VOICE.test(v.name);
    if (male && lang.startsWith("pt")) return 100;
    if (male && lang.startsWith("en-gb")) return 90;
    if (male && lang.startsWith("en")) return 80;
    if (male) return 70;
    if (lang.startsWith("pt")) return 40;
    if (lang.startsWith("en")) return 20;
    return 10;
  };
  const best = [...candidates].sort((a, b) => score(b) - score(a))[0];
  const namedMale = MALE_VOICE.test(best.name);
  return {
    name: best.name,
    lang: best.lang,
    // Sem gênero no nome (ex.: voz padrão do Android, que soa feminina):
    // tom bem mais grave para soar mordomo, nunca mulher.
    pitch: namedMale ? 0.72 : 0.5,
    rate: 0.94,
  };
}

export type ScreenContext = {
  screen: string;
  month: string;
  incomeCents: number;
  expenseCents: number;
  balanceCents: number;
  goalCents: number;
  transactionCount: number;
};

export type LojaContext = {
  productCount: number;
  lowStock: string[];
  stale: string[];
  openFiadoCents: number;
  overdueFiado: string[];
  soldTodayCents: number;
  profitTodayCents: number;
  salesToday: number;
};

/** MAGNATA enxergando a tela: responde sobre o que está visível, sem print. */
export function screenAnswer(
  text: string,
  screen: ScreenContext,
  treatment: Treatment,
): string | null {
  const t = normalize(text);
  if (
    !/(esta vendo|ta vendo|consegue ver|o que (tem|esta|ta) (na|nessa) tela|essa tela|minha tela|o que voce ve)/.test(t)
  )
    return null;
  const pronome = treatment === "madame" ? "a senhora" : "o senhor";
  if (screen.transactionCount === 0) {
    return `Estou vendo, ${treatment}: ${pronome} está na tela ${screen.screen} de ${screen.month}, tudo zerado por enquanto — entradas ${formatBRL(0)}, saídas ${formatBRL(0)} e saldo ${formatBRL(0)}. Abaixo de mim ficam a conexão do banco, a loja e a caderneta de fiado.`;
  }
  return `Estou vendo, ${treatment}: ${pronome} está na tela ${screen.screen} de ${screen.month}. Entradas ${formatBRL(screen.incomeCents)}, saídas ${formatBRL(screen.expenseCents)}, sobra ${formatBRL(screen.balanceCents)}${screen.goalCents > 0 ? ` e meta de ${formatBRL(screen.goalCents)}` : ", sem meta definida"}. São ${screen.transactionCount} lançamento(s) neste mês.`;
}

/** Respostas de loja/fiado com números reais do FinanceLab. */
export function lojaAnswer(
  text: string,
  loja: LojaContext,
  treatment: Treatment,
): string | null {
  const t = normalize(text);
  if (/(fiado|quem (me )?deve|a receber|caderneta|emprest)/.test(t)) {
    if (loja.openFiadoCents === 0)
      return `Ninguém está devendo, ${treatment}. A caderneta está limpa.`;
    const overdue = loja.overdueFiado.length
      ? ` Vencido: ${loja.overdueFiado.join("; ")}. Na caderneta abaixo há o botão de cobrar no WhatsApp, com educação.`
      : "";
    return `Tem ${formatBRL(loja.openFiadoCents)} a receber na caderneta, ${treatment}.${overdue}`;
  }
  if (/(estoque|produto.*(acabando|parado)|repor|reposicao)/.test(t)) {
    if (loja.productCount === 0)
      return `Ainda não há produto cadastrado, ${treatment}. Toque em "Ler QR / código de barras" na loja abaixo e aponte a câmera.`;
    const parts: string[] = [];
    if (loja.lowStock.length) parts.push(`acabando: ${loja.lowStock.join(", ")}`);
    if (loja.stale.length) parts.push(`parado: ${loja.stale.join(", ")}`);
    return parts.length
      ? `Olhando seu estoque, ${treatment}: ${parts.join("; ")}.`
      : `Estoque em ordem, ${treatment}: ${loja.productCount} produto(s), nada acabando nem parado.`;
  }
  if (/(relatorio|vendeu hoje|vendas de hoje|lucro de hoje|como foi (o dia|hoje))/.test(t)) {
    return loja.salesToday === 0
      ? `Nenhuma venda registrada hoje ainda, ${treatment}.`
      : `Hoje, ${treatment}: ${loja.salesToday} venda(s), ${formatBRL(loja.soldTodayCents)} vendido e ${formatBRL(loja.profitTodayCents)} de lucro.`;
  }
  if (/(cadastrar produto|ler (qr|codigo)|codigo de barras)/.test(t)) {
    return `Na loja logo abaixo, ${treatment}: toque em "Ler QR / código de barras", aponte para o produto e confirme nome, custo, preço e estoque. Eu calculo a margem e aviso se estiver no prejuízo.`;
  }
  return null;
}

/**
 * Aviso proativo ao abrir (modelando a interação que Paulo aprovou):
 * o MAGNATA avisa antes de perguntarem, só com dado real que ele tem.
 */
export function proactiveAlert(
  summary: FinanceSummary,
  loja: LojaContext,
  treatment: Treatment,
): string | null {
  if (loja.overdueFiado.length > 0)
    return `Um aviso, ${treatment}: ${loja.overdueFiado[0]}. Quer que eu mostre a caderneta para cobrar com educação?`;
  if (loja.lowStock.length > 0)
    return `Um aviso, ${treatment}: ${loja.lowStock[0]} está acabando no estoque.`;
  if (summary.incomeCents > 0 && summary.expenseCents > summary.incomeCents)
    return `Um aviso, ${treatment}: neste mês as saídas de ${formatBRL(summary.expenseCents)} passaram as entradas de ${formatBRL(summary.incomeCents)}. Vale olhar onde está vazando.`;
  if (summary.goalCents > 0 && summary.balanceCents >= summary.goalCents)
    return `Boa notícia, ${treatment}: a sobra de ${formatBRL(summary.balanceCents)} já cobre a meta de ${formatBRL(summary.goalCents)}.`;
  if (loja.stale.length > 0)
    return `Um aviso, ${treatment}: ${loja.stale[0]} está parado no estoque. Uma promoção pode girar esse dinheiro.`;
  return null;
}

export type MemoryMessage = { role: "user" | "assistant"; content: string };

const TECHNICAL_HISTORY =
  /(cérebro|chave|servidor|configura|não consegui carregar o histórico|ainda não foi ligado|falta o dono|api[_ ]?key)/i;

/** Mensagem técnica antiga nunca volta para a tela do cliente. */
export function sanitizeHistory<T extends MemoryMessage>(messages: T[]): T[] {
  return messages.filter(
    (m) => !(m.role === "assistant" && TECHNICAL_HISTORY.test(m.content)),
  );
}

/**
 * Memória persistente de verdade (Paulo, 28/12/2026): o MAGNATA entende
 * os últimos passos e retoma de onde parou com o cliente.
 */
export function memoryAnswer(
  text: string,
  history: MemoryMessage[],
  treatment: Treatment,
): string | null {
  const t = normalize(text);
  if (
    !/(onde (a gente )?parou|ultimos passos|o que (a gente|nos) (falou|conversou|fez)|lembra (do que|da nossa|de mim)|nossa conversa|retoma|continuar de onde)/.test(t)
  )
    return null;
  const clean = sanitizeHistory(history).filter((m) => m.content.trim().length > 0);
  const lastUser = [...clean].reverse().find((m) => m.role === "user");
  const lastAssistant = [...clean].reverse().find((m) => m.role === "assistant");
  if (!lastUser && !lastAssistant)
    return `Ainda não temos conversa guardada, ${treatment}. A partir de agora eu lembro de tudo o que a gente fizer aqui.`;
  const parts: string[] = [`Lembro sim, ${treatment}.`];
  if (lastUser) parts.push(`Por último, ${treatment === "madame" ? "a senhora" : "o senhor"} me disse: "${lastUser.content.slice(0, 140)}".`);
  if (lastAssistant) parts.push(`E eu respondi: "${lastAssistant.content.slice(0, 140)}".`);
  parts.push("Quer continuar daí?");
  return parts.join(" ");
}

/** Arquivo da saudação pré-gravada na voz grave aprovada (Ryan, -6Hz/-6%). */
export function greetingAudioPath(hour: number, treatment: Treatment): string {
  const part = hour >= 5 && hour < 12 ? "dia" : hour >= 12 && hour < 18 ? "tarde" : "noite";
  return `/voz/saudacao-${part}-${treatment}.mp3`;
}

/**
 * Voz de resposta gerada no servidor (nunca a robótica do navegador,
 * reprovação de Paulo 28/12/2026): TTS masculino grave via Groq, mesma
 * chave do cérebro. Saudação é a pré-gravada Ryan aprovada; resposta
 * dinâmica usa esta voz grave de mordomo. Sem chave, silêncio honesto
 * com texto na tela — nunca voz feminina nem robótica fingindo.
 */
export function ttsRequestBody(text: string, env: Record<string, string | undefined> = {}) {
  return {
    model: env.MAGNATA_TTS_MODEL?.trim() || "playai-tts",
    voice: env.MAGNATA_TTS_VOICE?.trim() || "Fritz-PlayAI",
    input: text.replace(/[📎*_#]/g, "").slice(0, 900),
    response_format: "mp3",
  };
}
