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

/**
 * Correção de transcrição (v15, Paulo 29/12/2026: "delirando, não
 * responde com precisão"). O Whisper erra justamente as palavras de
 * comando; aqui só entram trocas seguras, palavra inteira, que nunca
 * mudam o sentido de uma frase comum.
 */
export function correctTranscript(text: string): string {
  return text
    .replace(/\b(que\s*erre|q\s*r|quiu\s*ar|kyu\s*ar)\s*(code|cod|coode)?\b/gi, "QR Code")
    .replace(/\bqr\s*cod\b/gi, "QR Code")
    .replace(/\bcodigo de barra\b/gi, "código de barras")
    .replace(/\b(lansa|lansar|lanse|lancha|lanchar)\b/gi, (m) =>
      /r$|char$/i.test(m) ? "lançar" : "lança",
    )
    .replace(/\b(em\s*trada|intrada)\b/gi, "entrada")
    .replace(/\b(despertado|despertadorr)\b/gi, "despertador")
    .replace(/\b(uatizapi|uatizape|uatizap|whats\s*app|zap)\b/gi, "WhatsApp")
    // Nome de app como o Whisper ouve em pt-BR (v21, print do Paulo:
    // "abrir-app:yotube" -> "não achei o aplicativo yotube"). Grafia
    // errada de app conhecido nunca pode virar "não achei".
    .replace(/\b(yotube|iutube|iu\s*tube|you\s*tube|youtubi|iutubi)\b/gi, "YouTube")
    .replace(/\b(gugou|gugo|gugle|googlee)\b/gi, "Google")
    .replace(/\b(instagr[aã]n|instagran|insta)\b/gi, "Instagram")
    .replace(/\b(tique\s*toque|tic\s*toc|tictoc)\b/gi, "TikTok")
    .replace(/\b(crome|cromi|google\s*crome)\b/gi, "Chrome")
    .replace(/\b(feicebuque|facebuque|feisbuk)\b/gi, "Facebook")
    .replace(/\b(xopi|shopi|shope)\b/gi, "Shopee")
    .replace(/\b(mercado\s*livri|mercadolivre)\b/gi, "Mercado Livre")
    .replace(/\b(gimeio|gimeil|ge\s*mail)\b/gi, "Gmail")
    .replace(/\b(plei\s*istore|play\s*istore|pleistore)\b/gi, "Play Store")
    .replace(/\bmenu de ferramenta\b/gi, "menu de ferramentas")
    .replace(/\bmagnata\b/gi, "MAGNATA")
    .replace(/\s+/g, " ")
    .trim();
}

export type PanelCommand =
  | { type: "open-qr" }
  | { type: "close-qr" }
  | { type: "show-loja" }
  | { type: "show-fiado" }
  | { type: "new-launch" }
  | { type: "show-panel" };

/**
 * Comando de painel determinístico (v15: "mandei abrir o QR Code e
 * não abriu" — caía no cérebro, que só falava). Ordem de abrir/ler
 * QR ou código de barras abre a câmera de verdade; navegar para
 * loja/caderneta/painel e novo lançamento também executam na tela.
 * Pergunta sobre QR ("o que é QR Code?") NÃO abre nada.
 */
export function parsePanelCommand(text: string): PanelCommand | null {
  const t = normalize(correctTranscript(text));
  if (/^(o que|qual|como|por ?que|quando|onde)\b/.test(t.trim())) return null;
  const order =
    /\b(abre|abro|abrir|abra|le|leio|ler|leia|escaneia|escaneio|escanear|escaneie|liga|ligo|ligar|ligue|ativa|ativo|ativar|ative|mostra|mostro|mostrar|mostre|vai|vou|va|ir|volta|volto|voltar|volte|quero|manda|mando|mandar|mande|mexe|mexo|mexer|mexa|usa|uso|usar|use|executa|executo|executar|execute|faz|faco|fazer|faca|inicia|inicio|iniciar|inicie|coloca|coloco|colocar|coloque)\b/.test(t);
  // Fechar QR/câmera (Paulo: "manda fechar, ele não fecha"): antes de
  // abrir, para "fecha o QR Code" nunca virar abrir de novo.
  if (
    (/\b(fecha|fecho|fechar|feche|sai|saio|sair|saia|desliga|desligo|desligar|desligue|para|paro|parar|pare)\b/.test(t) &&
      /\b(qr code|qr|codigo de barras|camera|scanner|escaner)\b/.test(t)) ||
    /^(fecha|fecho|fechar|feche)( isso| ai)?$/.test(t.trim())
  )
    return { type: "close-qr" };
  if (/\b(qr code|qr|codigo de barras|camera|scanner|escaner)\b/.test(t) && order)
    return { type: "open-qr" };
  if (/\b(novo lancamento|lancar (um|uma)? ?(gasto|entrada|saida)? ?(novo|manual)|formulario)\b/.test(t) && order)
    return { type: "new-launch" };
  if (/\b(caderneta|fiado)\b/.test(t) && order) return { type: "show-fiado" };
  if (/\b(loja|estoque|produtos?)\b/.test(t) && order) return { type: "show-loja" };
  if (/\b(painel|orcamento|inicio|comeco|topo)\b/.test(t) && order)
    return { type: "show-panel" };
  return null;
}

export function panelCommandReply(command: PanelCommand, treatment: Treatment): string {
  switch (command.type) {
    case "open-qr":
      return `Abrindo a câmera do QR Code, ${treatment}. Aponte para o código do produto.`;
    case "close-qr":
      return `Fechei a câmera, ${treatment}.`;
    case "show-loja":
      return `Mostrando a loja, ${treatment}.`;
    case "show-fiado":
      return `Mostrando a caderneta de fiado, ${treatment}.`;
    case "new-launch":
      return `Abrindo o novo lançamento, ${treatment}.`;
    case "show-panel":
      return `Voltando ao painel, ${treatment}.`;
  }
}

/**
 * Comando do CELULAR determinístico (v16, Paulo 29/12/2026: "mesmo
 * eu permitindo, não tá controlando o celular"). Antes esse comando
 * só existia no rosto flutuante (Java); dentro do app a ordem caía
 * no cérebro, que só falava e não executava nada. Agora painel e
 * voando usam a mesma leitura: ordem reconhecida executa no
 * aparelho (plugin nativo) e só confirma depois; falha volta com o
 * motivo exato. Cérebro não executa ação nenhuma.
 */
export type PhoneCommand =
  | { type: "alarme"; hour: number; minute: number }
  | { type: "alarme-sem-hora" }
  | { type: "abrir-app"; app: string }
  | { type: "menu-apps" }
  | { type: "voltar" }
  | { type: "inicio" }
  | { type: "recentes" }
  | { type: "notificacoes" }
  | { type: "rolar-baixo" }
  | { type: "rolar-cima" }
  | { type: "tocar"; target: string };

const HOUR_WORDS: Record<string, number> = {
  zero: 0, uma: 1, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6,
  sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12,
};

/** Hora falada do despertador: "sete", "7h30", "sete e meia", "19:45". */
export function parseAlarmTime(text: string): { hour: number; minute: number } | null {
  const t = normalize(text);
  let hour = -1;
  let minute = 0;
  const digits = t.match(/\b(\d{1,2})(?:\s*(?:h|:|horas?)\s*(\d{1,2})?)?\b/);
  if (digits && Number(digits[1]) <= 23) {
    hour = Number(digits[1]);
    if (digits[2]) minute = Number(digits[2]);
  } else {
    for (const [word, value] of Object.entries(HOUR_WORDS)) {
      if (new RegExp(`\\b${word}\\b`).test(t)) {
        hour = value;
        break;
      }
    }
    const minuteWords = t.match(/\be\s+(quinze|trinta|quarenta e cinco)\b/);
    if (minuteWords) minute = minuteWords[1] === "quinze" ? 15 : minuteWords[1] === "trinta" ? 30 : 45;
  }
  if (/\be meia\b/.test(t)) minute = 30;
  if (hour < 0 || minute > 59) return null;
  if (hour < 12 && /\b(tarde|noite)\b/.test(t)) hour += 12;
  return { hour, minute };
}

/**
 * Resposta à pergunta "Para que horas eu ligo o despertador?"
 * (v19: a pergunta existia mas a resposta "sete" caía no cérebro e
 * nada era criado). Só vale como resposta curta de hora.
 */
export function parseAlarmAnswer(text: string): { hour: number; minute: number } | null {
  const t = normalize(correctTranscript(text)).replace(/[.!?]+$/g, "").trim();
  if (!t || t.split(/\s+/).length > 8) return null;
  if (/\b(cancela|cancelar|nao|desiste|esquece)\b/.test(t)) return null;
  return parseAlarmTime(t);
}

/**
 * Nome canônico do app pedido (v21): a transcrição chega com grafia
 * errada ("yotube") e o nativo procura pelo nome; aqui vira o nome
 * certo antes de virar comando. App desconhecido passa como veio
 * (o nativo procura pelo nome visível, tolerante).
 */
const APP_ALIASES: Record<string, string> = {
  yotube: "youtube", iutube: "youtube", "iu tube": "youtube",
  "you tube": "youtube", youtubi: "youtube", iutubi: "youtube",
  uatizapi: "whatsapp", uatizape: "whatsapp", uatizap: "whatsapp",
  zap: "whatsapp", whats: "whatsapp",
  gugou: "google", gugo: "google", gugle: "google",
  instagran: "instagram", insta: "instagram",
  "tique toque": "tiktok", "tic toc": "tiktok", tictoc: "tiktok",
  crome: "chrome", cromi: "chrome",
  feicebuque: "facebook", facebuque: "facebook", feisbuk: "facebook",
  xopi: "shopee", shopi: "shopee",
  mercadolivre: "mercado livre", "mercado livri": "mercado livre",
  gimeio: "gmail", gimeil: "gmail",
  "plei istore": "play store", pleistore: "play store",
  "loja de aplicativos": "play store",
};

export function canonicalAppName(app: string): string {
  const t = normalize(app).replace(/\s+/g, " ").trim();
  return APP_ALIASES[t] ?? t;
}

