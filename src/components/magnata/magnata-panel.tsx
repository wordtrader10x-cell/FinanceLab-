import { Paperclip, Phone, PhoneOff, Send, Square, Volume2, VolumeX, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { defaultDateForMonth, formatBRL, todayISO, type Transaction } from "@/lib/budget/model";
import { addReceivable } from "@/lib/loja/server";
import {
  completeGoalClarification,
  cleanTtsText,
  correctTranscript,
  fiadoRecordedReply,
  parseFiadoCommand,
  panelCommandReply,
  parsePanelCommand,
  parsePhoneCommand,
  parseAlarmAnswer,
  phoneCommandCode,
  phoneCommandLabel,
  looksLikeUnclearCommand,
  unclearCommandReply,
  lowConfidenceReply,
  completeLaunchClarification,
  goalClarificationReply,
  goalRecordedReply,
  freshListeningState,
  greetingAudioPath,
  launchCancelledReply,
  launchClarificationReply,
  launchCorrectedReply,
  launchDecision,
  launchRecordedReply,
  launchUndoneReply,
  parseGoalClarification,
  parseGoalCommand,
  resumeCallDecision,
  parseLaunchClarification,
  parseLaunchCorrection,
  parseLaunchIntent,
  LISTENING_SILENCE_MS,
  MAGNATA_VOICE_RATE,
  nextListeningAction,
  type LaunchClarification,
  type LaunchProposal,
  type ListeningState,
  type Treatment,
} from "@/lib/magnata/logic";
import {
  clearMagnataHistory,
  loadMagnata,
  magnataChat,
  magnataSpeak,
  magnataTranscribe,
  recordMagnataNote,
  setMagnataTreatment,
  type MagnataMessage,
} from "@/lib/magnata/server";
import { isNativeApp, magnataNative, type MagnataNativeStatus } from "@/lib/magnata/native";

type Props = {
  month: string;
  /** Tela/contexto visível: o MAGNATA enxerga sem precisar de print. */
  screen?: string;
  incomeCents: number;
  expenseCents: number;
  balanceCents: number;
  goalCents: number;
  transactionCount: number;
  /**
   * Grava o lançamento pelo mesmo caminho do formulário:
   * painel/saldo mudam na hora e devolve id, sobra nova real do mês
   * exibido + se a sincronização com a conta concluiu.
   */
  onConfirmLaunch: (draft: Omit<Transaction, "id">) => {
    id: string;
    balanceCents: number;
    synced: Promise<boolean>;
  };
  /** Corrige (ex.: tipo errado) um lançamento já gravado, de verdade. */
  onUpdateLaunch: (
    id: string,
    draft: Omit<Transaction, "id">,
    previous: Omit<Transaction, "id">,
  ) => { balanceCents: number; synced: Promise<boolean> };
  /** Apaga um lançamento já gravado, de verdade. */
  onRemoveLaunch: (
    id: string,
    draft: Omit<Transaction, "id">,
  ) => { balanceCents: number; synced: Promise<boolean> };
  /**
   * Altera a meta do mês exibido pelo mesmo caminho do formulário:
   * painel muda na hora e devolve a sobra real + sincronização.
   */
  onSetGoal: (amountCents: number) => {
    balanceCents: number;
    synced: Promise<boolean>;
  };
};

type Attachment = { name: string; dataUrl: string };

async function shrinkImage(file: File): Promise<Attachment> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return { name: file.name, dataUrl: canvas.toDataURL("image/jpeg", 0.82) };
}