export function parsePhoneCommand(text: string): PhoneCommand | null {
  const t = normalize(correctTranscript(text)).replace(/[.!?]+$/g, "").trim();
  if (/^(o que|qual|como|por ?que|quando|onde|quem)\b/.test(t)) return null;
  // v23 (print 06:04): "Ative o despertador para as 07h" caiu em
  // "sem comando" porque só ativa/ativar existiam, não o imperativo
  // formal ative. TODAS as conjugações de ordem entram aqui:
  // imperativo (tu e formal), infinitivo e primeira pessoa.
  const order =
    /\b(abre|abro|abrir|abra|fecha|fecho|fechar|feche|liga|ligo|ligar|ligue|desliga|desligo|desligar|desligue|inicia|inicio|iniciar|inicie|coloca|coloco|colocar|coloque|poe|ponho|ponha|por|manda|mando|mandar|mande|vai|vou|va|ir|volta|volto|voltar|volte|toca|toco|tocar|toque|clica|clico|clicar|clique|aperta|aperto|apertar|aperte|rola|rolo|rolar|role|desce|desco|descer|desca|sobe|subo|subir|suba|mostra|mostro|mostrar|mostre|executa|executo|executar|execute|faz|faco|fazer|faca|configura|configuro|configurar|configure|cria|crio|criar|crie|define|defino|definir|defina|programa|programo|programar|programe|agenda|agendo|agendar|agende|ativa|ativo|ativar|ative|acorda|acordo|acordar|acorde|lanca|lanco|lancar|lance|registra|registro|registrar|registre|anota|anoto|anotar|anote|grava|gravo|gravar|grave|altera|altero|alterar|altere|muda|mudo|mudar|mude|ajusta|ajusto|ajustar|ajuste|usa|uso|usar|use|quero|preciso)\b/.test(t);
  if (/\b(despertador|alarme)\b/.test(t) && order) {
    const time = parseAlarmTime(t);
    return time ? { type: "alarme", ...time } : { type: "alarme-sem-hora" };
  }
  if (/\b(acorda|acordar|acorde)\b/.test(t)) {
    const time = parseAlarmTime(t);
    if (time) return { type: "alarme", ...time };
  }
  if (!order) {
    // Ordens curtas sem verbo de abrir: "volta", "tela inicial".
    if (/^(volta|volto|voltar|volte)$/.test(t)) return { type: "voltar" };
    if (/^(tela inicial|inicio|home)$/.test(t)) return { type: "inicio" };
    return null;
  }
  if (/\b(menu de ferramentas|gaveta( de apps| de aplicativos)?|todos os apps|menu de aplicativos|lista de aplicativos|menu do celular|meu menu)\b/.test(t))
    return { type: "menu-apps" };
  if (/\b(rola|rolo|rolar|role|desce|desco|descer|desca)\b/.test(t) && !/\bcima\b/.test(t)) return { type: "rolar-baixo" };
  if (/\b(rola|rolo|rolar|role|sobe|subo|subir|suba)\b/.test(t) && /\b(cima|sobe|subo|subir|suba)\b/.test(t)) return { type: "rolar-cima" };
  if (/\b(tela inicial|inicio|home)\b/.test(t)) return { type: "inicio" };
  if (/\brecentes?\b/.test(t)) return { type: "recentes" };
  if (/\bnotifica(coes|cao)\b/.test(t)) return { type: "notificacoes" };
  const touch = t.match(/\b(?:toca|toco|tocar|toque|clica|clico|clicar|clique|aperta|aperto|apertar|aperte)(?:\s+em|\s+no|\s+na|\s+n[oa]s?)?\s+(.+)$/);
  if (touch && !/\b(qr|camera|scanner)\b/.test(touch[1]))
    return { type: "tocar", target: touch[1].trim() };
  if (/\b(volta|volto|voltar|volte)\b/.test(t) && !/\b(painel|orcamento|inicio|loja|caderneta)\b/.test(t))
    return { type: "voltar" };
  const open = t.match(/\b(?:abre|abro|abrir|abra|inicia|inicio|iniciar|inicie|liga|ligo|ligar|ligue|ativa|ativo|ativar|ative|executa|executo|executar|execute|mostra|mostro|mostrar|mostre)(?:\s+o|\s+a|\s+os|\s+as|\s+meu|\s+minha|\s+meus|\s+minhas)?\s+(.+)$/);
  if (open) {
    const app = canonicalAppName(
      open[1].replace(/\s+(por favor|pra mim|para mim|ai)$/g, "").trim(),
    );
    // Coisa do painel (QR, loja, caderneta) é comando de painel, não do celular.
    if (app && !/\b(qr|codigo de barras|camera|scanner|loja|estoque|caderneta|fiado|painel|orcamento|novo lancamento|formulario)\b/.test(app))
      return { type: "abrir-app", app };
  }
  return null;
}

/** Código curto que o nativo executa (mesmo formato do voando). */
export function phoneCommandCode(command: PhoneCommand): string {
  switch (command.type) {
    case "alarme":
      return `alarme:${command.hour}:${String(command.minute).padStart(2, "0")}`;
    case "abrir-app":
      return `abrir-app:${command.app}`;
    case "tocar":
      return `tocar:${command.target}`;
    default:
      return command.type;
  }
}

export function phoneCommandLabel(command: PhoneCommand): string {
  switch (command.type) {
    case "alarme":
      return `ligar o despertador para ${command.hour}:${String(command.minute).padStart(2, "0")}`;
    case "alarme-sem-hora":
      return "ligar o despertador";
    case "abrir-app":
      return `abrir ${command.app}`;
    case "menu-apps":
      return "abrir o menu de ferramentas";
    case "voltar":
      return "voltar";
    case "inicio":
      return "ir para a tela inicial";
    case "recentes":
      return "mostrar os recentes";
    case "notificacoes":
      return "abrir as notificações";
    case "rolar-baixo":
      return "rolar para baixo";
    case "rolar-cima":
      return "rolar para cima";
    case "tocar":
      return `tocar em ${command.target}`;
  }
}

/**
 * Parece ordem, mas nenhum comando determinístico entendeu (v16:
 * escuta errada não pode virar ação errada nem delírio do cérebro).
 * Quem chama repete o que ouviu e pede a ordem curta de novo.
 */
export function looksLikeUnclearCommand(text: string): boolean {
  const t = normalize(correctTranscript(text)).trim();
  // Pergunta não é ordem ("como eu ligo o despertador?").
  if (/^(o que|qual|quais|como|por ?que|quando|onde|quem|quanto|quantos|quantas)\b/.test(t)) return false;
  // v23: mesma varredura de conjugações dos parsers — frase com cara
  // de ordem nunca cai na resposta genérica nem no cérebro.
  const orderVerbRe =
    /\b(lanca|lanco|lancar|lance|registra|registro|registrar|registre|anota|anoto|anotar|anote|grava|gravo|gravar|grave|coloca|coloco|colocar|coloque|adiciona|adiciono|adicionar|adicione|abre|abro|abrir|abra|fecha|fecho|fechar|feche|liga|ligo|ligar|ligue|desliga|desligo|desligar|desligue|altera|altero|alterar|altere|muda|mudo|mudar|mude|troca|troco|trocar|troque|ajusta|ajusto|ajustar|ajuste|executa|executo|executar|execute|manda|mando|mandar|mande|faz|faco|fazer|faca|toca|toco|tocar|toque|clica|clico|clicar|clique|aperta|aperto|apertar|aperte|rola|rolo|rolar|role|desce|desco|descer|desca|sobe|subo|subir|suba|volta|volto|voltar|volte|mostra|mostro|mostrar|mostre|inicia|inicio|iniciar|inicie|configura|configuro|configurar|configure|cria|crio|criar|crie|define|defino|definir|defina|programa|programo|programar|programe|agenda|agendo|agendar|agende|ativa|ativo|ativar|ative|acorda|acordar|acorde|empresta|empresto|emprestar|empreste|zera|zero|zerar|zere|apaga|apago|apagar|apague|remove|removo|remover|remova|exclui|excluo|excluir|exclua|cancela|cancelo|cancelar|cancele|corrige|corrijo|corrigir|corrija|desfaz|desfaco|desfazer|desfaca|poe|ponho|ponha|usa|uso|usar|use|vai|vou|va)\b/;
  const orderVerb = orderVerbRe.test(t);
  const commandThing =
    /\b(entrada|saida|lancamento|meta|qr|camera|scanner|fiado|caderneta|despertador|alarme|menu|ferramentas|whatsapp|instagram|youtube|yotube|iutube|chrome|google|gugou|configuracoes|loja|estoque|painel|reais|centavos|aplicativo|app|tela|notificacoes|recentes|produto|produtos|orcamento|gmail|facebook|tiktok|shopee)\b/.test(t);
  // v24 (Paulo, manhã 29/12: "viajando na maionese"): ordem com verbo
  // no início ou coisa de comando + número também NÃO vai ao cérebro,
  // mesmo se a transcrição comer a outra metade da frase.
  const startsWithOrder = new RegExp(`^${orderVerbRe.source.slice(2, -2)}\\b`).test(t);
  const thingWithNumber = commandThing && /\d/.test(t);
  return (orderVerb && commandThing) || startsWithOrder || thingWithNumber;
}

export function unclearCommandReply(heard: string, treatment: Treatment): string {
  return `Ouvi "${heard}", ${treatment}, e não entendi a ordem. Não executei nada; repete curto, por favor.`;
}

export function lowConfidenceReply(heard: string, treatment: Treatment): string {
  return `Ouvi assim, ${treatment}: "${heard}". Não tenho certeza se ouvi certo. É isso mesmo? Responde sim que eu executo, ou repete a ordem.`;
}

/**
 * Confiança da transcrição (Whisper verbose_json): logprob médio
 * muito baixo ou probabilidade de silêncio alta = escuta duvidosa.
 * Ordem duvidosa confirma antes de executar (v16).
 */
export function isLowConfidenceTranscription(
  avgLogprob: number | null | undefined,
  noSpeechProb: number | null | undefined,
): boolean {
  if (typeof noSpeechProb === "number" && noSpeechProb > 0.6) return true;
  if (typeof avgLogprob === "number" && avgLogprob < -0.9) return true;
  return false;
}

/**
 * Trava anti-delírio de número (v15): resposta do cérebro citando
 * valor em R$ que não está nos dados reais nem no que o usuário
 * disse é invenção — cai fora. Quem fala número é o FinanceLab.
 */
export function inventedMoneyCents(reply: string, allowedCents: number[]): number | null {
  const allowed = new Set(allowedCents.map((c) => Math.abs(Math.round(c))));
  // "R$ 4.500,00" e também "4500 reais" / "4.500 reais" sem o R$
  // (v19: delírio continuava; número inventado de qualquer formato
  // que não esteja nos dados reais cai fora).
  const patterns = [
    /r\$\s*([\d.]+(?:,\d{1,2})?)/gi,
    /\b([\d.]+(?:,\d{1,2})?)\s*(?:reais|real)\b/gi,
  ];
  for (const pattern of patterns) {
    for (const match of reply.matchAll(pattern)) {
      const cents = parseMoneyToCents(
        /^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(match[1])
          ? match[1].replace(/\./g, "")
          : match[1],
      );
      if (cents !== null && cents !== 0 && !allowed.has(Math.abs(cents))) return cents;
    }
  }
  // v24: valor por extenso ("quatro mil e quinhentos reais") também
  // é número — sem isto o cérebro inventava falando por extenso e a
  // trava, que só via dígito, deixava passar.
  const spelled = normalize(reply).matchAll(
    /\b((?:[a-z]+\s+){0,7}?(?:mil|milhao|milhoes|reais|real))\b/g,
  );
  for (const match of spelled) {
    if (!/\b(reais|real)\b/.test(match[1])) continue;
    const cents = parseSpokenAmountCents(match[1]);
    if (cents !== null && cents !== 0 && !allowed.has(Math.abs(cents))) return cents;
  }
  return null;
}

/** O usuário perguntou de dinheiro/tela? Só então número entra. */
export function asksAboutMoney(text: string): boolean {
  const t = normalize(text);
  return /(dinheiro|saldo|sobra|meta|entrada|saida|lancamento|reais|quanto|conta|orcamento|fiado|caderneta|loja|estoque|venda|lucro|tela|painel)/.test(t);
}

/**
 * Trava final da resposta do cérebro (v24): no máximo 2 frases,
 * sem despejar dinheiro que ele não pediu, sem ação afirmada sem
 * executar e sem número inventado. Devolve null quando a resposta
 * não presta — quem chama repete o que ouviu, curto.
 */
export function guardBrainReply(
  reply: string,
  userMessage: string,
  allowedCents: number[],
): string | null {
  if (inventedMoneyCents(reply, allowedCents) !== null) return null;
  if (claimsPanelAction(reply) || claimsLaunchRecorded(reply) || claimsGoalChanged(reply)) return null;
  let sentences = reply
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?])\s+/)
    .filter((s) => s.trim().length > 0);
  if (!asksAboutMoney(userMessage)) {
    sentences = sentences.filter(
      (s) => !/(r\$|\breais\b|\bsobra\b|\bmeta\b|\bentradas?\b|\bsaidas?\b|\bsaldo\b)/i.test(normalize(s)),
    );
  }
  const short = sentences.slice(0, 2).join(" ").trim();
  return short.length >= 3 ? short : null;
}

/** Cérebro afirmando ação de tela que não executou ("abri a câmera"). */
export function claimsPanelAction(text: string): boolean {
  const t = normalize(text).replace(
    /\bnao (abri|mostrei|liguei|executei|toquei|controlei|fechei|criei|voltei|rolei)\b[^.!?]*/g,
    "",
  );
  return /\b(abri|abrindo|vou abrir|mostrei|mostrando|liguei|ligando|vou ligar|executei|executando|toquei em|controlei|controlando|fechei|fechando|criei o alarme|despertador (ligado|programado|ativado|configurado|criado)|alarme (criado|programado|ativado|ligado)|ja abriu|esta aberto|voltei para|rolei|programado para|agendado para)\b/.test(t);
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
  /**
   * Ordem explícita do usuário ("lança uma entrada de trezentos",
   * "recebi trezentos"): o painel grava direto e anuncia a sobra,
   * sem pedir confirmação (Paulo, 28/12/2026: "agir sozinho").
   * Só proposta vinda de imagem/comprovante espera confirmação.
   */
  direct: boolean;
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

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5,
  seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, treze: 13,
  quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17,
  dezoito: 18, dezenove: 19, vinte: 20, trinta: 30, quarenta: 40,
  cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90,
  cem: 100, cento: 100, duzentos: 200, duzentas: 200, trezentos: 300,
  trezentas: 300, quatrocentos: 400, quatrocentas: 400, quinhentos: 500,
  quinhentas: 500, seiscentos: 600, seiscentas: 600, setecentos: 700,
  setecentas: 700, oitocentos: 800, oitocentas: 800, novecentos: 900,
  novecentas: 900,
};

/** Avalia uma sequência falada: "mil e duzentos", "cento e vinte e cinco". */
function spokenNumberValue(words: string[]): number | null {
  let total = 0;
  let current = 0;
  let seen = false;
  for (const word of words) {
    if (word === "e") continue;
    if (word === "mil") {
      total += (current || 1) * 1_000;
      current = 0;
      seen = true;
    } else if (word === "milhao" || word === "milhoes") {
      total += (current || 1) * 1_000_000;
      current = 0;
      seen = true;
    } else if (word in NUMBER_WORDS) {
      current += NUMBER_WORDS[word];
      seen = true;
    } else {
      return null;
    }
  }
  return seen ? total + current : null;
}

/**
 * Valor falado por extenso, como sai da transcrição de voz:
 * "cinquenta reais", "mil e duzentos", "cinquenta reais e cinquenta
 * centavos". "Um gasto"/"um cliente" NÃO viram R$ 1,00: "um/uma"
 * sozinho só conta colado em reais/centavos/mil.
 */
export function parseSpokenAmountCents(text: string): number | null {
  const t = normalize(text);
  const tokens = t.split(/[^a-z0-9]+/).filter(Boolean);
  type Candidate = { cents: number; score: number };
  const candidates: Candidate[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const first = tokens[i];
    const isNumber = first in NUMBER_WORDS || first === "mil" || first === "milhao" || first === "milhoes";
    if (!isNumber) continue;
    const words: string[] = [];
    let j = i;
    while (j < tokens.length) {
      const token = tokens[j];
      if (token in NUMBER_WORDS || token === "mil" || token === "milhao" || token === "milhoes") {
        words.push(token);
        j++;
      } else if (
        token === "e" &&
        words.length > 0 &&
        j + 1 < tokens.length &&
        (tokens[j + 1] in NUMBER_WORDS || tokens[j + 1] === "mil")
      ) {
        words.push(token);
        j++;
      } else break;
    }
    const value = spokenNumberValue(words);
    if (value === null || value <= 0) continue;
    const after = tokens[j];
    const loneUm = words.length === 1 && (first === "um" || first === "uma");
    if (loneUm && after !== "real" && after !== "reais" && after !== "centavo" && after !== "centavos") continue;
    let cents = value * 100;
    let score = words.length;
    if (after === "real" || after === "reais") {
      score += 10;
      // "cinquenta reais e cinquenta centavos"
      if (tokens[j + 1] === "e") {
        const centWords: string[] = [];
        let k = j + 2;
        while (k < tokens.length && (tokens[k] in NUMBER_WORDS || tokens[k] === "e")) {
          centWords.push(tokens[k]);
          k++;
        }
        const centValue = spokenNumberValue(centWords);
        if (centValue !== null && (tokens[k] === "centavo" || tokens[k] === "centavos") && centValue < 100)
          cents += centValue;
      }
    } else if (after === "centavo" || after === "centavos") {
      if (value >= 100) continue;
      cents = value;
      score += 10;
    }
    if (tokens[i - 1] === "de") score += 2;
    candidates.push({ cents, score });
    i = j - 1;
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].cents;
}

/** Valor em algarismos, ignorando dia do mês ("dia 5 paguei 50"). */
function parseNumericAmountCents(t: string): number | null {
  const matches = [...t.matchAll(/(r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)(\s*(reais|real|centavos?))?/g)];
  type Candidate = { cents: number; score: number };
  const candidates: Candidate[] = [];
  for (const money of matches) {
    const before = t.slice(Math.max(0, (money.index ?? 0) - 12), money.index ?? 0);
    if (/\bdia\s*$/.test(before)) continue;
    // "1.200" é milhar, não decimal: tira os pontos de milhar antes de converter.
    const rawMoney = /^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(money[2]) ? money[2].replace(/\./g, "") : money[2];
    let cents = parseMoneyToCents(rawMoney);
    if (!cents) continue;
    let score = 0;
    if (money[1]) score += 10;
    // "3 mil" / "2 milhões" (v15: virava R$ 3,00 e o MAGNATA
    // perguntava "três reais?"): multiplicador falado depois do número.
    const afterNumber = t.slice((money.index ?? 0) + money[0].length);
    const multiplier = afterNumber.match(/^\s*(mil|milhao|milhoes)\b/);
    if (multiplier && !money[4]) {
      cents *= multiplier[1] === "mil" ? 1_000 : 1_000_000;
      score += 10;
    }
    if (money[4]?.startsWith("centavo")) {
      if (cents >= 10_000) continue;
      cents = Math.round(cents / 100);
      score += 10;
    } else if (money[4]) {
      score += 10;
      const rest = t.slice((money.index ?? 0) + money[0].length);
      const centMatch = rest.match(/^\s+e\s+(\d{1,2})\s+centavos?\b/);
      if (centMatch) cents += Number(centMatch[1]);
    }
    if (/\bde\s*$/.test(before)) score += 2;
    candidates.push({ cents, score });
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].cents;
}

// Verbo genérico NÃO decide o tipo: quem decide é a palavra explícita
// "entrada"/"saída" (defeito 28/12/2026: "lança uma entrada de
// trezentos" virou saída porque "lança" estava na lista de saída).
const GENERIC_LAUNCH =
  /\b(lanca|lanco|lance|lancar|lancamento|registra|registro|registre|registrar|anota|anoto|anote|anotar|grava|gravo|grave|gravar|coloca|coloco|coloque|colocar|adiciona|adiciono|adicione|adicionar|executa|executo|executar|execute)\b|\b(faz|faco|fazer|faca|manda|mando|mandar|mande|quero|preciso)\b[^.!?]*\blancamento\b/;
const EXPLICIT_INCOME = /\b(entrada|recebimento)\b/;
const EXPLICIT_EXPENSE = /\b(saida|despesa|gasto)\b/;
const INCOME_VERB = /\b(recebi|recebo|entrou|ganhei|ganho|receber|recebendo)\b/;
const EXPENSE_VERB = /\b(gastei|gasto|paguei|pago|comprei|compro|gastar|pagar|comprar)\b/;