export function MagnataPanel({ month, screen, incomeCents, expenseCents, balanceCents, goalCents, transactionCount, onConfirmLaunch, onUpdateLaunch, onRemoveLaunch, onSetGoal }: Props) {
  const [messages, setMessages] = useState<MagnataMessage[]>([]);
  const [treatment, setTreatment] = useState<Treatment>(() =>
    typeof window !== "undefined" && window.localStorage.getItem("magnata-treatment") === "madame"
      ? "madame"
      : "senhor",
  );
  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [proposal, setProposalState] = useState<LaunchProposal | null>(null);
  // A proposta pendente sobrevive a outras mensagens da ligação: só sai
  // com confirmação, cancelamento ou uma proposta nova no lugar.
  const proposalRef = useRef<LaunchProposal | null>(null);
  const setProposal = useCallback((next: LaunchProposal | null) => {
    proposalRef.current = next;
    setProposalState(next);
  }, []);
  // Pergunta única quando falta valor ou tipo; resposta grava direto.
  const clarificationRef = useRef<LaunchClarification | null>(null);
  // Pergunta única quando a ordem de meta vem sem valor.
  const goalClarificationRef = useRef(false);
  // Último lançamento gravado pelo MAGNATA nesta sessão, para
  // corrigir/desfazer falando ("errou, era entrada").
  const lastLaunchRef = useRef<{
    id: string;
    proposal: LaunchProposal;
    draft: Omit<Transaction, "id">;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
  // Diagnóstico visível (v16): última transcrição, comando entendido,
  // ação executada e erro exato — para o teste voltar com evidência.
  const [diag, setDiag] = useState<{
    heard: string; command: string; action: string; error: string; source: string;
  }>({
    heard: "",
    command: "",
    action: "aguardando",
    error: "",
    source: "",
  });
  const noteDiag = useCallback(
    (partial: Partial<{
      heard: string; command: string; action: string; error: string; source: string;
    }>) => setDiag((prev) => ({ ...prev, ...partial })),
    [],
  );
  // Escuta duvidosa aguardando "sim" para executar a ordem ouvida.
  const pendingConfirmRef = useRef<string | null>(null);
  // Despertador sem hora: pergunta feita, aguardando a hora falada
  // (v19: sem guardar a pendência, a resposta "sete" caía no cérebro
  // e nenhum alarme era criado).
  const alarmPendingRef = useRef(false);
  const lowConfidenceRef = useRef(false);
  const [voiceOn, setVoiceOn] = useState(
    () => typeof window === "undefined" || window.localStorage.getItem("magnata-voice") !== "off",
  );
  const [greeted, setGreeted] = useState(false);
  // Princípio cravado por Paulo (28/12/2026): tudo por VOZ, tipo ligação.
  // Saudou, já está em ligação e o cliente responde por voz. Texto é só se
  // o cliente for na caixinha de texto — aí a voz é inibida.
  const [mode, setMode] = useState<"voz" | "texto">("voz");
  const [callActive, setCallActive] = useState(false);
  const modeRef = useRef<"voz" | "texto">("voz");
  const callRef = useRef(false);
  const busyRef = useRef(false);
  const greetedRef = useRef(false);
  const treatmentRef = useRef<Treatment>("senhor");
  const [alert, setAlert] = useState<string | null>(null);
  const alertRef = useRef<string | null>(null);
  const alertSpokenRef = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recognitionRef = useRef<any>(null);
  const recognitionActiveRef = useRef(false);
  // Sessão de escuta sobrevive a reinícios do reconhecimento (pausa
  // curta não apaga o que já foi ouvido — Paulo, 28/12/2026).
  const listeningSessionRef = useRef<ListeningState>(freshListeningState());
  const watchdogRef = useRef<number | undefined>(undefined);
  const silenceTimerRef = useRef<number | undefined>(undefined);
  const voiceFailureNotedRef = useRef(false);
  // Intenção de ligação: ligada até Paulo desligar de propósito ou
  // ir para o modo texto. Sair do app e voltar retoma sozinho
  // (Paulo, 28/12/2026 19:29), sem tocar em botão.
  const callIntentRef = useRef(
    typeof window === "undefined" ||
      window.localStorage.getItem("magnata-call-intent") !== "off",
  );
  const setCallIntent = useCallback((on: boolean) => {
    callIntentRef.current = on;
    window.localStorage.setItem("magnata-call-intent", on ? "on" : "off");
  }, []);
  const micDeniedRef = useRef(false);
  const lastListenErrorRef = useRef<string | null>(null);
  // Aviso de microfone negado 1x por tentativa: no A06 ele apareceu
  // duas vezes seguidas e derrubou a ligação (29/12/2026).
  const micDeniedNotedRef = useRef(false);
  const nativeListenerRef = useRef(false);
  const nativeBaseHeardRef = useRef("");
  // Última ação executada, para o contexto de tela de cada mensagem.
  const lastActionRef = useRef<string | null>(null);

  // v24 (app fechou com aviso de bug no A06): conversa longa sem
  // limite estoura a memória do WebView. Mantém as últimas 60.
  useEffect(() => {
    if (messages.length > 60) setMessages((prev) => prev.slice(-60));
  }, [messages.length]);

  useEffect(() => {
    let active = true;
    loadMagnata({ data: { month } })
      .then((data) => {
        if (!active) return;
        setMessages(data.history.slice(-60));
        setTreatment(data.treatment);
        window.localStorage.setItem("magnata-treatment", data.treatment);
        setAlert(null);
        alertRef.current = null;
      })
      .catch(() => {
        /* Sem mensagem técnica/vermelha para o cliente: conversa segue. */
      });
    return () => {
      active = false;
      callRef.current = false;
      window.clearTimeout(watchdogRef.current);
      window.clearTimeout(silenceTimerRef.current);
      try {
        recognitionRef.current?.stop();
      } catch {
        /* já parado */
      }
      audioRef.current?.pause();
    };
    // Histórico é da conta, não do mês: carrega uma vez ao abrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, proposal, busy]);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const speakSeqRef = useRef(0);

  /** Falha de voz nunca é silenciosa: aviso curto e honesto, 1x por sessão. */
  const noteVoiceFailure = useCallback((content: string) => {
    if (voiceFailureNotedRef.current) return;
    voiceFailureNotedRef.current = true;
    setMessages((prev) => [
      ...prev,
      {
        id: `voice-fail-${Date.now()}`,
        role: "assistant",
        content,
        attachmentName: null,
        createdAt: new Date().toISOString(),
      },
    ]);
  }, []);

  /** Toca um áudio pronto a 1,2x; avisa se falhar em vez de calar. */
  const playAudio = useCallback(
    (src: string, after?: () => void, onFailure?: () => void, rate = MAGNATA_VOICE_RATE) => {
      const seq = ++speakSeqRef.current;
      const audio = new Audio(src);
      // Voz aprovada a ~1,2x: Edge já nasce acelerada (rate 1);
      // reserva Orpheus toca a 1,2x (Paulo, 28/12 15:23).
      audio.playbackRate = rate;
      (audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
      audioRef.current = audio;
      let done = false;
      // Trava de segurança (v19: "responde por uns instantes e
      // para"): se o WebView não disparar o fim do áudio, a escuta
      // retoma mesmo assim em vez de a conversa morrer calada.
      const safety = window.setTimeout(() => finish(true), 45_000);
      const finish = (ok: boolean) => {
        if (done || seq !== speakSeqRef.current) return;
        done = true;
        window.clearTimeout(safety);
        setSpeaking(false);
        if (!ok) onFailure?.();
        after?.();
      };
      audio.onloadedmetadata = () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          window.clearTimeout(safety);
          window.setTimeout(
            () => finish(true),
            Math.min(45_000, (audio.duration / Math.max(rate, 0.5)) * 1000 + 3_000),
          );
        }
      };
      audio.onplay = () => setSpeaking(true);
      audio.onended = () => finish(true);
      audio.onerror = () => finish(false);
      void audio.play().catch(() => finish(false));
    },
    [],
  );

  /**
   * Resposta falada: voz grave gerada no servidor em pedaços WAV
   * (limite do modelo), tocados em sequência a 1,2x. Se a voz falhar,
   * avisa na tela que a resposta ficou escrita e a ligação continua —
   * nunca a voz robótica/feminina do navegador, nunca silêncio fingido.
   */
  const speak = useCallback(
    (text: string, after?: () => void) => {
      const voiceEnabled =
        voiceOn || window.localStorage.getItem("magnata-voice") === "on";
      if (!voiceEnabled || modeRef.current === "texto") {
        after?.();
        return;
      }
      const fail = () => {
        // Voz reserva do Android no APK antes de desistir de falar.
        if (isNativeApp()) {
          // Reserva nunca entra calada (Paulo, 29/12/2026: voz de
          // mulher robótica sem aviso): avisa 1x, por escrito.
          noteVoiceFailure(
            `Minha voz principal falhou agora, ${treatmentRef.current}. Vou responder com a voz reserva do aparelho, grave, até ela voltar.`,
          );
          setSpeaking(true);
          void magnataNative
            .speakText({ text: cleanTtsText(text) })
            .then(() => {
              setSpeaking(false);
              after?.();
            })
            .catch(() => {
              setSpeaking(false);
              noteVoiceFailure(
                `Não consegui falar agora, ${treatmentRef.current}. Minha resposta ficou escrita aqui na tela.`,
              );
              after?.();
            });
          return;
        }
        noteVoiceFailure(
          `Não consegui falar agora, ${treatmentRef.current}. Minha resposta ficou escrita aqui na tela.`,
        );
        after?.();
      };
      Promise.race([
        magnataSpeak({ data: { text } }),
        new Promise<never>((_, reject) =>
          window.setTimeout(() => reject(new Error("voz-tempo-esgotado")), 25_000),
        ),
      ])
        .then((result) => {
          if (result.voiceFailed || result.audiosBase64.length === 0) {
            noteDiag({ error: `voz: ${result.voiceError ?? "sem áudio"}` });
            fail();
            return;
          }
          if (result.voiceFallback) {
            // Reserva nunca entra calada: avisa 1x e segue falando.
            noteVoiceFailure(
              `Minha voz principal falhou agora, ${treatmentRef.current}. Vou responder com a voz reserva até ela voltar.`,
            );
            noteDiag({ error: `voz reserva (principal: ${result.voiceError ?? "falhou"})` });
          }
          let chunkFailed = false;
          const playChunk = (index: number) => {
            if (chunkFailed) return;
            if (index >= result.audiosBase64.length) {
              after?.();
              return;
            }
            playAudio(
              `data:${result.mimeType};base64,${result.audiosBase64[index]}`,
              () => playChunk(index + 1),
              () => {
                // Áudio gerado mas não tocou (autoplay/formato no
                // WebView): reserva do aparelho fala, nunca só texto.
                chunkFailed = true;
                noteDiag({ error: "voz: áudio não tocou no aparelho" });
                fail();
              },
              result.voiceRate ?? MAGNATA_VOICE_RATE,
            );
          };
          playChunk(0);
        })
        .catch(fail);
    },
    [voiceOn, playAudio, noteVoiceFailure, noteDiag],
  );

  const stopListening = useCallback(() => {
    window.clearTimeout(watchdogRef.current);
    window.clearTimeout(silenceTimerRef.current);
    recognitionActiveRef.current = false;
    try {
      recognitionRef.current?.stop();
    } catch {
      /* já parado */
    }
    if (isNativeApp()) void magnataNative.stopListening().catch(() => undefined);
    setListening(false);
  }, []);

  /**
   * Decisão da escuta (web ou nativa, mesma regra): acumula, espera
   * concluir, envia uma vez. Erro de escuta NÃO derruba a ligação:
   * avisa uma vez, curto, e tocar no MAGNATA tenta de novo — no A06
   * o erro desligava a chamada sozinho (29/12/2026).
   */
  const applyListeningEvent = useCallback(
    (event: Parameters<typeof nextListeningAction>[1], stopCurrent: () => void) => {
      const session = listeningSessionRef.current;
      const { state, action } = nextListeningAction(session, event);
      listeningSessionRef.current = state;
      if (event.type === "interim" || event.type === "final") {
        window.clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = window.setTimeout(() => {
          applyListeningEventRef.current({ type: "silence", at: Date.now() }, stopCurrent);
        }, LISTENING_SILENCE_MS + 50);
      }
      if (action.type === "send") {
        window.clearTimeout(silenceTimerRef.current);
        window.clearTimeout(watchdogRef.current);
        recognitionActiveRef.current = false;
        stopCurrent();
        setListening(false);
        // O que ele ouviu fica visível para conferir (v16).
        setHeard(action.transcript);
        noteDiag({ heard: action.transcript });
        void sendRef.current(action.transcript);
      } else if (action.type === "restart") {
        // Diagnóstico nunca fica calado (v20): silêncio/erro mostra
        // o estado e o erro exato, em vez de parecer que não escuta.
        noteDiag({
          action: lastListenErrorRef.current
            ? `escuta falhou (${lastListenErrorRef.current}), ouvindo de novo`
            : "silêncio, ouvindo de novo",
          error: lastListenErrorRef.current ?? "",
        });
        if (callRef.current && modeRef.current === "voz" && !busyRef.current)
          window.setTimeout(() => startListeningRef.current(), 400);
      } else if (action.type === "ask-touch") {
        window.clearTimeout(silenceTimerRef.current);
        // Ligação continua de pé; só a escuta pausa até o toque.
        setListening(false);
        setHeard("");
        listeningSessionRef.current = freshListeningState();
        if (micDeniedRef.current && micDeniedNotedRef.current) return;
        if (micDeniedRef.current) micDeniedNotedRef.current = true;
        setMessages((prev) => [
          ...prev,
          {
            id: `voice-${Date.now()}`,
            role: "assistant",
            content: micDeniedRef.current
              ? isNativeApp()
                ? `O microfone está negado para o FinanceLab, ${treatmentRef.current}. Toque em mim que eu peço a permissão na hora.`
                : `O microfone está negado para esta página, ${treatmentRef.current}. Libere o microfone nas permissões do navegador e volte aqui, que eu retomo a ligação sozinho.`
              : `Não consegui ouvir agora, ${treatmentRef.current}${lastListenErrorRef.current ? ` (erro ${lastListenErrorRef.current})` : ""}. Toque em mim para tentar de novo, ou fale pela caixinha de texto.`,
            attachmentName: null,
            createdAt: new Date().toISOString(),
          },
        ]);
      }
    },
    [noteDiag],
  );
  const applyListeningEventRef = useRef(applyListeningEvent);
  applyListeningEventRef.current = applyListeningEvent;

  const startListening = useCallback(() => {
    if (!callRef.current || modeRef.current === "texto" || busyRef.current) return;
    if (recognitionActiveRef.current) return;
    // Fala anterior já enviada: sessão nova para a próxima.
    if (listeningSessionRef.current.sent)
      listeningSessionRef.current = freshListeningState();
    if (isNativeApp()) {
      startNativeListeningRef.current();
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    if (!Recognition) {
      callRef.current = false;
      setCallActive(false);
      setMessages((prev) => [
        ...prev,
        {
          id: `voice-${Date.now()}`,
          role: "assistant",
          content: `Este navegador não oferece reconhecimento de voz, ${treatmentRef.current}. A conversa por texto funciona na caixinha abaixo.`,
          attachmentName: null,
          createdAt: new Date().toISOString(),
        },
      ]);
      return;
    }
    const recognition = new Recognition();
    recognition.lang = "pt-BR";
    recognition.interimResults = true;
    recognition.continuous = true;
    // Escuta sem interromper (Paulo, 28/12/2026): acumula tudo e só
    // envia após pausa clara de silêncio; reinício por pausa curta
    // preserva o já ouvido (baseHeard + trecho novo).
    const baseHeard = listeningSessionRef.current.heard.trim();
    const apply = (event: Parameters<typeof nextListeningAction>[1]) =>
      applyListeningEventRef.current(event, () => {
        try {
          recognitionRef.current?.stop();
        } catch {
          /* já parado */
        }
      });
    const scheduleSilenceCheck = () => {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = window.setTimeout(() => {
        apply({ type: "silence", at: Date.now() });
      }, LISTENING_SILENCE_MS + 50);
    };
    recognition.onstart = () => {
      micDeniedRef.current = false;
      recognitionActiveRef.current = true;
      setListening(true);
      window.clearTimeout(watchdogRef.current);
      // Sem fala nenhuma, encerra para contar ciclo (não fica "ouvindo"
      // parado para sempre); com fala, quem decide é a pausa de silêncio.
      watchdogRef.current = window.setTimeout(() => {
        if (!listeningSessionRef.current.heard.trim()) {
          try { recognition.stop(); } catch { /* já parado */ }
        }
      }, 10_000);
      if (listeningSessionRef.current.heard.trim()) scheduleSilenceCheck();
    };
    recognition.onend = () => {
      recognitionActiveRef.current = false;
      setListening(false);
      window.clearTimeout(watchdogRef.current);
      apply({ type: "end", at: Date.now() });
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    recognition.onresult = (event: any) => {
      let segment = "";
      let isFinal = false;
      for (const result of event.results ?? []) {
        segment += result?.[0]?.transcript ?? "";
        if (result?.isFinal) isFinal = true;
      }
      segment = segment.trim();
      if (!segment) return;
      const transcript =
        baseHeard && !segment.startsWith(baseHeard) ? `${baseHeard} ${segment}` : segment;
      setHeard(transcript);
      apply(
        isFinal
          ? { type: "final", transcript, at: Date.now() }
          : { type: "interim", transcript, at: Date.now() },
      );
      scheduleSilenceCheck();
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    recognition.onerror = (event: any) => {
      if (event?.error === "not-allowed" || event?.error === "service-not-allowed") {
        micDeniedRef.current = true;
        recognitionActiveRef.current = false;
        setListening(false);
        apply({ type: "error", error: event.error, at: Date.now() });
      }
      // no-speech/aborted: o onend decide (reinicia preservando ou ciclo).
    };
    recognitionRef.current = recognition;
    recognitionActiveRef.current = true;
    try {
      recognition.start();
    } catch {
      recognitionActiveRef.current = false;
      setListening(false);
      apply({ type: "end", at: Date.now() });
    }
  }, []);
  /**
   * Escuta nativa dentro do APK (SpeechRecognizer do Android): a
   * escuta web no WebView recebia "not-allowed" mesmo com microfone
   * aceito e desligava a ligação (A06, 29/12/2026). Mesma sessão,
   * mesma espera, mesma ordem executada no painel.
   */
  const startNativeListening = useCallback(() => {
    if (!callRef.current || modeRef.current === "texto" || busyRef.current) return;
    if (recognitionActiveRef.current) return;
    nativeBaseHeardRef.current = listeningSessionRef.current.heard.trim();
    const stopCurrent = () => {
      void magnataNative.stopListening().catch(() => undefined);
    };
    const apply = (event: Parameters<typeof nextListeningAction>[1]) =>
      applyListeningEventRef.current(event, stopCurrent);
    const merge = (segment: string) => {
      const baseHeard = nativeBaseHeardRef.current;
      return baseHeard && !segment.startsWith(baseHeard)
        ? `${baseHeard} ${segment}`
        : segment;
    };
    if (!nativeListenerRef.current) {
      nativeListenerRef.current = true;
      void magnataNative
        .addListener("magnataSpeech", (event) => {
          if (event.source) {
            // Fonte de microfone em uso (v21): se uma rota vinha
            // muda, o diagnóstico mostra qual funcionou.
            window.localStorage.setItem("magnata-mic-source", event.source);
            noteDiag({ source: event.source });
          }
          if (event.type === "start") {
            micDeniedRef.current = false;
            recognitionActiveRef.current = true;
            setListening(true);
            return;
          }
          if (event.type === "partial" && event.transcript) {
            const transcript = merge(event.transcript.trim());
            setHeard(transcript);
            apply({ type: "interim", transcript, at: Date.now() });
            return;
          }
          if (event.type === "final" && event.transcript) {
            recognitionActiveRef.current = false;
            setListening(false);
            const transcript = merge(event.transcript.trim());
            setHeard(transcript);
            // O reconhecedor nativo já esperou o silêncio de
            // conclusão (2s): envia sem segurar outra espera.
            apply({ type: "final", transcript, at: Date.now() });
            apply({ type: "silence", at: Date.now() + LISTENING_SILENCE_MS + 1 });
            return;
          }
          if (event.type === "audio" && event.audioBase64) {
            recognitionActiveRef.current = false;
            setListening(false);
            window.clearTimeout(watchdogRef.current);
            noteDiag({ action: "transcrevendo o que ouvi…", error: "" });
            // Servidor transcreve a fala gravada no app.
            void Promise.race([
              magnataTranscribe({ data: { audioBase64: event.audioBase64 } }),
              new Promise<never>((_, reject) =>
                window.setTimeout(() => reject(new Error("transcricao-tempo-esgotado")), 30_000),
              ),
            ])
              .then((heard) => {
                if (heard.error) {
                  lastListenErrorRef.current = heard.error;
                  noteDiag({ error: heard.error, action: "escuta falhou, tentando de novo" });
                  apply({ type: "error", error: heard.error, at: Date.now() });
                  return;
                }
                lastListenErrorRef.current = null;
                window.localStorage.removeItem("magnata-last-listen-error");
                lowConfidenceRef.current = Boolean(heard.lowConfidence);
                const transcript = merge(heard.transcript.trim());
                if (!transcript) {
                  apply({ type: "end", at: Date.now() });
                  return;
                }
                setHeard(transcript);
                apply({ type: "final", transcript, at: Date.now() });
                apply({ type: "silence", at: Date.now() + LISTENING_SILENCE_MS + 1 });
              })
              .catch(() => {
                lastListenErrorRef.current = "transcricao-rede";
                noteDiag({ error: "transcricao-rede", action: "escuta falhou, tentando de novo" });
                apply({ type: "error", error: "transcricao-rede", at: Date.now() });
              });
            return;
          }
          if (event.type === "error") {
            recognitionActiveRef.current = false;
            setListening(false);
            window.clearTimeout(watchdogRef.current);
            lastListenErrorRef.current = event.error ?? "desconhecido";
            noteDiag({ error: lastListenErrorRef.current });
            window.localStorage.setItem("magnata-last-listen-error", lastListenErrorRef.current);
            if (event.error === "not-allowed" || event.error === "service-not-allowed") {
              micDeniedRef.current = true;
            }
            // Erro exato aparece na tela; ligação não cai.
            apply({ type: "error", error: event.error ?? "desconhecido", at: Date.now() });
            return;
          }
          if (event.type === "end") {
            recognitionActiveRef.current = false;
            setListening(false);
            window.clearTimeout(watchdogRef.current);
            if (!listeningSessionRef.current.sent) apply({ type: "end", at: Date.now() });
          }
        })
        .catch(() => {
          nativeListenerRef.current = false;
        });
    }
    recognitionActiveRef.current = true;
    setListening(true);
    noteDiag({ action: "ouvindo…", error: "" });
    window.clearTimeout(watchdogRef.current);
    watchdogRef.current = window.setTimeout(() => {
      if (!listeningSessionRef.current.heard.trim() && recognitionActiveRef.current) {
        recognitionActiveRef.current = false;
        setListening(false);
        lastListenErrorRef.current = "escuta-sem-resposta";
        noteDiag({ action: "escuta sem resposta, reiniciando", error: "escuta-sem-resposta" });
        stopCurrent();
        apply({ type: "end", at: Date.now() });
      }
    }, 16_000);
    void magnataNative.startListening().catch((error: unknown) => {
      recognitionActiveRef.current = false;
      setListening(false);
      lastListenErrorRef.current =
        error instanceof Error ? error.message : "startListening-falhou";
      noteDiag({ action: "escuta não ligou, tentando de novo", error: lastListenErrorRef.current });
      apply({ type: "end", at: Date.now() });
    });
  }, []);
  const startNativeListeningRef = useRef(startNativeListening);
  startNativeListeningRef.current = startNativeListening;
  const startListeningRef = useRef(startListening);
  startListeningRef.current = startListening;
  const sendRef = useRef<(raw?: string) => Promise<void>>(async () => undefined);

  // Saudação de entrada por voz (Paulo, 28/12/2026): saudou, já está em
  // ligação ouvindo. Se o navegador exigir toque/permissão, o primeiro
  // toque ativa, saúda e entra em ligação — sem quebrar.
  const greetByVoice = useCallback(
    (explicitTouch = false) => {
      const voiceEnabled =
        voiceOn || window.localStorage.getItem("magnata-voice") === "on";
      if (greetedRef.current || modeRef.current === "texto" || !voiceEnabled) return;
      const audio = new Audio(greetingAudioPath(new Date().getHours(), treatmentRef.current));
      audioRef.current = audio;
      const seq = ++speakSeqRef.current;
      let settled = false;
      const fail = () => {
        if (settled || seq !== speakSeqRef.current) return;
        settled = true;
        setSpeaking(false);
        // Sem toque, autoplay bloqueado só espera o primeiro toque.
        // Com toque explícito, falha não é silenciosa: avisa e ouve.
        if (!explicitTouch) return;
        noteVoiceFailure(
          `Não consegui tocar minha saudação agora, ${treatmentRef.current}. Pode falar comigo, estou ouvindo.`,
        );
        greetedRef.current = true;
        setGreeted(true);
        setCallIntent(true);
        callRef.current = true;
        setCallActive(true);
        listeningSessionRef.current = freshListeningState();
        startListeningRef.current();
      };
      audio.onplay = () => {
        // Só agora saudou de verdade: entra em ligação ouvindo.
        greetedRef.current = true;
        setGreeted(true);
        setCallIntent(true);
        callRef.current = true;
        setCallActive(true);
        setSpeaking(true);
      };
      audio.onended = () => {
        if (seq !== speakSeqRef.current) return;
        settled = true;
        setSpeaking(false);
        listeningSessionRef.current = freshListeningState();
        // v19: nenhum aviso automático depois da saudação (Paulo:
        // dado não solicitado repetido). Só responde o que ele pedir.
        startListeningRef.current();
      };
      audio.onerror = fail;
      // Abriu, já fala: tenta na hora (arquivo dentro do app, sem servidor).
      // Se o navegador bloquear autoplay, o primeiro toque toca na hora.
      void audio.play().catch(fail);
    },
    [speak, voiceOn, noteVoiceFailure, setCallIntent],
  );

  useEffect(() => {
    treatmentRef.current = treatment;
  }, [treatment]);

  useEffect(() => {
    // Só tenta sozinho se o navegador já liberou áudio nesta sessão;
    // senão espera o primeiro toque (não queima a saudação em silêncio).
    // Entra já falando: tenta de imediato; se o navegador bloquear o
    // áudio, o primeiro toque no MAGNATA ativa a ligação.
    const timer = window.setTimeout(() => greetByVoice(), 0);
    const onFirstTouch = (event: Event) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest("textarea, input")) return; // caixinha de texto inibe a voz
      greetByVoice(true);
    };
    document.addEventListener("pointerdown", onFirstTouch);
    document.addEventListener("keydown", onFirstTouch);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", onFirstTouch);
      document.removeEventListener("keydown", onFirstTouch);
    };
  }, [greetByVoice]);

  // Voltou ao app/aba com a ligação ligada: retoma sozinho, sem
  // toque e sem repetir a saudação (Paulo, 28/12/2026 19:29). Voz
  // desligada de propósito ou modo texto: não religa por cima.
  useEffect(() => {
    const resume = () => {
      if (document.visibilityState !== "visible") return;
      const decision = resumeCallDecision({
        voiceOn: window.localStorage.getItem("magnata-voice") !== "off",
        mode: modeRef.current,
        callIntent: callIntentRef.current,
        greeted: greetedRef.current,
        busy: busyRef.current,
        alreadyListening: recognitionActiveRef.current,
      });
      if (decision === "none") return;
      if (decision === "greet") {
        greetByVoice(true);
        return;
      }
      callRef.current = true;
      setCallActive(true);
      listeningSessionRef.current = {
        ...freshListeningState(),
        heard: listeningSessionRef.current.heard,
      };
      startListeningRef.current();
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    window.addEventListener("pageshow", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
    };
  }, [greetByVoice]);


  function stopSpeaking() {
    speakSeqRef.current += 1;
    audioRef.current?.pause();
    setSpeaking(false);
  }

  /** Grava no histórico (servidor) e na tela; falha de histórico não apaga o fato. */
  async function appendHistory(role: "user" | "assistant", content: string) {
    // v23 (Paulo: mandou lançar 400 e ele nem respondeu): a resposta
    // aparece e fala JÁ; salvar no servidor é segundo plano. Servidor
    // lento/fora nunca pode segurar a resposta nem travar o busy.
    setMessages((prev) => [
      ...prev,
      {
        id: `note-${Date.now()}-${role}`,
        role,
        content,
        attachmentName: null,
        createdAt: new Date().toISOString(),
      },
    ]);
    void recordMagnataNote({ data: { content, role } }).catch(() => undefined);
  }

  function showUserMessage(content: string) {
    setMessages((prev) => [
      ...prev,
      {
        id: `tmp-${Date.now()}-${Math.random()}`,
        role: "user",
        content,
        attachmentName: null,
        createdAt: new Date().toISOString(),
      },
    ]);
    setInput("");
    void recordMagnataNote({ data: { content, role: "user" } }).catch(() => undefined);
  }

  async function finishLaunchNote(note: string) {
    await appendHistory("assistant", note);
    busyRef.current = false;
    setBusy(false);
    speak(note, () => startListeningRef.current());
  }

  /**
   * Grava de verdade pelo mesmo caminho do formulário, no mês
   * exibido, e só então anuncia "lançado" com a sobra nova real.
   * Ordem explícita grava DIRETO, sem pedir confirmação (Paulo,
   * 28/12/2026). Sincronização que falhar/demorar é dita com
   * honestidade: lançamento local fica, pendente aparece.
   */
  async function recordLaunch(proposalToRecord: LaunchProposal, userMessage?: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    stopListening();
    setProposal(null);
    clarificationRef.current = null;
    if (userMessage) showUserMessage(userMessage);
    const draft = {
      kind: proposalToRecord.kind,
      amountCents: proposalToRecord.amountCents,
      categoryId: proposalToRecord.categoryId,
      note: proposalToRecord.note,
      date: defaultDateForMonth(month),
    };
    let recorded: ReturnType<typeof onConfirmLaunch>;
    try {
      recorded = onConfirmLaunch(draft);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "erro desconhecido";
      noteDiag({ command: "lançamento", action: "não executou", error: reason });
      await finishLaunchNote(
        `Não consegui lançar agora, ${treatmentRef.current}. Motivo: ${reason}. Nada foi gravado.`,
      );
      return;
    }
    const { id, balanceCents: newBalance, synced } = recorded;
    lastActionRef.current = `lançou ${proposalToRecord.kind === "income" ? "entrada" : "saída"} de ${formatBRL(proposalToRecord.amountCents)} em ${proposalToRecord.note}`;
    noteDiag({ command: lastActionRef.current, action: "lançamento gravado no painel", error: "" });
    lastLaunchRef.current = { id, proposal: proposalToRecord, draft };
    const syncResult = await Promise.race([
      synced,
      new Promise<false>((resolve) => window.setTimeout(() => resolve(false), 8_000)),
    ]);
    await finishLaunchNote(
      launchRecordedReply(proposalToRecord, treatmentRef.current, newBalance, !syncResult),
    );
  }

  /**
   * Meta por ordem direta: grava pelo mesmo caminho do formulário,
   * no mês exibido, e só então anuncia a meta nova com a sobra real
   * (cobre ou quanto falta). Nunca "não tenho capacidade" nem mandar
   * fazer na mão (Paulo, 28/12/2026 19:26). Modo texto: anúncio
   * escrito, voz inibida, como o resto da conversa.
   */
  async function recordGoal(amountCents: number, userMessage: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    stopListening();
    goalClarificationRef.current = false;
    setAttachment(null);
    showUserMessage(userMessage);
    let goalResult: ReturnType<typeof onSetGoal>;
    try {
      goalResult = onSetGoal(amountCents);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "erro desconhecido";
      noteDiag({ command: "meta", action: "não executou", error: reason });
      await finishLaunchNote(
        `Não consegui alterar a meta agora, ${treatmentRef.current}. Motivo: ${reason}. Nada foi alterado.`,
      );
      return;
    }
    const { balanceCents: currentBalance, synced } = goalResult;
    lastActionRef.current = `alterou a meta para ${formatBRL(amountCents)}`;
    noteDiag({ command: lastActionRef.current, action: "meta gravada no painel", error: "" });
    const syncResult = await Promise.race([
      synced,
      new Promise<false>((resolve) => window.setTimeout(() => resolve(false), 8_000)),
    ]);
    await finishLaunchNote(
      goalRecordedReply(amountCents, treatmentRef.current, currentBalance, !syncResult),
    );
  }

  /** Ordem de meta sem valor: pergunta uma vez, curto; não altera nada. */
  async function askGoalClarification(userMessage: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    stopListening();
    goalClarificationRef.current = true;
    setAttachment(null);
    showUserMessage(userMessage);
    await finishLaunchNote(goalClarificationReply(treatmentRef.current));
  }

  /** Confirmação da proposta de imagem/comprovante: toque ou "confirma". */
  async function confirmProposal(confirmMessage?: string) {
    const pending = proposalRef.current;
    if (!pending) return;
    await recordLaunch(pending, confirmMessage);
  }

  /** Pergunta única por falta de valor/tipo; não grava nada ainda. */
  async function askLaunchClarification(
    pending: LaunchClarification,
    userMessage: string,
  ) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    stopListening();
    clarificationRef.current = pending;
    showUserMessage(userMessage);
    await finishLaunchNote(launchClarificationReply(pending, treatmentRef.current));
  }

  /**
   * "Errou, era entrada" / "desfaz esse lançamento": corrige ou apaga
   * o último lançamento gravado pelo MAGNATA, pelo caminho real do
   * painel, e anuncia a sobra nova. Sem último lançamento nesta
   * sessão, diz com honestidade em vez de fingir correção.
   */
  async function correctLastLaunch(
    correction: NonNullable<ReturnType<typeof parseLaunchCorrection>>,
    userMessage: string,
  ) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    stopListening();
    showUserMessage(userMessage);
    const last = lastLaunchRef.current;
    if (!last) {
      await finishLaunchNote(
        `Não tenho um lançamento meu para corrigir agora, ${treatmentRef.current}. Na lista do painel, toque na lixeira do lançamento errado para excluir, ou no lápis para editar.`,
      );
      return;
    }
    if (correction.action === "undo") {
      const { balanceCents: newBalance, synced } = onRemoveLaunch(last.id, last.draft);
      lastActionRef.current = `desfez o lançamento de ${formatBRL(last.proposal.amountCents)} em ${last.proposal.note}`;
      lastLaunchRef.current = null;
      const syncResult = await Promise.race([
        synced,
        new Promise<false>((resolve) => window.setTimeout(() => resolve(false), 8_000)),
      ]);
      await finishLaunchNote(
        launchUndoneReply(last.proposal, treatmentRef.current, newBalance, !syncResult),
      );
      return;
    }
    if (correction.kind === last.proposal.kind) {
      await finishLaunchNote(
        `Esse lançamento já está como ${correction.kind === "income" ? "entrada" : "saída"}, ${treatmentRef.current}. Não mudei nada.`,
      );
      return;
    }
    const corrected: LaunchProposal = {
      ...last.proposal,
      kind: correction.kind,
      categoryId: correction.kind === "income" ? "outros-entrada" : "outros-saida",
      note:
        last.proposal.note === "Entrada" || last.proposal.note === "Gasto"
          ? correction.kind === "income"
            ? "Entrada"
            : "Gasto"
          : last.proposal.note,
    };
    const draft = { ...last.draft, kind: corrected.kind, categoryId: corrected.categoryId, note: corrected.note };
    const { balanceCents: newBalance, synced } = onUpdateLaunch(last.id, draft, last.draft);
    lastActionRef.current = `corrigiu o lançamento para ${corrected.kind === "income" ? "entrada" : "saída"} de ${formatBRL(corrected.amountCents)}`;
    lastLaunchRef.current = { id: last.id, proposal: corrected, draft };
    const syncResult = await Promise.race([
      synced,
      new Promise<false>((resolve) => window.setTimeout(() => resolve(false), 8_000)),
    ]);
    await finishLaunchNote(
      launchCorrectedReply(corrected, treatmentRef.current, newBalance, !syncResult),
    );
  }

  /** Cancelamento falado/digitado ou no botão: nada é lançado. */
  async function cancelProposal(cancelMessage?: string) {
    if (!proposalRef.current || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    stopListening();
    setProposal(null);
    if (cancelMessage) {
      setMessages((prev) => [
        ...prev,
        {
          id: `tmp-${Date.now()}`,
          role: "user",
          content: cancelMessage,
          attachmentName: null,
          createdAt: new Date().toISOString(),
        },
      ]);
      setInput("");
      void recordMagnataNote({ data: { content: cancelMessage, role: "user" } }).catch(() => undefined);
    }
    const note = launchCancelledReply(treatmentRef.current);
    await appendHistory("assistant", note);
    busyRef.current = false;
    setBusy(false);
    speak(note, () => startListeningRef.current());
  }

  async function send(raw?: string) {
    let message = correctTranscript((raw ?? input).trim());
    if (!message && !attachment) return;
    if (busyRef.current) {
      // Ouvido nunca some calado (v23): mostra o que ouviu e o estado.
      noteDiag({ heard: message, command: "aguardando", action: "processando a ordem anterior", error: "" });
      if (message) showUserMessage(message);
      return;
    }
    setDiag((prev) => ({ heard: message, command: "processando…", action: "aguardando", error: "", source: prev.source }));
    // Confirmação de escuta duvidosa (v16): "sim" executa a ordem
    // ouvida; "não" não executa nada. Ordem nova substitui a pendente.
    if (pendingConfirmRef.current && !attachment) {
      const decision = launchDecision(message);
      const pending = pendingConfirmRef.current;
      pendingConfirmRef.current = null;
      if (decision === "confirm") {
        message = pending;
        lowConfidenceRef.current = false;
      } else if (decision === "cancel") {
        busyRef.current = true;
        setBusy(true);
        stopListening();
        showUserMessage(message);
        noteDiag({ command: "confirmação negada", action: "nada executado", error: "" });
        await finishLaunchNote(
          `Certo, ${treatmentRef.current}, não executei nada. Repete a ordem, por favor.`,
        );
        return;
      }
    }
    // Escuta duvidosa com cara de ordem: confirma antes de executar,
    // para comando ouvido errado não virar ação errada (v16).
    const heardLowConfidence = lowConfidenceRef.current;
    lowConfidenceRef.current = false;
    if (
      heardLowConfidence &&
      message &&
      !attachment &&
      (parseLaunchIntent(message) ||
        parseGoalCommand(message) ||
        parseFiadoCommand(message) ||
        parsePanelCommand(message) ||
        parsePhoneCommand(message) ||
        looksLikeUnclearCommand(message))
    ) {
      busyRef.current = true;
      setBusy(true);
      stopListening();
      pendingConfirmRef.current = message;
      showUserMessage(message);
      noteDiag({ heard: message, command: "escuta duvidosa", action: "aguardando confirmação", error: "" });
      await finishLaunchNote(lowConfidenceReply(message, treatmentRef.current));
      return;
    }
    // Resposta da hora do despertador (v19): "sete", "para as sete",
    // "sete e meia" criam o alarme de verdade; "cancela" desiste.
    if (alarmPendingRef.current && message && !attachment) {
      if (launchDecision(message) === "cancel") {
        alarmPendingRef.current = false;
        busyRef.current = true;
        setBusy(true);
        stopListening();
        showUserMessage(message);
        noteDiag({ command: "ligar o despertador", action: "cancelado", error: "" });
        await finishLaunchNote(`Certo, ${treatmentRef.current}, não liguei o despertador.`);
        return;
      }
      const alarmTime = parseAlarmAnswer(message);
      if (alarmTime) {
        alarmPendingRef.current = false;
        message = `liga o despertador para ${alarmTime.hour}:${String(alarmTime.minute).padStart(2, "0")}`;
      } else if (!parsePhoneCommand(message)) {
        // Não era hora nem ordem nova: pergunta de novo, curto.
        busyRef.current = true;
        setBusy(true);
        stopListening();
        showUserMessage(message);
        noteDiag({ command: "ligar o despertador", action: "hora não entendida", error: message });
        await finishLaunchNote(
          `Não entendi a hora, ${treatmentRef.current}. Para que horas eu ligo o despertador?`,
        );
        return;
      } else {
        alarmPendingRef.current = false;
      }
    }
    // Ligação de verdade: com proposta pendente, "confirma"/"cancela"
    // falado ou digitado executa aqui no painel — não vai ao cérebro
    // (que antes respondia dizendo que lançou, sem gravar nada).
    if (proposalRef.current && !attachment) {
      const decision = launchDecision(message);
      if (decision === "confirm") {
        await confirmProposal(message);
        return;
      }
      if (decision === "cancel") {
        await cancelProposal(message);
        return;
      }
    }
    if (message) {
      // Meta por ordem direta (voz ou texto, mesmo com print anexado):
      // executa aqui no painel, nunca vai ao cérebro dizer que não pode.
      if (goalClarificationRef.current && !parseGoalCommand(message)) {
        if (launchDecision(message) === "cancel") {
          goalClarificationRef.current = false;
          busyRef.current = true;
          setBusy(true);
          stopListening();
          setAttachment(null);
          showUserMessage(message);
          await finishLaunchNote(
            `Cancelado, ${treatmentRef.current}. Não alterei a meta.`,
          );
          return;
        }
        const amountCents = completeGoalClarification(message);
        if (amountCents !== null) {
          await recordGoal(amountCents, message);
          return;
        }
        goalClarificationRef.current = false;
      }
      const goalCommand = parseGoalCommand(message);
      if (goalCommand) {
        await recordGoal(goalCommand.amountCents, message);
        return;
      }
      if (parseGoalClarification(message)) {
        await askGoalClarification(message);
        return;
      }
    }
    if (!attachment && message) {
      // Comando de painel (abrir QR Code, loja, caderneta, novo
      // lançamento): executa na tela de verdade, nunca vai ao
      // cérebro só falar que abriu (Paulo, 29/12/2026).
      const panelCommand = parsePanelCommand(message);
      if (panelCommand) {
        busyRef.current = true;
        setBusy(true);
        stopListening();
        showUserMessage(message);
        const eventName =
          panelCommand.type === "open-qr"
            ? "magnata:open-qr"
            : panelCommand.type === "close-qr"
              ? "magnata:close-qr"
            : panelCommand.type === "new-launch"
              ? "magnata:new-launch"
              : panelCommand.type === "show-panel"
                ? "magnata:show-panel"
                : "magnata:show-loja";
        window.dispatchEvent(new CustomEvent(eventName));
        lastActionRef.current = panelCommandReply(panelCommand, treatmentRef.current);
        noteDiag({ command: panelCommandReply(panelCommand, treatmentRef.current), action: "comando de painel executado", error: "" });
        await finishLaunchNote(panelCommandReply(panelCommand, treatmentRef.current));
        return;
      }
      // Controle do celular (v16): dentro do app também executa —
      // antes só o rosto flutuante controlava e aqui a ordem caía
      // no cérebro, que só falava. Executa no aparelho e confirma
      // com o resultado real ou o motivo exato da falha.
      const phoneCommand = parsePhoneCommand(message);
      if (phoneCommand) {
        busyRef.current = true;
        setBusy(true);
        stopListening();
        showUserMessage(message);
        if (phoneCommand.type === "alarme-sem-hora") {
          alarmPendingRef.current = true;
          noteDiag({ command: phoneCommandLabel(phoneCommand), action: "perguntou a hora", error: "" });
          await finishLaunchNote(`Para que horas eu ligo o despertador, ${treatmentRef.current}?`);
          return;
        }
        noteDiag({ command: phoneCommandLabel(phoneCommand), action: "executando no celular…", error: "" });
        if (!isNativeApp()) {
          const note = `Entendi a ordem, ${treatmentRef.current}: ${phoneCommandLabel(phoneCommand)}. Isso eu executo no aplicativo instalado, com as permissões aceitas; aqui na web eu não consigo controlar o celular e não vou fingir que executei.`;
          noteDiag({ action: "não executado (web)", error: "controle do celular só no APK" });
          await finishLaunchNote(note);
          return;
        }
        try {
          const result = await Promise.race([
            magnataNative.runPhoneCommand({
              command: phoneCommandCode(phoneCommand),
            }),
            new Promise<never>((_, reject) =>
              window.setTimeout(() => reject(new Error("celular-tempo-esgotado")), 15_000),
            ),
          ]);
          lastActionRef.current = result.reply;
          noteDiag({
            action: result.done ? result.reply : "não executou",
            error: result.done ? "" : result.error || result.reply,
          });
          await finishLaunchNote(result.reply);
        } catch (error) {
          const reason = error instanceof Error ? error.message : "erro desconhecido";
          noteDiag({ action: "não executou", error: reason });
          await finishLaunchNote(
            `Não consegui ${phoneCommandLabel(phoneCommand)} agora, ${treatmentRef.current}. Motivo: ${reason}. Nada foi fingido.`,
          );
        }
        return;
      }
      // Caderneta de fiado por voz: grava de verdade e confirma
      // falando, sem só conversar (Paulo, 29/12/2026).
      const fiado = parseFiadoCommand(message);
      if (fiado) {
        busyRef.current = true;
        setBusy(true);
        stopListening();
        showUserMessage(message);
        try {
          await addReceivable({
            data: {
              debtorName: fiado.debtorName,
              amountCents: fiado.amountCents,
              description: "",
              kind: fiado.kind,
              date: todayISO(),
            },
          });
          lastActionRef.current = fiadoRecordedReply(fiado, treatmentRef.current);
          noteDiag({ command: lastActionRef.current, action: "fiado gravado na caderneta", error: "" });
          window.dispatchEvent(new CustomEvent("magnata:show-loja"));
          await finishLaunchNote(fiadoRecordedReply(fiado, treatmentRef.current));
        } catch {
          await finishLaunchNote(
            `Não consegui anotar na caderneta agora, ${treatmentRef.current}. Nada foi gravado; repete a ordem que eu tento de novo.`,
          );
        }
        return;
      }
      // Correção/desfazer do último lançamento gravado.
      const correction = parseLaunchCorrection(message);
      if (correction && !proposalRef.current) {
        await correctLastLaunch(correction, message);
        return;
      }
      // Resposta à pergunta única (valor ou tipo que faltava).
      if (clarificationRef.current) {
        if (launchDecision(message) === "cancel") {
          clarificationRef.current = null;
          busyRef.current = true;
          setBusy(true);
          stopListening();
          showUserMessage(message);
          await finishLaunchNote(launchCancelledReply(treatmentRef.current));
          return;
        }
        const completed = completeLaunchClarification(clarificationRef.current, message);
        if (completed.proposal) {
          await recordLaunch(completed.proposal, message);
          return;
        }
        // Ainda falta o outro dado: pergunta só ele, uma vez.
        if (
          completed.pending.kind !== clarificationRef.current.kind ||
          completed.pending.amountCents !== clarificationRef.current.amountCents
        ) {
          await askLaunchClarification(completed.pending, message);
          return;
        }
        clarificationRef.current = null;
      }
      // Ordem explícita com tipo e valor: grava direto, sem questionar.
      const direct = parseLaunchIntent(message);
      if (direct?.direct) {
        await recordLaunch(direct, message);
        return;
      }
      // Falta valor ou tipo de verdade: pergunta uma vez, curto.
      const clarification = parseLaunchClarification(message);
      if (clarification) {
        await askLaunchClarification(clarification, message);
        return;
      }
    }
    // Parece ordem, mas não entendi: repete o que ouviu e pede a
    // ordem curta — nunca delírio do cérebro nem ação errada (v16).
    if (!attachment && message && looksLikeUnclearCommand(message)) {
      busyRef.current = true;
      setBusy(true);
      stopListening();
      showUserMessage(message);
      noteDiag({ heard: message, command: "ordem não entendida", action: "nada executado", error: "" });
      await finishLaunchNote(unclearCommandReply(message, treatmentRef.current));
      return;
    }
    busyRef.current = true;
    setBusy(true);
    stopListening();
    noteDiag({ heard: message, command: "conversa (sem comando)", action: "nada executado", error: "" });
    // A proposta pendente NÃO expira ao enviar outra mensagem: só sai
    // com confirmação, cancelamento ou proposta nova no lugar.
    const optimistic: MagnataMessage = {
      id: `tmp-${Date.now()}`,
      role: "user",
      content: message || `📎 ${attachment?.name ?? "imagem"}`,
      attachmentName: attachment?.name ?? null,
      createdAt: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimistic]);
    setInput("");
    const sentAttachment = attachment;
    setAttachment(null);
    try {
      const reply = await Promise.race([
        magnataChat({
        data: {
          message,
          month,
          hour: new Date().getHours(),
          screen: screen ?? "orçamento do mês",
          // Tela atual do FinanceLab, fresca a cada mensagem: valores
          // do painel exibido + última ação executada.
          screenContext: {
            screen: screen ?? "orçamento do mês",
            month,
            incomeCents,
            expenseCents,
            balanceCents,
            goalCents,
            transactionCount,
            lastAction: lastActionRef.current,
          },
          attachmentName: sentAttachment?.name,
          attachmentDataUrl: sentAttachment?.dataUrl,
        },
        }),
        new Promise<never>((_, reject) =>
          window.setTimeout(() => reject(new Error("resposta-tempo-esgotado")), 35_000),
        ),
      ]);
      setTreatment(reply.treatment);
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimistic.id),
        reply.userMessage,
        reply.assistantMessage,
      ]);
      // Proposta nova substitui a pendente; sem proposta nova, a
      // pendente continua esperando o "confirma" falado ou o toque.
      if (reply.proposal) setProposal(reply.proposal);
      if (reply.brainError) noteDiag({ error: reply.brainError });
      speak(reply.assistantMessage.content, () => startListeningRef.current());
    } catch {
      // v23: frase com cara de ordem nunca cai na resposta genérica,
      // nem quando o servidor falha — repete o que ouviu, curto.
      const failureReply =
        message && looksLikeUnclearCommand(message)
          ? unclearCommandReply(message, treatmentRef.current)
          : `Não consegui responder agora, ${treatmentRef.current}. Nossa conversa está guardada; tente de novo em instantes.`;
      if (message && looksLikeUnclearCommand(message))
        noteDiag({ heard: message, command: "ordem não entendida", action: "nada executado", error: "" });
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "assistant",
          content: failureReply,
          attachmentName: null,
          createdAt: new Date().toISOString(),
        },
      ]);
      speak(failureReply, () => startListeningRef.current());
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  sendRef.current = send;

  /** Caixinha de texto: inibe a voz (para de ouvir e de falar). */
  function inhibitVoiceForText() {
    setCallIntent(false);
    modeRef.current = "texto";
    setMode("texto");
    callRef.current = false;
    setCallActive(false);
    listeningSessionRef.current = freshListeningState();
    setHeard("");
    stopListening();
    stopSpeaking();
  }

  function startCall() {
    // Tocar no MAGNATA/telefone é pedir conversa por voz: religa a voz
    // mesmo se estava desligada (defeito do A06: toque em silêncio).
    window.localStorage.setItem("magnata-voice", "on");
    setVoiceOn(true);
    setCallIntent(true);
    modeRef.current = "voz";
    setMode("voz");
    listeningSessionRef.current = freshListeningState();
    setHeard("");
    micDeniedNotedRef.current = false;
    if (!greetedRef.current) {
      greetByVoice(true);
      return;
    }
    callRef.current = true;
    setCallActive(true);
    startListeningRef.current();
  }

  function endCall() {
    setCallIntent(false);
    callRef.current = false;
    setCallActive(false);
    listeningSessionRef.current = freshListeningState();
    setHeard("");
    stopListening();
    stopSpeaking();
  }

  async function chooseTreatment(next: Treatment) {
    setTreatment(next);
    window.localStorage.setItem("magnata-treatment", next);
    try {
      await setMagnataTreatment({ data: { treatment: next } });
    } catch {
      /* preferência local mantida; servidor tenta de novo na próxima */
    }
  }

  const state =
    mode === "texto"
      ? "Modo texto — voz inibida"
      : listening
        ? "Ouvindo você…"
        : busy
          ? "Pensando…"
          : speaking
            ? "Falando…"
            : callActive
              ? "Em ligação"
              : "Toque no MAGNATA para conversar";

  return (
    <section className="magnata-slot" data-magnata-slot aria-label="MAGNATA">
      <div className="grid w-full gap-3">
        {/* Interface dele mesmo: holograma flutuando sozinho no espaço
            preto, anéis girando, se mexendo enquanto fala (Paulo, 28/12).
            Nada de print, nada de texto do lado. */}
        <button
          type="button"
          className="magnata-stage"
          aria-label={callActive ? "MAGNATA em ligação" : "Toque no MAGNATA para entrar em ligação por voz"}
          onClick={() => {
            // Tocar no MAGNATA sempre (re)entra em ligação por voz,
            // mesmo depois de ter digitado (modo texto não fica preso).
            if (!callActive) startCall();
            else if (!listening && !busy && !speaking) {
              // Erro de escuta pausou sem derrubar: toque retoma.
              micDeniedNotedRef.current = false;
              startListeningRef.current();
            }
          }}
        >
          <span className="magnata-ring magnata-ring-outer" aria-hidden="true" />
          <span className="magnata-ring magnata-ring-inner" aria-hidden="true" />
          <img
            src="/magnata-rosto.png"
            alt="MAGNATA, holograma flutuando"
            width={640}
            height={640}
            className={`magnata-face ${speaking ? "magnata-face-speaking" : ""} ${listening ? "magnata-face-listening" : ""} ${busy ? "magnata-face-thinking" : ""}`}
          />
          <span className="magnata-name">MAGNATA</span>
          <span className="magnata-state" aria-live="polite">
            {state}
            {listening && heard ? ` “${heard}”` : ""}
          </span>
        </button>


        <div className="flex items-center justify-center gap-2">
          <div className="flex gap-1" role="group" aria-label="Como o MAGNATA lhe trata">
            {(["senhor", "madame"] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={treatment === option}
                onClick={() => void chooseTreatment(option)}
                className={`rounded-control px-3 text-xs font-semibold ${
                  treatment === option ? "bg-accent text-white" : "bg-sheet text-muted"
                }`}
              >
                {option === "senhor" ? "Senhor" : "Madame"}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-label={voiceOn ? "Desligar voz do MAGNATA" : "Ligar voz do MAGNATA"}
            onClick={() => {
              if (voiceOn) {
                stopSpeaking();
                setCallIntent(false);
                window.localStorage.setItem("magnata-voice", "off");
                setVoiceOn(false);
              } else {
                // Religar a voz sai do modo texto e volta à ligação:
                // pergunta falada volta falando (Paulo, 28/12 15:13).
                window.localStorage.setItem("magnata-voice", "on");
                setVoiceOn(true);
                setCallIntent(true);
                modeRef.current = "voz";
                setMode("voz");
                callRef.current = true;
                setCallActive(true);
                if (!greetedRef.current) greetByVoice(true);
                else startListeningRef.current();
              }
            }}
            className="inline-flex items-center justify-center gap-1 rounded-control bg-sheet px-3 text-xs text-muted"
          >
            {voiceOn ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />} Voz
          </button>
        </div>

        <div ref={scrollRef} className="magnata-chat" aria-label="Conversa com o MAGNATA">
          {messages.length === 0 ? (
            <p className="text-center text-sm text-muted">
              Fale comigo por voz, ou pela caixinha abaixo.
            </p>
          ) : (
            messages.map((message) => (
              <div
                key={message.id}
                className={message.role === "user" ? "magnata-msg magnata-msg-user" : "magnata-msg"}
              >
                <p className="text-[10px] font-semibold tracking-[0.18em] text-muted">
                  {message.role === "user" ? "VOCÊ" : "MAGNATA"}
                </p>
                <p className="text-sm whitespace-pre-wrap">{message.content}</p>
                {message.attachmentName ? <p className="text-xs text-muted">📎 {message.attachmentName}</p> : null}
              </div>
            ))
          )}
          {busy ? <p className="text-sm text-muted">MAGNATA está pensando…</p> : null}
        </div>

        {proposal ? (
          <div className="flex flex-wrap items-center gap-2 rounded-control border border-line bg-sheet p-3">
            <p className="min-w-0 flex-1 text-sm">
              Confirmar {proposal.kind === "expense" ? "saída" : "entrada"} de {formatBRL(proposal.amountCents)} em{" "}
              {proposal.note}?
            </p>
            <Button size="sm" onClick={() => void confirmProposal()}>
              Confirmar lançamento
            </Button>
            <Button size="sm" variant="secondary" onClick={() => void cancelProposal()}>
              Cancelar
            </Button>
          </div>
        ) : null}

        {attachment ? (
          <div className="flex items-center gap-2 text-sm text-muted">
            <img src={attachment.dataUrl} alt="" className="size-10 rounded object-cover" />
            <span className="min-w-0 flex-1 truncate">{attachment.name}</span>
            <button type="button" aria-label="Remover anexo" onClick={() => setAttachment(null)}>
              <X className="size-4" />
            </button>
          </div>
        ) : null}

        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void send();
          }}
        >
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            aria-label="Anexar foto ou print"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void shrinkImage(file).then(setAttachment).catch(() => setAttachment(null));
            }}
          />
          <Button type="button" variant="secondary" size="icon" aria-label="Anexar foto ou print" onClick={() => fileRef.current?.click()}>
            <Paperclip className="size-5" />
          </Button>
          {callActive ? (
            <Button type="button" variant="danger" size="icon" aria-label="Encerrar ligação" onClick={endCall}>
              <PhoneOff className="size-5" />
            </Button>
          ) : (
            <Button type="button" size="icon" aria-label="Entrar em ligação por voz" onClick={startCall}>
              <Phone className="size-5" />
            </Button>
          )}
          <label className="sr-only" htmlFor="magnata-input">
            Mensagem para o MAGNATA
          </label>
          <textarea
            id="magnata-input"
            value={input}
            onFocus={inhibitVoiceForText}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send();
              }
            }}
            rows={1}
            placeholder={mode === "texto" ? "Escreva aqui…" : `Ou fale por texto, ${treatment}`}
            className="min-h-11 min-w-0 flex-1 resize-none rounded-control border border-line-strong bg-sheet px-3 py-2 text-ink outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
          {speaking ? (
            <Button type="button" variant="secondary" size="icon" aria-label="Parar de falar" onClick={stopSpeaking}>
              <Square className="size-5" />
            </Button>
          ) : null}
          <Button type="submit" size="icon" aria-label="Enviar mensagem" disabled={busy || (!input.trim() && !attachment)}>
            <Send className="size-5" />
          </Button>
        </form>

        {true ? (
          <p className="text-[11px] text-muted" aria-live="polite">
            Diagnóstico: ouvi “{diag.heard || "—"}” · comando {diag.command || "—"} · ação{" "}
            {diag.action || "—"} · erro {diag.error || "nenhum"}
            {diag.source ? <> · microfone {diag.source}</> : null}
          </p>
        ) : null}

        {isNativeApp() ? <NativePermissions treatment={treatment} /> : null}

        {messages.length > 0 ? (
          <button
            type="button"
            className="justify-self-start text-xs text-muted underline"
            onClick={() => {
              void clearMagnataHistory()
                .then(() => setMessages([]))
                .catch(() => undefined);
            }}
          >
            Limpar histórico da conversa
          </button>
        ) : null}
      </div>
    </section>
  );
}