/** Tipo dito com todas as letras; negação ("não é saída, é entrada") não conta. */
export function explicitLaunchKind(text: string): Kind | null {
  const t = normalize(text)
    .replace(/\bnao (e|era|foi) (uma )?(entrada|recebimento)\b/g, "")
    .replace(/\bnao (e|era|foi) (uma )?(saida|despesa|gasto)\b/g, "");
  const income = EXPLICIT_INCOME.test(t);
  const expense = EXPLICIT_EXPENSE.test(t);
  if (income === expense) return null;
  return income ? "income" : "expense";
}

export function parseLaunchAmountCents(text: string): number | null {
  const t = normalize(text);
  return parseNumericAmountCents(t) ?? parseSpokenAmountCents(t);
}

function launchKindFromText(t: string): Kind | null {
  const explicit = explicitLaunchKind(t);
  if (explicit) return explicit;
  const incomeVerb = INCOME_VERB.test(t);
  const expenseVerb = EXPENSE_VERB.test(t);
  if (incomeVerb !== expenseVerb) return incomeVerb ? "income" : "expense";
  if (incomeVerb && expenseVerb) return null;
  const incomeHint = INCOME_HINTS.some(([re]) => re.test(t));
  const expenseHint = EXPENSE_HINTS.some(([re]) => re.test(t));
  if (incomeHint !== expenseHint) return incomeHint ? "income" : "expense";
  return null;
}

function isLaunchQuestion(t: string): boolean {
  return (
    /^(quanto|qual|quais|quando|onde|como|por ?que|quem)\b/.test(t.trim()) ||
    /\b(se eu|caso eu|queria saber|me diz se|sera que)\b/.test(t)
  );
}

function launchNote(text: string, kind: Kind): string {
  const noteMatch = text.match(/(?:no|na|em|de|do|da)\s+([a-záéíóúâêôãõç][a-záéíóúâêôãõç ]{1,40})$/i);
  let note = (noteMatch?.[1] ?? "").trim();
  // "mercado e vinte na farmácia": a nota é só o primeiro lugar.
  note = note.split(/\s+e\s+(?=\d|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|dez|onze|doze|treze|quatorze|quinze|cem|cento|mil\b)/i)[0].trim();
  note = note
    .replace(/\s+(por favor|por gentileza|a[ií]|pra mim|para mim)$/i, "")
    .replace(/\s+(reais|real|centavos?)$/i, "")
    .trim()
    .slice(0, 80);
  // "entrada de trezentos": o valor por extenso não é descrição.
  const normalizedNote = normalize(note);
  const noteWords = normalizedNote.split(/[^a-z]+/).filter(Boolean);
  const onlyAmountOrKind =
    noteWords.length > 0 &&
    noteWords.every(
      (word) =>
        word in NUMBER_WORDS ||
        ["e", "mil", "milhao", "milhoes", "reais", "real", "centavos", "centavo", "entrada", "saida", "gasto", "despesa", "recebimento", "uma", "um", "de", "do", "da", "no", "na", "em", "por", "favor", "ai"].includes(word),
    );
  if (!note || onlyAmountOrKind) note = kind === "income" ? "Entrada" : "Gasto";
  return note.charAt(0).toUpperCase() + note.slice(1);
}

function buildLaunchProposal(text: string, kind: Kind, amountCents: number): LaunchProposal {
  const t = normalize(text);
  const hints = kind === "income" ? INCOME_HINTS : EXPENSE_HINTS;
  const categoryId =
    hints.find(([re]) => re.test(t))?.[1] ??
    (kind === "income" ? "outros-entrada" : "outros-saida");
  return { kind, amountCents, categoryId, note: launchNote(text, kind), direct: true };
}

/**
 * Entende a ordem e já devolve pronta para GRAVAR DIRETO:
 * "lança uma entrada de trezentos" (entrada, nunca saída),
 * "registra uma saída de cinquenta", "anota um gasto de 50 no
 * mercado", "recebi trezentos", "entrou 300", "50 no mercado".
 * Tipo explícito vence o verbo genérico nos dois sentidos.
 * Sem valor ou sem tipo entendível devolve null — aí pergunta uma
 * vez (parseLaunchClarification), nunca inventa nem questiona à toa.
 */
export function parseLaunchIntent(text: string): LaunchProposal | null {
  const t = normalize(text);
  if (isLaunchQuestion(t)) return null;
  // Sem verbo, só lança no formato falado "50 no mercado" /
  // "cinquenta reais na farmácia" — menção solta a "conta" não lança.
  const hasExpenseHint =
    EXPENSE_HINTS.some(([re]) => re.test(t)) &&
    /(\d|reais?|centavos?)\s+(no|na|em|de|do|da|pro|pra|para)\s+/.test(t);
  const hasIntent =
    GENERIC_LAUNCH.test(t) ||
    EXPLICIT_INCOME.test(t) ||
    EXPLICIT_EXPENSE.test(t) ||
    INCOME_VERB.test(t) ||
    EXPENSE_VERB.test(t) ||
    hasExpenseHint;
  if (!hasIntent) return null;

  const kind = launchKindFromText(t);
  if (!kind) return null;
  const amountCents = parseLaunchAmountCents(text);
  if (!amountCents) return null;
  return buildLaunchProposal(text, kind, amountCents);
}

export type LaunchClarification = {
  kind: Kind | null;
  amountCents: number | null;
  categoryId: string | null;
  note: string | null;
};

/**
 * Ordem de lançar com informação faltando de verdade: sem valor
 * ("lança uma entrada") ou sem tipo ("lança trezentos"). O painel
 * pergunta UMA vez, curto, e com a resposta grava direto.
 */
export function parseLaunchClarification(text: string): LaunchClarification | null {
  const t = normalize(text);
  if (isLaunchQuestion(t) || parseLaunchIntent(text)) return null;
  const hasIntent =
    GENERIC_LAUNCH.test(t) ||
    EXPLICIT_INCOME.test(t) ||
    EXPLICIT_EXPENSE.test(t) ||
    INCOME_VERB.test(t) ||
    EXPENSE_VERB.test(t);
  if (!hasIntent) return null;
  const kind = launchKindFromText(t);
  const amountCents = parseLaunchAmountCents(text);
  if (kind && amountCents) return null;
  const hints = kind === "income" ? INCOME_HINTS : EXPENSE_HINTS;
  return {
    kind,
    amountCents,
    categoryId: hints.find(([re]) => re.test(t))?.[1] ?? null,
    note: kind ? launchNote(text, kind) : null,
  };
}

/** Resposta curta à pergunta única: "entrada", "trezentos", "50". */
export function completeLaunchClarification(
  pending: LaunchClarification,
  answer: string,
): { proposal: LaunchProposal | null; pending: LaunchClarification } {
  const kind = pending.kind ?? explicitLaunchKind(answer) ?? launchKindFromText(normalize(answer));
  const amountCents = pending.amountCents ?? parseLaunchAmountCents(answer);
  const next: LaunchClarification = { ...pending, kind, amountCents };
  if (!kind || !amountCents) return { proposal: null, pending: next };
  const proposal = buildLaunchProposal(answer, kind, amountCents);
  if (pending.categoryId) proposal.categoryId = pending.categoryId;
  else if (!INCOME_HINTS.concat(EXPENSE_HINTS).some(([re]) => re.test(normalize(answer))))
    proposal.categoryId = kind === "income" ? "outros-entrada" : "outros-saida";
  if (pending.note && pending.note !== "Entrada" && pending.note !== "Gasto")
    proposal.note = pending.note;
  else if (proposal.note === "Entrada" || proposal.note === "Gasto")
    proposal.note = kind === "income" ? "Entrada" : "Gasto";
  return { proposal, pending: next };
}

export function launchClarificationReply(
  pending: LaunchClarification,
  treatment: Treatment,
): string {
  if (!pending.kind && pending.amountCents)
    return `Ainda não lancei nada, ${treatment}. Esses ${formatBRL(pending.amountCents)} são entrada ou saída?`;
  if (pending.kind && !pending.amountCents)
    return `Ainda não lancei nada, ${treatment}. Quanto foi essa ${pending.kind === "income" ? "entrada" : "saída"}?`;
  return `Ainda não lancei nada, ${treatment}. É entrada ou saída, e quanto foi?`;
}

/** Pediu para lançar, mas sem valor entendível: perguntar, nunca inventar. */
export function launchIntentMissingAmount(text: string): boolean {
  const pending = parseLaunchClarification(text);
  return pending !== null && pending.amountCents === null;
}

export type LaunchCorrection =
  | { action: "flip"; kind: Kind }
  | { action: "undo" }
  | null;

/**
 * Correção falada do último lançamento já gravado: "errou, era
 * entrada", "corrige, era saída", "desfaz esse lançamento".
 */
export function parseLaunchCorrection(text: string): LaunchCorrection {
  const t = normalize(text).replace(/[.!?,;:]+/g, " ").replace(/\s+/g, " ").trim();
  if (!t || t.length > 90) return null;
  if (
    /\b(desfaz|desfaco|desfazer|desfaca|apaga|apago|apagar|apague|remove|removo|remover|remova|exclui|excluo|excluir|exclua|cancela|cancelo|cancelar|cancele)\b/.test(t) &&
    /\b(esse|este|ultimo|o|a)? ?(lancamento|entrada|saida|gasto)\b/.test(t)
  )
    return { action: "undo" };
  if (/^(desfaz|desfaco|desfazer|desfaca)$/.test(t)) return { action: "undo" };
  const kind = explicitLaunchKind(t);
  if (
    kind &&
    /\b(errou|errado|corrige|corrijo|corrigir|corrija|correcao|era|nao e|troca|troco|trocar|troque|muda|mudo|mudar|mude|inverte|inverto|inverter|inverta|altera|altero|alterar|altere)\b/.test(t)
  )
    return { action: "flip", kind };
  return null;
}

export type LaunchDecision = "confirm" | "cancel" | null;

/**
 * Confirmação/cancelamento falado ou digitado da proposta pendente.
 * Ligação de verdade: propôs falando, Paulo confirma falando
 * ("confirma", "pode lançar", "sim", "lança aí") e grava; "não"/
 * "cancela" cancela. Frase com ressalva ("sim, mas muda o valor")
 * não é confirmação simples.
 */
export function launchDecision(text: string): LaunchDecision {
  const t = normalize(text).replace(/[.!?,;:]+/g, " ").replace(/\s+/g, " ").trim();
  if (!t || t.length > 60) return null;
  if (/\b(mas|porem|so que|muda|troca|corrige|errado)\b/.test(t)) return null;
  // Pedido novo de lançamento ("lança 50 no mercado") não é confirmação.
  if (parseLaunchIntent(text)) return null;
  if (
    /^(nao|nunca|negativo)\b/.test(t) ||
    /\b(cancela|cancelo|cancelar|cancele|cancelado|nao lanca|nao grava|nao quero|deixa pra la|esquece|para com isso)\b/.test(t)
  )
    return "cancel";
  if (
    /^(sim|confirmo|confirma|confirme|confirmar|confirmado|pode|pode lancar|pode gravar|lanca ai|lanca|lance|grava ai|grava|grave|registra ai|registra|registre|isso|isso mesmo|ta certo|esta certo|correto|ok|beleza|manda|mande|executa|execute|vai|positivo|perfeito|fechado)\b/.test(t) &&
    !/\b(nao|nunca)\b/.test(t)
  )
    return "confirm";
  return null;
}

/** Proposta de imagem/comprovante: essa sim espera o "confirma" ou o toque. */
export function launchProposalReply(proposal: LaunchProposal, treatment: Treatment): string {
  const kindLabel = proposal.kind === "expense" ? "saída" : "entrada";
  return `Posso lançar a ${kindLabel} de ${formatBRL(proposal.amountCents)} em ${proposal.note}, ${treatment}? Fala "confirma" ou "cancela", ou toca em Confirmar lançamento.`;
}

/**
 * Só depois de gravar de verdade no painel. `balanceCents` é a sobra
 * nova real do mês exibido; sincronização pendente é dita com
 * honestidade, nunca afirmada sem ter acontecido.
 */
export function launchRecordedReply(
  proposal: LaunchProposal,
  treatment: Treatment,
  balanceCents: number,
  syncPending = false,
): string {
  const kindLabel = proposal.kind === "expense" ? "saída" : "entrada";
  const base = `Lançado, ${treatment}: ${kindLabel} de ${formatBRL(proposal.amountCents)} em ${proposal.note}. A sobra do mês agora é ${formatBRL(balanceCents)}.`;
  return syncPending
    ? `${base} Está salvo neste aparelho; a sincronização ficou pendente.`
    : base;
}

export function launchCancelledReply(treatment: Treatment): string {
  return `Cancelado, ${treatment}. Não lancei nada.`;
}

/** Correção do último lançamento, só depois de gravar a correção. */
export function launchCorrectedReply(
  proposal: LaunchProposal,
  treatment: Treatment,
  balanceCents: number,
  syncPending = false,
): string {
  const kindLabel = proposal.kind === "expense" ? "saída" : "entrada";
  const base = `Corrigido, ${treatment}: agora é ${kindLabel} de ${formatBRL(proposal.amountCents)} em ${proposal.note}. A sobra do mês agora é ${formatBRL(balanceCents)}.`;
  return syncPending
    ? `${base} Está salvo neste aparelho; a sincronização ficou pendente.`
    : base;
}

export function launchUndoneReply(
  proposal: LaunchProposal,
  treatment: Treatment,
  balanceCents: number,
  syncPending = false,
): string {
  const kindLabel = proposal.kind === "expense" ? "saída" : "entrada";
  const base = `Desfeito, ${treatment}: apaguei a ${kindLabel} de ${formatBRL(proposal.amountCents)} em ${proposal.note}. A sobra do mês agora é ${formatBRL(balanceCents)}.`;
  return syncPending
    ? `${base} Está salvo neste aparelho; a sincronização ficou pendente.`
    : base;
}

/** Confirmação sem proposta pendente: honesto, nada foi lançado. */
export function launchNothingPendingReply(treatment: Treatment): string {
  return `Ainda não lancei nada, ${treatment}. Me diga o tipo e o valor — por exemplo, "lança uma entrada de trezentos" — que eu lanço na hora.`;
}

/**
 * O cérebro/local NUNCA pode afirmar que lançou: quem grava é o
 * FinanceLab depois de gravar, e só ele anuncia "lançado".
 * (Defeito 28/12/2026: "ele fala que lançou, mas não lançou nada".)
 */
export function claimsLaunchRecorded(text: string): boolean {
  // Negação honesta ("ainda não lancei nada") não é afirmação.
  const t = normalize(text).replace(/\bnao (lancei|registrei|gravei|anotei)\b[^.!?]*/g, "");
  return /\b(lancei|registrei|gravei|anotei)\b/.test(t) ||
    /\b(foi|esta|ficou) (lancado|registrado|gravado|anotado)\b/.test(t) ||
    /\blancamento (feito|gravado|registrado|concluido)\b/.test(t) ||
    /^lancado\b/.test(t.trim());
}


/**
 * Meta por ordem direta (Paulo, 28/12/2026 19:26: pediu para ajustar
 * a meta para R$ 3.000 e o MAGNATA disse que não tinha capacidade
 * técnica e mandou tocar em "Alterar" — defeito). Ordem com valor
 * executa no painel na hora; pergunta sobre a meta não altera nada.
 */
const GOAL_ORDER =
  /\b(altera|altero|alterar|altere|muda|mudo|mudar|mude|troca|troco|trocar|troque|coloca|coloco|coloque|colocar|define|defino|defina|definir|ajusta|ajusto|ajustar|ajuste|aumenta|aumento|aumentar|aumente|diminui|diminuo|diminuir|diminua|reduz|reduzo|reduzir|reduza|sobe|subo|subir|suba|baixa|baixo|baixar|baixe|deixa|deixo|deixar|deixe|poe|ponho|ponha|por|estabelece|estabeleco|estabelecer|estabeleca|fixa|fixo|fixar|fixe|configura|configuro|configurar|configure|cria|crio|criar|crie|programa|programo|programar|programe|ativa|ativo|ativar|ative|executa|executo|executar|execute|manda|mando|mandar|mande|quero|preciso|faz|faco|fazer|faca|zera|zero|zerar|zere|tira|tiro|tirar|tire|remove|removo|remover|remova|apaga|apago|apagar|apague|exclui|excluo|excluir|exclua)\b[^.!?]*\bmeta\b|\bmeta\b[^.!?]*\b(para|pra|em)\b|^\s*meta\s+(zero|zerada)\b/;

function isGoalQuestion(t: string): boolean {
  return (
    /^(quanto|qual|quais|quando|onde|como|por ?que|quem)\b/.test(t.trim()) ||
    /\b(quanto falta|qual (a|e a|minha) meta|minha meta e|sera que|se eu)\b/.test(t)
  );
}

function goalAmountCents(t: string): number | null {
  if (/\b(zera|zero|zerar|zere|zerada|sem meta|tira|tiro|tirar|tire|remove|removo|remover|remova|apaga|apago|apagar|apague|exclui|excluo|excluir|exclua)\b[^.!?]*\bmeta\b|\bmeta\b[^.!?]*(zero|zerada|\b0(?:,00)?\b)/.test(t))
    return 0;
  // Valor depois de "para/em" vence valor antigo citado antes
  // ("meta atual é 1.500, altera para 3.000").
  const tail = t.match(/\b(?:para|pra|em)\s+(.+)$/);
  if (tail) {
    const fromTail = parseNumericAmountCents(tail[1]) ?? parseSpokenAmountCents(tail[1]);
    if (fromTail) return fromTail;
    if (/^0(?:,00)?\b/.test(tail[1].trim())) return 0;
  }
  return parseNumericAmountCents(t) ?? parseSpokenAmountCents(t);
}

/** Ordem de meta com valor: pronta para GRAVAR DIRETO no painel. */
export function parseGoalCommand(text: string): { amountCents: number } | null {
  const t = normalize(text);
  if (!/\bmeta\b/.test(t) || isGoalQuestion(t) || !GOAL_ORDER.test(t)) return null;
  const amountCents = goalAmountCents(t);
  return amountCents === null ? null : { amountCents };
}

/** Ordem de meta sem valor ("altera a meta"): pergunta uma vez, curto. */
export function parseGoalClarification(text: string): boolean {
  const t = normalize(text);
  return /\bmeta\b/.test(t) && !isGoalQuestion(t) && GOAL_ORDER.test(t) && goalAmountCents(t) === null;
}

/** Resposta à pergunta única: "três mil", "3.000", "zero", "0". */
export function completeGoalClarification(answer: string): number | null {
  const t = normalize(answer).trim();
  if (/^(zero|0(?:,00)?|sem meta|nenhuma)[.!]?$/.test(t)) return 0;
  if (parseGoalCommand(answer)) return parseGoalCommand(answer)!.amountCents;
  return parseNumericAmountCents(t) ?? parseSpokenAmountCents(t);
}

export function goalClarificationReply(treatment: Treatment): string {
  return `Ainda não alterei a meta, ${treatment}. Para quanto?`;
}

/** Só depois de gravar a meta de verdade no painel. */
export function goalRecordedReply(
  amountCents: number,
  treatment: Treatment,
  balanceCents: number,
  syncPending = false,
): string {
  const base =
    amountCents <= 0
      ? `Meta zerada, ${treatment}: sem meta neste mês. A sobra atual é ${formatBRL(balanceCents)}.`
      : balanceCents >= amountCents
        ? `Meta alterada, ${treatment}: ${formatBRL(amountCents)}. A sobra atual é ${formatBRL(balanceCents)} e já cobre a meta.`
        : `Meta alterada, ${treatment}: ${formatBRL(amountCents)}. A sobra atual é ${formatBRL(balanceCents)}; faltam ${formatBRL(amountCents - balanceCents)} para cobrir a meta.`;
  return syncPending
    ? `${base} Está salvo neste aparelho; a sincronização ficou pendente.`
    : base;
}

/** Cérebro/local NUNCA pode afirmar que alterou a meta: quem grava é o painel. */
export function claimsGoalChanged(text: string): boolean {
  const t = normalize(text).replace(/\bnao (alterei|mudei|ajustei|defini|coloquei|zerei)\b[^.!?]*/g, "");
  return (
    /\b(alterei|mudei|ajustei|defini|coloquei|zerei)\b[^.!?]*\bmeta\b/.test(t) ||
    /\bmeta\b[^.!?]*\b(alterada|atualizada|definida|ajustada|zerada)\b/.test(t)
  );
}