/** Permissões do APK, uma por uma com botão (só no app instalado). */
function NativePermissions({ treatment }: { treatment: Treatment }) {
  const [status, setStatus] = useState<MagnataNativeStatus | null>(null);
  const [note, setNote] = useState("");
  const refresh = useCallback(() => {
    magnataNative.status().then(setStatus).catch(() => setStatus(null));
  }, []);
  // Reconsulta ao voltar das Configurações: antes lia uma vez só e
  // mostrava "desligado" com a permissão já aceita (A06, 29/12/2026).
  useEffect(() => {
    refresh();
    const onReturn = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    window.addEventListener("pageshow", onReturn);
    // v23: diagnóstico reflete o estado atual — reconsulta sozinho
    // para erro velho não ficar parecendo erro de agora.
    const timer = window.setInterval(refresh, 4000);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("pageshow", onReturn);
      window.clearInterval(timer);
    };
  }, [refresh]);
  if (!status) return null;
  const row = (
    label: string,
    ok: boolean,
    action: () => Promise<void>,
    actionLabel: string,
    guide: string,
  ) => (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-sm">
        {label}: <strong>{ok ? "ligado" : "desligado"}</strong>
      </span>
      {!ok ? (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            // Um passo por vez, dito antes de abrir a tela do
            // Android; erro aparece aqui, nunca botão mudo.
            setNote(guide);
            void action()
              .then(refresh)
              .catch(() =>
                setNote("Não consegui abrir essa tela neste aparelho. Tente de novo; se continuar, me avise."),
              );
          }}
        >
          {actionLabel}
        </Button>
      ) : null}
    </div>
  );
  return (
    <div className="grid gap-2 rounded-control border border-line bg-sheet p-3">
      <p className="text-sm font-semibold">MAGNATA voando, {treatment}</p>
      <p className="text-xs text-muted">
        Ele só usa o que o senhor aceitar, e dá para desligar quando quiser.
      </p>
      {row("Voar por cima dos apps", status.overlay, () => magnataNative.requestOverlay(), "Permitir", "Na tela que abrir, ligue a chave do FinanceLab e volte aqui: eu confiro sozinho.")}
      {row("Ver a tela e tirar dúvida", status.accessibility, () => magnataNative.requestAccessibility(), "Permitir", "Na tela que abrir, toque em MAGNATA vendo a tela e ligue a chave; se aparecer configurações restritas, segure o ícone do FinanceLab, Informações do app, ⋮, Permitir configurações restritas, e toque Permitir aqui de novo. Ao voltar eu confiro sozinho.")}
      {row("Ler notificações (Pix)", status.notificationAccess, () => magnataNative.requestNotificationAccess(), "Permitir", "Na tela que abrir, ligue o FinanceLab/MAGNATA e volte aqui: eu confiro sozinho.")}
      {row("Microfone para conversar", status.microphone, () => magnataNative.requestMicrophone(), "Permitir", "Aceite o microfone no aviso que aparecer.")}
      {row("Notificações do MAGNATA", status.notifications, () => magnataNative.requestNotifications(), "Permitir", "Aceite as notificações no aviso que aparecer.")}
      {status.overlay ? (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            onClick={() =>
              void magnataNative.startOverlay()
                .then(() => setNote("MAGNATA voando. Toque nele em qualquer app para conversar por voz, sem abrir o FinanceLab. Toque de novo para encerrar; toque longo abre o app."))
                .catch(() => setNote("Não consegui ligar o voo agora. Confira se Voar por cima está ligado acima e tente de novo."))
            }
          >
            Ligar MAGNATA voando
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void magnataNative.stopOverlay()}>
            Desligar
          </Button>
        </div>
      ) : null}
      <p className="text-[11px] text-muted">
        Diagnóstico: microfone {status.microphone ? "aceito" : "não aceito"} · uso agora{" "}
        {status.microphoneUseAllowed ? "permitido" : "negado"} · acessibilidade{" "}
        {status.accessibility ? "viva" : "desligada"} · último erro de escuta{" "}
        {window.localStorage.getItem("magnata-last-listen-error") ?? "nenhum"}
        {status.lastTranscript ? <> · voando ouviu “{status.lastTranscript}”</> : null}
        {status.lastCommand ? <> · comando {status.lastCommand}</> : null}
        {status.lastAction ? <> · ação {status.lastAction}</> : null}
        {status.lastError ? <> · erro {status.lastError}</> : null}
        {status.micSource ? <> · fonte do microfone {status.micSource}</> : null}
      </p>
      {note ? <p className="text-xs text-muted" aria-live="polite">{note}</p> : null}
    </div>
  );
}