/**
 * Trava contra "não tenho capacidade técnica" para o que ele FAZ:
 * lançar, corrigir/desfazer lançamento e alterar a meta (defeito
 * 28/12/2026 19:26). Mandar o usuário fazer na mão também cai aqui.
 */
export function deniesOwnCapability(text: string): boolean {
  const t = normalize(text);
  return (
    /\bnao (tenho|posso|consigo)\b[^.!?]*(capacidade|alterar|mudar|ajustar|lancar|registrar|corrigir|desfazer|executar)/.test(t) ||
    /\bcapacidade tecnica\b/.test(t) ||
    /\b(toque|toca|clique|clica|aperte|aperta)\b[^.!?]*\b(alterar|editar|novo lancamento)\b/.test(t)
  );
}

export function capabilityTrapReply(treatment: Treatment): string {
  return `Isso eu faço aqui mesmo, ${treatment}, sem o senhor precisar fazer na mão. É só mandar — por exemplo, "altera a meta para três mil" ou "lança uma entrada de trezentos" — que eu executo na hora e anuncio o resultado.`.replace(
    "o senhor",
    treatment === "madame" ? "a senhora" : "o senhor",
  );
}

/**
 * Pergunta sobre capacidades/funções do app ou do MAGNATA.
 * Feedback real de Paulo (28/12/2026 15:13): "Faz um resumo do que vc
 * pode fazer aqui nesse app" caiu no resumo financeiro local porque a
 * palavra "resumo" roubava a pergunta. Capacidade/conversa geral vai
 * ao cérebro; o local abaixo é só reserva honesta sem cérebro.
 */
export function isCapabilityQuestion(text: string): boolean {
  const t = normalize(text);
  return /(o que (vc|voce|tu) (pode|consegue|sabe) fazer|resumo do que (vc|voce|tu)|quais (sao )?(as )?(suas|tuas) funcoes|o que (da|dá) pra fazer (aqui|nesse app|neste app|no app)|para que serve (esse|este|o) app|como funciona (esse|este|o) app|o que (vc|voce) faz (aqui|nesse app|neste app)|me (ajuda|ensina) a usar|como (eu )?uso (esse|este|o) app)/.test(t);
}

/** Capacidades REAIS de hoje, sem inventar função que não existe na web. */
export function capabilitiesAnswer(treatment: Treatment): string {
  return (
    `Aqui no FinanceLab eu posso, ${treatment}: conversar por voz em ligação e responder dúvidas; ` +
    `dizer quanto entrou, saiu, sobra e como está a meta, com os números reais da sua conta; ` +
    `lançar entrada ou gasto por voz ou texto na hora em que o senhor mandar, sem ficar pedindo confirmação; corrigir ou desfazer o último lançamento falando; alterar a meta de poupança para o valor que o senhor mandar, na hora; ` +
    `ler imagem ou comprovante que o senhor anexar e descrever o que tem nela; ` +
    `na loja, ler QR Code e código de barras para cadastrar produto, controlar estoque, vender baixando o estoque e gerar QR Pix na sua chave; ` +
    `na caderneta de fiado, anotar quem deve, quanto e desde quando, e preparar a cobrança educada no WhatsApp com Pix direto na sua chave, sem segurar dinheiro; ` +
    `e lembrar da nossa conversa para retomar de onde paramos. ` +
    `A conexão com o banco pelo Open Finance está chegando e ainda não está ligada nesta conta, então não vou fingir que conectei. ` +
    `Voar por cima dos outros apps é no aplicativo instalado, com as permissões que o senhor aceitar; aqui na web eu fico dentro do FinanceLab.`
  ).replaceAll("o senhor", treatment === "madame" ? "a senhora" : "o senhor");
}

/**
 * Rota da conversa: "cerebro" para pergunta geral/capacidades (com
 * contexto de números, tela e histórico); "local" só para comando
 * financeiro claro, que o FinanceLab calcula sem inventar número.
 */
export function routeToBrain(text: string): boolean {
  if (isCapabilityQuestion(text)) return true;
  const t = normalize(text);
  const clearFinance =
    /(quanto (entrou|saiu|sobra|ganhei|gastei)|qual (o|a) (saldo|sobra|meta)|minha meta|meta do mes|(altera|muda|coloca|define|ajusta|zera)[^.!?]*meta|como (esta|ta) (meu|o) dinheiro|resumo (do mes|financeiro|do dinheiro|das contas|de entradas|de saidas))/.test(t);
  return !clearFinance;
}

/** Resposta financeira determinística: número vem do FinanceLab, nunca inventado. */
export function financeAnswer(text: string, summary: FinanceSummary, treatment: Treatment): string | null {
  const t = normalize(text);
  // Pergunta de capacidades nunca vira resumo financeiro (Paulo, 28/12 15:13).
  if (isCapabilityQuestion(text)) return null;
  const { incomeCents, expenseCents, balanceCents, goalCents, transactionCount } = summary;
  const zero = transactionCount === 0;

  if (/(quanto entrou|entradas (do mes|de hoje|totais)|total de entradas|recebi quanto|quanto ganhei)/.test(t)) {
    return zero
      ? `Ainda não entrou nada neste mês, ${treatment}. Está tudo zerado até o senhor lançar a primeira entrada.`.replace("o senhor", treatment === "madame" ? "a senhora" : "o senhor")
      : `Entraram ${formatBRL(incomeCents)} neste mês, ${treatment}.`;
  }
  if (/(quanto saiu|saidas (do mes|de hoje|totais)|total de saidas|gastei quanto|quanto gastei|despesas (do mes|de hoje))/.test(t)) {
    return zero
      ? `Ainda não saiu nada neste mês, ${treatment}. Nenhum lançamento até agora.`
      : `Saíram ${formatBRL(expenseCents)} neste mês, ${treatment}.`;
  }
  if (/(quanto sobra|sobra quanto|qual (a|e a) sobra|meu saldo|saldo (atual|do mes|remanescente)|remanescente|como (esta|ta) (meu|o) dinheiro|resumo (do mes|financeiro|do dinheiro|das contas|de entradas|de saidas)|^(faz|faca|me da|me passa) (um )?resumo[.!?]?$)/.test(t.trim())) {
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
  if (/(minha meta|meta (do mes|financeira|de economia)|qual (a|e a) meta|quanto falta (pra|para) (a )?meta|como (esta|ta) (a|minha) meta)/.test(t)) {
    if (goalCents <= 0)
      return `Ainda não há meta neste mês, ${treatment}. A sobra atual é ${formatBRL(balanceCents)}. Me diga o valor — por exemplo, "altera a meta para três mil" — que eu defino na hora.`;
    return balanceCents >= goalCents
      ? `Sua meta deste mês é ${formatBRL(goalCents)}, ${treatment}. A sobra atual é ${formatBRL(balanceCents)} e já cobre a meta.`
      : `Sua meta deste mês é ${formatBRL(goalCents)}, ${treatment}. A sobra atual é ${formatBRL(balanceCents)}; faltam ${formatBRL(goalCents - balanceCents)} para cobrir a meta.`;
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
    return `Sou o MAGNATA, ${treatment}, o mordomo do seu FinanceLab. Cuido das entradas, saídas, sobra e meta, e lanço o que ${pronome} mandar, na hora.`;
  }
  if (isCapabilityQuestion(text) || /(o que voce faz|como voce ajuda|o que posso (pedir|falar))/.test(t)) {
    return capabilitiesAnswer(treatment);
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
    return `Pode anexar a foto ou o print pelo clipe aqui embaixo, ${treatment}. Se eu não conseguir ler o valor, ${pronome} me diz o valor e a descrição que eu lanço na hora.`;
  }
  if (/(fala comigo|conversa comigo|fale comigo|to aqui|estou aqui|ta ai|esta ai|me ouve|me escuta)/.test(t)) {
    return summary.transactionCount === 0
      ? `Estou aqui, ${treatment}, ouvindo ${pronome}. A conta ainda está zerada: quer lançar a primeira entrada ou saída, ou prefere que eu explique como funciona?`
      : `Estou aqui, ${treatment}, ouvindo ${pronome}. Neste mês entraram ${formatBRL(summary.incomeCents)}, saíram ${formatBRL(summary.expenseCents)} e sobram ${formatBRL(summary.balanceCents)}. O que ${pronome} quer fazer agora?`;
  }
  if (/(fala|fale|conta|conte).*(piada|algo|alguma coisa)/.test(t)) {
    return `Com prazer, ${treatment}: dinheiro sem controle é visita que chega sem avisar e fica para o jantar. Comigo por aqui, ele pelo menos avisa quanto sobra.`;
  }
  return `Entendi, ${treatment}. Me conte um pouco mais do que ${pronome} quer, que eu respondo na hora. Se for do dinheiro: quanto entrou, saiu e sobra eu já sei; lançamento eu faço na hora em que ${pronome} mandar.`;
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
  /** Última ação executada nesta sessão (ex.: meta alterada). */
  lastAction?: string | null;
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
    !/(esta vendo|ta vendo|consegue ver|o que (tem|esta|ta) (na|nessa) tela|essa tela|minha tela|o que voce ve|ve (a|minha) tela|tela em tempo real)/.test(t)
  )
    return null;
  const pronome = treatment === "madame" ? "a senhora" : "o senhor";
  const last = screen.lastAction ? ` Última ação: ${screen.lastAction}.` : "";
  const base =
    screen.transactionCount === 0
      ? `Estou vendo, ${treatment}: ${pronome} está na tela ${screen.screen} de ${screen.month}, tudo zerado por enquanto — entradas ${formatBRL(screen.incomeCents)}, saídas ${formatBRL(screen.expenseCents)}, sobra ${formatBRL(screen.balanceCents)}${screen.goalCents > 0 ? ` e meta de ${formatBRL(screen.goalCents)}` : ", sem meta definida"}.${last}`
      : `Estou vendo, ${treatment}: ${pronome} está na tela ${screen.screen} de ${screen.month}. Entradas ${formatBRL(screen.incomeCents)}, saídas ${formatBRL(screen.expenseCents)}, sobra ${formatBRL(screen.balanceCents)}${screen.goalCents > 0 ? ` e meta de ${formatBRL(screen.goalCents)}` : ", sem meta definida"}. São ${screen.transactionCount} lançamento(s) neste mês.${last}`;
  return /\b(outro|outros|whatsapp|instagram|facebook|tiktok)\b/.test(t)
    ? `${base} A tela de outros apps eu só vejo no aplicativo instalado, com as permissões que ${pronome} aceitar; aqui na web eu vejo a tela do FinanceLab.`
    : base;
}

/**
 * Tela de OUTROS apps / sobrepor: etapa de APK instalado com
 * permissões aceitas. Na web, honesto e curto — nunca fingir que vê
 * nem prometer (Paulo, 28/12/2026 19:29).
 */
export function otherAppScreenReply(text: string, treatment: Treatment): string | null {
  const t = normalize(text);
  const asksOther =
    /(sobrepor|por cima|flutuando|flutuar)/.test(t) ||
    (/(tela|app|aplicativo)/.test(t) &&
      /\b(outro|outros|whatsapp|instagram|facebook|tiktok|youtube)\b/.test(t));
  if (!asksOther) return null;
  const pronome = treatment === "madame" ? "a senhora" : "o senhor";
  return `Aqui na web eu vejo a tela do FinanceLab e executo o que ${pronome} mandar nela, ${treatment}. Ver a tela de outros apps e ficar por cima deles entra no aplicativo instalado, com as permissões que ${pronome} aceitar — não vou fingir que já faço isso aqui.`;
}

export type FiadoCommand = {
  debtorName: string;
  amountCents: number;
  kind: "fiado" | "emprestimo";
};

/**
 * Caderneta por voz (v15, Paulo 29/12/2026: mandou nome Zé, valor
 * trezentos, tipo fiado — não colocou nada). Ordem falada grava de
 * verdade: "anota fiado do Zé de trezentos", "Zé deve trezentos",
 * "empresta quinhentos pro Carlos", "nome Zé, valor trezentos
 * reais, tipo fiado". Sem nome ou sem valor devolve null (pergunta
 * curta no painel), nunca inventa.
 */
export function parseFiadoCommand(text: string): FiadoCommand | null {
  const t = normalize(correctTranscript(text));
  if (!/\b(fiado|emprestimo|empresta|empresto|emprestar|empreste|emprestei|caderneta|deve|devendo)\b/.test(t)) return null;
  if (/^(quanto|qual|quem|quando|como)\b/.test(t.trim())) return null;
  const amountCents = parseLaunchAmountCents(text);
  if (!amountCents) return null;
  const kind = /\b(emprestimo|empresta|empresto|emprestar|empreste|emprestei)\b/.test(t) ? "emprestimo" : "fiado";
  const cleanName = (raw: string) =>
    raw
      .replace(
        /\b(de|do|da|pro|pra|para|valor|tipo|fiado|emprestimo|reais|real|zero|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|vinte|trinta|quarenta|cinquenta|sessenta|setenta|oitenta|noventa|cem|cento|duzentos|trezentos|quatrocentos|quinhentos|seiscentos|setecentos|oitocentos|novecentos|mil)\b.*$/i,
        "",
      )
      .replace(/[^a-záéíóúâêôãõç ]/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  const patterns = [
    /nome\s+(?:e\s+)?([a-záéíóúâêôãõç]+(?:\s+[a-záéíóúâêôãõç]+)?)/i,
    /\b(?:fiado|emprestimo|caderneta)\s+(?:do|da|de|pro|pra|para)\s+([a-záéíóúâêôãõç]+(?:\s+[a-záéíóúâêôãõç]+)?)/i,
    /\b(?:empresta|empresto|emprestar|empreste|emprestei)\b[^.!?]*?\b(?:pro|pra|para|ao|a)\s+([a-záéíóúâêôãõç]+(?:\s+[a-záéíóúâêôãõç]+)?)/i,
    /^\s*([a-záéíóúâêôãõç]+(?:\s+[a-záéíóúâêôãõç]+)?)\s+(?:deve|esta devendo|ta devendo)\b/i,
    /\b(?:anota|anoto|anotar|anote|coloca|coloco|colocar|coloque|registra|registro|registrar|registre|lanca|lanco|lancar|lance|grava|gravo|gravar|grave|adiciona|adiciono|adicionar|adicione)\b[^.!?]*?\b(?:do|da|pro|pra|para)\s+([a-záéíóúâêôãõç]+(?:\s+[a-záéíóúâêôãõç]+)?)/i,
    // "coloca na caderneta o Zé, trezentos reais, fiado" (v16)
    /\bcaderneta\b[^.!?]*?\b(?:o|a)\s+([a-záéíóúâêôãõç]+(?:\s+[a-záéíóúâêôãõç]+)?)/i,
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (!match) continue;
    const name = cleanName(match[1]);
    const first = normalize(name).split(" ")[0];
    if (name && !(first in NUMBER_WORDS) && !["fiado", "emprestimo", "valor", "tipo"].includes(first)) {
      return {
        debtorName: name.replace(/\b\w/g, (c) => c.toUpperCase()),
        amountCents,
        kind,
      };
    }
  }
  return null;
}

export function fiadoRecordedReply(command: FiadoCommand, treatment: Treatment): string {
  return command.kind === "emprestimo"
    ? `Anotado na caderneta, ${treatment}: empréstimo de ${formatBRL(command.amountCents)} para ${command.debtorName}.`
    : `Anotado na caderneta, ${treatment}: ${command.debtorName} deve ${formatBRL(command.amountCents)} de fiado.`;
}

/** Pergunta sobre a tela do CELULAR (fora do FinanceLab). */
export function asksPhoneScreen(text: string): boolean {
  const t = normalize(text);
  return /(esta vendo|ta vendo|consegue ver|o que (tem|esta|ta) (na|nessa|nesta) tela|essa tela|minha tela|tela do (meu )?celular|o que (eu )?estou fazendo|o que voce ve|ve (a|minha) tela|vendo (a|minha) tela)/.test(t);
}

const PACKAGE_NAMES: Record<string, string> = {
  "com.android.settings": "Configurações do Android",
  "com.whatsapp": "WhatsApp",
  "com.instagram.android": "Instagram",
  "com.google.android.youtube": "YouTube",
  "com.android.chrome": "Chrome",
  "com.financelab.app": "FinanceLab",
};

/**
 * Tela do celular fora do app (v15, Paulo 29/12/2026: MAGNATA disse
 * "sim, estou vendo" sem ver e falou do painel). Só afirma que vê
 * com texto real e fresco da acessibilidade; sem dado, honesto.
 * Nunca responde com números do painel para pergunta de tela.
 */
export function phoneScreenAnswer(
  text: string,
  screenText: string | null | undefined,
  screenPackage: string | null | undefined,
  treatment: Treatment,
): string | null {
  if (!asksPhoneScreen(text)) return null;
  const items = [...new Set((screenText ?? "").split("|").map((i) => i.trim()).filter(Boolean))]
    .filter((i) => i.length > 1)
    .slice(0, 8);
  if (items.length === 0) {
    return `Agora eu não estou vendo a tela do seu celular, ${treatment} — não vou fingir que estou. Para eu ver, o "MAGNATA vendo a tela" precisa estar ligado na acessibilidade e, para a imagem da tela, o senhor aceita a captura quando o Android pedir.`;
  }
  const app = screenPackage ? (PACKAGE_NAMES[screenPackage] ?? screenPackage) : null;
  return `Estou vendo sim, ${treatment}${app ? `, no ${app}` : ""}. Na tela aparece: ${items.join("; ")}.`;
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

/**
 * Velocidade da voz do MAGNATA (Paulo, 28/12/2026 15:23): a voz
 * brasileira aprovada ("ficou perfeito"), acelerada só para 1,2x —
 * nem rápida nem lenta. A saudação pré-gravada já nasce nessa
 * velocidade (scripts/gerar-voz-magnata.py, rate +18%: a aprovada
 * era -2%, e -2% × 1,2 ≈ +18%); a resposta dinâmica gerada no
 * servidor é tocada a 1,2x com o timbre preservado.
 */
export const MAGNATA_VOICE_RATE = 1.2;

/** Arquivo da saudação pré-gravada na voz grave aprovada (Antonio, -6Hz/+18%). */
export function greetingAudioPath(hour: number, treatment: Treatment): string {
  const part = hour >= 5 && hour < 12 ? "dia" : hour >= 12 && hour < 18 ? "tarde" : "noite";
  return `/voz/saudacao-${part}-${treatment}.mp3`;
}

/**
 * Voz de resposta gerada no servidor (nunca a robótica do navegador,
 * reprovação de Paulo 28/12/2026).
 *
 * v16 (29/12/2026: "saudação é a voz que escolhi, mas na hora de
 * falar muda pra voz feia de robô"): a resposta dinâmica usava o
 * Orpheus da Groq, modelo em INGLÊS falando português — por isso o
 * robô feio, diferente da saudação brasileira aprovada. Agora a voz
 * principal é a MESMA da saudação (Edge TTS pt-BR-AntonioNeural,
 * -6Hz/+18%, grátis e sem chave, ver edge-tts.server.ts), já nasce
 * a ~1,2x e toca em velocidade 1. O Orpheus abaixo virou só
 * reserva (WAV, pedaços de até 200 caracteres, tocado a 1,2x).
 */
export const TTS_MAX_CHARS = 200;
export const TTS_MIME_TYPE = "audio/wav";


/**
 * Valor falado certo (v17, Paulo: "4.500 ele fala 4 reais e 5 zero
 * zero"): antes do TTS, dinheiro vira extenso pt-BR. Vale para toda
 * resposta falada — painel, voando e cérebro — porque cleanTtsText é
 * a porta única da voz; o texto escrito continua com número.
 */
const ONES = ["zero","um","dois","três","quatro","cinco","seis","sete","oito","nove","dez","onze","doze","treze","quatorze","quinze","dezesseis","dezessete","dezoito","dezenove"];
const TENS = ["","","vinte","trinta","quarenta","cinquenta","sessenta","setenta","oitenta","noventa"];
const HUNDREDS = ["","cento","duzentos","trezentos","quatrocentos","quinhentos","seiscentos","setecentos","oitocentos","novecentos"];
function under1000(n: number): string {
  if (n === 100) return "cem";
  const parts: string[] = [];
  const h = Math.floor(n / 100), rest = n % 100;
  if (h) parts.push(HUNDREDS[h]);
  if (rest) parts.push(rest < 20 ? ONES[rest] : TENS[Math.floor(rest / 10)] + (rest % 10 ? ` e ${ONES[rest % 10]}` : ""));
  return parts.join(" e ");
}
export function numberInWords(n: number): string {
  n = Math.floor(Math.abs(n));
  if (n < 1000) return under1000(n);
  const scales: Array<[number, string, string]> = [
    [1_000_000_000, "bilhão", "bilhões"],
    [1_000_000, "milhão", "milhões"],
    [1_000, "mil", "mil"],
  ];
  for (const [value, singular, plural] of scales) {
    if (n >= value) {
      const head = Math.floor(n / value), tail = n % value;
      const headText = value === 1000 && head === 1 ? "mil" : `${numberInWords(head)} ${head === 1 ? singular : plural}`;
      if (!tail) return headText;
      return `${headText}${tail < 100 || tail % 100 === 0 ? " e " : ", "}${numberInWords(tail)}`;
    }
  }
  return under1000(n);
}
export function moneyInWords(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const reais = Math.floor(abs / 100), cent = abs % 100;
  const parts: string[] = [];
  if (reais || !cent) parts.push(`${numberInWords(reais)}${reais >= 1_000_000 && reais % 1_000_000 === 0 ? " de" : ""} ${reais === 1 ? "real" : "reais"}`);
  if (cent) parts.push(`${numberInWords(cent)} ${cent === 1 ? "centavo" : "centavos"}`);
  return `${negative ? "menos " : ""}${parts.join(" e ")}`;
}
function parseSpokenAmount(intPart: string, decPart?: string): number {
  const reais = Number(intPart.replace(/\./g, ""));
  const cent = decPart ? Number(decPart.padEnd(2, "0").slice(0, 2)) : 0;
  return reais * 100 + cent;
}
export function spokenMoneyText(text: string): string {
  return text
    .replace(/(-)?R\$\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?/g, (_m, neg, i, d) =>
      moneyInWords((neg ? -1 : 1) * parseSpokenAmount(i, d)))
    .replace(/\b(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?\s+reais\b/gi, (_m, i, d) =>
      moneyInWords(parseSpokenAmount(i, d)))
    .replace(/\b(\d{1,3}(?:\.\d{3})+)(?:,(\d{1,2}))?\b/g, (_m, i, d) =>
      d ? `${numberInWords(Number(i.replace(/\./g, "")))} vírgula ${d.split("").map((c: string) => ONES[Number(c)]).join(" ")}`
        : numberInWords(Number(i.replace(/\./g, ""))));
}

/**
 * Brevidade falada (v17, Paulo: "não para de falar, repete dados que
 * não solicitei"): a voz fala no máximo 2 frases curtas. O texto
 * escrito na tela fica inteiro; só a fala é cortada.
 */
export function shortenSpokenReply(text: string, maxChars = 300): string {
  const clean = text.replace(/\s+/g, " ").trim();
  const sentences = clean.match(/[^.!?…]+[.!?…]+["')\]]*\s*|[^.!?…]+$/g) ?? [clean];
  let out = "";
  for (const sentence of sentences.slice(0, 2)) {
    if (out && out.length + sentence.trim().length > maxChars) break;
    out = `${out} ${sentence.trim()}`.trim();
    if (out.length >= maxChars) break;
  }
  if (out.length > maxChars) out = `${out.slice(0, maxChars).replace(/\s+\S*$/, "")}.`;
  return out || clean.slice(0, maxChars);
}

export function cleanTtsText(text: string): string {
  return shortenSpokenReply(spokenMoneyText(text.replace(/[📎*_#]/gu, "")));
}

/** Quebra o texto em pedaços <= maxChars, respeitando frases e palavras. */
export function splitTtsText(text: string, maxChars: number = TTS_MAX_CHARS): string[] {
  const clean = cleanTtsText(text);
  if (!clean) return [];
  const limit = Math.max(1, Math.floor(maxChars));
  // Frases com a pontuação; frase longa demais cai para palavras.
  const sentences = clean.match(/[^.!?…]+[.!?…]+["')\]]*\s*|[^.!?…]+$/g) ?? [clean];
  const pieces: string[] = [];
  for (const sentence of sentences) {
    const trimmed = sentence.trim();
    if (!trimmed) continue;
    if (trimmed.length <= limit) {
      pieces.push(trimmed);
      continue;
    }
    let current = "";
    for (const word of trimmed.split(" ")) {
      if (word.length > limit) {
        if (current) pieces.push(current);
        for (let i = 0; i < word.length; i += limit) pieces.push(word.slice(i, i + limit));
        current = "";
      } else if (!current) {
        current = word;
      } else if (current.length + 1 + word.length <= limit) {
        current = `${current} ${word}`;
      } else {
        pieces.push(current);
        current = word;
      }
    }
    if (current) pieces.push(current);
  }
  // Junta pedaços vizinhos quando cabem juntos (menos pedidos, fala fluida).
  const chunks: string[] = [];
  for (const piece of pieces) {
    const last = chunks[chunks.length - 1];
    if (last && last.length + 1 + piece.length <= limit) chunks[chunks.length - 1] = `${last} ${piece}`;
    else chunks.push(piece);
  }
  return chunks;
}

export function ttsRequestBody(text: string, env: Record<string, string | undefined> = {}) {
  return {
    model: env.MAGNATA_TTS_MODEL?.trim() || "canopylabs/orpheus-v1-english",
    voice: env.MAGNATA_TTS_VOICE?.trim() || "troy",
    input: cleanTtsText(text).slice(0, TTS_MAX_CHARS),
    response_format: "wav",
  };
}

/**
 * Escuta real (Paulo, 28/12/2026): ele interrompia — respondia antes
 * de Paulo terminar de falar. A escuta acumula a transcrição e só
 * envia depois de uma pausa clara de silêncio (janela generosa após
 * a última fala). Se o reconhecimento encerrar numa pausa curta,
 * reinicia preservando o já ouvido. Nunca envia parcial no meio da
 * frase, nem no evento "final" (o Android fecha frases no meio).
 * Sem fala nenhuma, estado honesto: volta a ouvir poucas vezes e
 * depois pede toque — nunca "ouvindo" parado para sempre.
 */
export type ListeningState = {
  heard: string;
  sent: boolean;
  silentCycles: number;
  /** Instante (ms) da última transcrição recebida; null = ainda sem fala. */
  lastSpeechAt: number | null;
};
export type ListeningEvent =
  | { type: "interim"; transcript: string; at?: number }
  | { type: "final"; transcript: string; at?: number }
  | { type: "end"; at?: number }
  | { type: "error"; error: string; at?: number }
  | { type: "timeout"; at?: number }
  | { type: "silence"; at?: number };
export type ListeningAction =
  | { type: "send"; transcript: string }
  | { type: "restart" }
  | { type: "ask-touch" }
  | { type: "wait" };

export const MAX_SILENT_CYCLES = 3;
/** Pausa de silêncio que marca "terminou de falar" (Paulo, 28/12/2026). */
export const LISTENING_SILENCE_MS = 2_000;

export function freshListeningState(silentCycles = 0): ListeningState {
  return { heard: "", sent: false, silentCycles, lastSpeechAt: null };
}

export type ResumeCallDecision = "resume-listening" | "greet" | "none";

/**
 * Retomar sozinho ao voltar ao app (Paulo, 28/12/2026 19:29: "toda
 * vez que saio do app tem que ligar novamente"). Se a ligação estava
 * ligada, volta a ouvir sem toque e sem repetir a saudação inteira;
 * voz desligada de propósito ou modo texto digitando NÃO religa por
 * cima. Sem saudação ainda nesta sessão, saúda e entra em ligação.
 */
export function resumeCallDecision(state: {
  voiceOn: boolean;
  mode: "voz" | "texto";
  callIntent: boolean;
  greeted: boolean;
  busy: boolean;
  alreadyListening: boolean;
}): ResumeCallDecision {
  if (!state.voiceOn || state.mode === "texto" || !state.callIntent) return "none";
  if (state.busy || state.alreadyListening) return "none";
  return state.greeted ? "resume-listening" : "greet";
}

export function nextListeningAction(
  state: ListeningState,
  event: ListeningEvent,
): { state: ListeningState; action: ListeningAction } {
  if (state.sent) return { state, action: { type: "wait" } };
  if (event.type === "interim" || event.type === "final") {
    const transcript = event.transcript.trim();
    if (!transcript) return { state, action: { type: "wait" } };
    // Só acumula e espera a pausa: final de frase não é fim da fala.
    return {
      state: { ...state, heard: transcript, silentCycles: 0, lastSpeechAt: event.at ?? state.lastSpeechAt },
      action: { type: "wait" },
    };
  }
  if (event.type === "error" && (event.error === "not-allowed" || event.error === "service-not-allowed")) {
    return { state: { ...state, silentCycles: MAX_SILENT_CYCLES }, action: { type: "ask-touch" } };
  }
  const heard = state.heard.trim();
  if (heard) {
    const silenceMs =
      event.at !== undefined && state.lastSpeechAt !== null ? event.at - state.lastSpeechAt : null;
    if (silenceMs !== null && silenceMs >= LISTENING_SILENCE_MS)
      return {
        state: { ...state, heard, sent: true, silentCycles: 0 },
        action: { type: "send", transcript: heard },
      };
    // Pausa curta ou sem relógio: continua ouvindo, sem perder o ouvido.
    // (silence = só conferindo a janela; end/timeout/erro = reiniciar)
    return { state, action: event.type === "silence" ? { type: "wait" } : { type: "restart" } };
  }
  if (event.type === "silence") return { state, action: { type: "wait" } };
  // Sem fala nenhuma ou erro transitório: continua ouvindo (v19,
  // Paulo: "responde por uns instantes e para"). Antes, 3 ciclos de
  // silêncio/erro pediam toque e a escuta morria no meio da ligação.
  // Só microfone negado para a escuta (acima); o resto reinicia até
  // ele mandar desligar.
  const silentCycles = state.silentCycles + 1;
  return {
    state: { ...freshListeningState(silentCycles) },
    action: { type: "restart" },
  };
}
