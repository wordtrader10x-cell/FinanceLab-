import { Paperclip, Phone, PhoneOff, Send, Square, Volume2, VolumeX, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatBRL, todayISO, type Transaction } from "@/lib/budget/model";
import {
  greetingAudioPath,
  MAGNATA_VOICE_RATE,
  nextListeningAction,
  type LaunchProposal,
  type ListeningState,
  type Treatment,
} from "@/lib/magnata/logic";
import {
  clearMagnataHistory,
  loadMagnata,
  magnataChat,
  magnataSpeak,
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
  /** Grava o lançamento confirmado pelo mesmo caminho do formulário. */
  onConfirmLaunch: (draft: Omit<Transaction, "id">) => void;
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

export function MagnataPanel({ month, screen, onConfirmLaunch }: Props) {
  const [messages, setMessages] = useState<MagnataMessage[]>([]);
  const [treatment, setTreatment] = useState<Treatment>(() =>
    typeof window !== "undefined" && window.localStorage.getItem("magnata-treatment") === "madame"
      ? "madame"
      : "senhor",
  );
  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [proposal, setProposal] = useState<LaunchProposal | null>(null);
  const [busy, setBusy] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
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
  const silentCyclesRef = useRef(0);
  const watchdogRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    let active = true;
    loadMagnata({ data: { month } })
      .then((data) => {
        if (!active) return;
        setMessages(data.history);
        setTreatment(data.treatment);
        window.localStorage.setItem("magnata-treatment", data.treatment);
        setAlert(data.alert);
        alertRef.current = data.alert;
      })
      .catch(() => {
        /* Sem mensagem técnica/vermelha para o cliente: conversa segue. */
      });
    return () => {
      active = false;
      callRef.current = false;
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

  /** Toca áudio pronto (saudação pré-gravada ou voz gerada no servidor). */
  const playAudio = useCallback((src: string, after?: () => void) => {
    const seq = ++speakSeqRef.current;
    const audio = new Audio(src);
    // Resposta dinâmica a 1,2x, timbre preservado (Paulo, 28/12 15:23).
    // A saudação pré-gravada já nasce a 1,2x e toca em velocidade normal.
    audio.playbackRate = MAGNATA_VOICE_RATE;
    (audio as HTMLAudioElement & { preservesPitch?: boolean }).preservesPitch = true;
    audioRef.current = audio;
    let done = false;
    const finish = () => {
      if (done || seq !== speakSeqRef.current) return;
      done = true;
      setSpeaking(false);
      after?.();
    };
    audio.onplay = () => setSpeaking(true);
    audio.onended = finish;
    audio.onerror = finish;
    void audio.play().catch(finish);
  }, []);

  /**
   * Resposta falada: voz grave gerada no servidor, app só toca o áudio.
   * Sem áudio (chave ainda não ligada), o texto fica na tela e a ligação
   * continua — nunca a voz robótica/feminina do navegador.
   */
  const speak = useCallback(
    (text: string, after?: () => void) => {
      if (!voiceOn || modeRef.current === "texto") {
        after?.();
        return;
      }
      magnataSpeak({ data: { text } })
        .then((result) => {
          if (result.audioBase64) {
            playAudio(`data:audio/mpeg;base64,${result.audioBase64}`, after);
          } else {
            after?.();
          }
        })
        .catch(() => after?.());
    },
    [voiceOn, playAudio],
  );

  const stopListening = useCallback(() => {
    try {
      recognitionRef.current?.stop();
    } catch {
      /* já parado */
    }
    setListening(false);
  }, []);

  const startListening = useCallback(() => {
    if (!callRef.current || modeRef.current === "texto" || busyRef.current) return;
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
    recognition.continuous = false;
    // Escuta real (Paulo, 28/12 15:14): parcial sem "final" também
    // responde; silêncio repetido pede toque, nunca "ouvindo" parado.
    const session: ListeningState = { heard: "", sent: false, silentCycles: silentCyclesRef.current };
    const apply = (event: Parameters<typeof nextListeningAction>[1]) => {
      const { state, action } = nextListeningAction(session, event);
      Object.assign(session, state);
      silentCyclesRef.current = state.silentCycles;
      if (action.type === "send") {
        setListening(false);
        setHeard("");
        void sendRef.current(action.transcript);
      } else if (action.type === "restart") {
        if (callRef.current && modeRef.current === "voz" && !busyRef.current)
          window.setTimeout(() => startListeningRef.current(), 400);
      } else if (action.type === "ask-touch") {
        callRef.current = false;
        setCallActive(false);
        setListening(false);
        setMessages((prev) => [
          ...prev,
          {
            id: `voice-${Date.now()}`,
            role: "assistant",
            content: `Não consegui ouvir agora, ${treatmentRef.current}. Toque no telefone para tentar de novo, ou fale pela caixinha de texto.`,
            attachmentName: null,
            createdAt: new Date().toISOString(),
          },
        ]);
      }
    };
    recognition.onstart = () => {
      setListening(true);
      window.clearTimeout(watchdogRef.current);
      watchdogRef.current = window.setTimeout(() => {
        try { recognition.stop(); } catch { /* já parado */ }
      }, 10_000);
    };
    recognition.onend = () => {
      setListening(false);
      window.clearTimeout(watchdogRef.current);
      apply({ type: "end" });
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    recognition.onresult = (event: any) => {
      let transcript = "";
      let isFinal = false;
      for (const result of event.results ?? []) {
        transcript += result?.[0]?.transcript ?? "";
        if (result?.isFinal) isFinal = true;
      }
      if (transcript.trim()) setHeard(transcript.trim());
      apply(isFinal ? { type: "final", transcript } : { type: "interim", transcript });
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    recognition.onerror = (event: any) => {
      setListening(false);
      if (event?.error === "not-allowed" || event?.error === "service-not-allowed") {
        apply({ type: "error", error: event.error });
      }
      // no-speech/aborted: o onend decide (parcial responde ou ciclo).
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      setListening(false);
    }
  }, []);
  const startListeningRef = useRef(startListening);
  startListeningRef.current = startListening;
  const sendRef = useRef<(raw?: string) => Promise<void>>(async () => undefined);

  // Saudação de entrada por voz (Paulo, 28/12/2026): saudou, já está em
  // ligação ouvindo. Se o navegador exigir toque/permissão, o primeiro
  // toque ativa, saúda e entra em ligação — sem quebrar.
  const greetByVoice = useCallback(() => {
    const voiceEnabled =
      voiceOn || window.localStorage.getItem("magnata-voice") === "on";
    if (greetedRef.current || modeRef.current === "texto" || !voiceEnabled) return;
    const audio = new Audio(greetingAudioPath(new Date().getHours(), treatmentRef.current));
    audioRef.current = audio;
    const seq = ++speakSeqRef.current;
    audio.onplay = () => {
      // Só agora saudou de verdade: entra em ligação ouvindo.
      greetedRef.current = true;
      setGreeted(true);
      callRef.current = true;
      setCallActive(true);
      setSpeaking(true);
    };
    audio.onended = () => {
      if (seq !== speakSeqRef.current) return;
      setSpeaking(false);
      const todayKey = `magnata-alert-${new Date().toISOString().slice(0, 10)}`;
      const extra =
        alertRef.current && window.localStorage.getItem(todayKey) !== "1" ? alertRef.current : null;
      if (extra) {
        window.localStorage.setItem(todayKey, "1");
        alertSpokenRef.current = true;
        speak(extra, () => startListeningRef.current());
      } else {
        startListeningRef.current();
      }
    };
    audio.onerror = () => setSpeaking(false);
    // Abriu, já fala: tenta na hora (arquivo dentro do app, sem servidor).
    // Se o navegador bloquear autoplay, o primeiro toque toca na hora.
    void audio.play().catch(() => setSpeaking(false));
  }, [speak, voiceOn]);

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
      greetByVoice();
    };
    document.addEventListener("pointerdown", onFirstTouch);
    document.addEventListener("keydown", onFirstTouch);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("pointerdown", onFirstTouch);
      document.removeEventListener("keydown", onFirstTouch);
    };
  }, [greetByVoice]);

  // Alerta que chega depois da saudação também é falado (1x/dia).
  useEffect(() => {
    if (!alert || !greeted || alertSpokenRef.current || modeRef.current === "texto") return;
    const todayKey = `magnata-alert-${new Date().toISOString().slice(0, 10)}`;
    if (window.localStorage.getItem(todayKey) === "1") return;
    alertSpokenRef.current = true;
    window.localStorage.setItem(todayKey, "1");
    const timer = window.setTimeout(() => speak(alert, () => startListeningRef.current()), 1200);
    return () => window.clearTimeout(timer);
  }, [alert, greeted, speak]);

  function stopSpeaking() {
    speakSeqRef.current += 1;
    audioRef.current?.pause();
    setSpeaking(false);
  }

  async function send(raw?: string) {
    const message = (raw ?? input).trim();
    if ((!message && !attachment) || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    stopListening();
    setProposal(null);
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
      const reply = await magnataChat({
        data: {
          message,
          month,
          hour: new Date().getHours(),
          screen: screen ?? "orçamento do mês",
          attachmentName: sentAttachment?.name,
          attachmentDataUrl: sentAttachment?.dataUrl,
        },
      });
      setTreatment(reply.treatment);
      setMessages((prev) => [
        ...prev.filter((m) => m.id !== optimistic.id),
        reply.userMessage,
        reply.assistantMessage,
      ]);
      setProposal(reply.proposal);
      speak(reply.assistantMessage.content, () => startListeningRef.current());
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: "assistant",
          content: `Não consegui responder agora, ${treatmentRef.current}. Nossa conversa está guardada; tente de novo em instantes.`,
          attachmentName: null,
          createdAt: new Date().toISOString(),
        },
      ]);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }
  sendRef.current = send;

  /** Caixinha de texto: inibe a voz (para de ouvir e de falar). */
  function inhibitVoiceForText() {
    modeRef.current = "texto";
    setMode("texto");
    callRef.current = false;
    setCallActive(false);
    stopListening();
    stopSpeaking();
  }

  function startCall() {
    modeRef.current = "voz";
    setMode("voz");
    if (!greetedRef.current) {
      greetByVoice();
      return;
    }
    callRef.current = true;
    setCallActive(true);
    startListeningRef.current();
  }

  function endCall() {
    callRef.current = false;
    setCallActive(false);
    stopListening();
    stopSpeaking();
  }

  async function confirmProposal() {
    if (!proposal) return;
    const draft = {
      kind: proposal.kind,
      amountCents: proposal.amountCents,
      categoryId: proposal.categoryId,
      note: proposal.note,
      date: todayISO(),
    };
    onConfirmLaunch(draft);
    setProposal(null);
    const note = `Lançado, ${treatment}: ${proposal.kind === "expense" ? "saída" : "entrada"} de ${formatBRL(proposal.amountCents)} em ${proposal.note}.`;
    try {
      const saved = await recordMagnataNote({ data: { content: note } });
      setMessages((prev) => [...prev, saved]);
    } catch {
      setMessages((prev) => [
        ...prev,
        { id: `note-${Date.now()}`, role: "assistant", content: note, attachmentName: null, createdAt: new Date().toISOString() },
      ]);
    }
    speak(note, () => startListeningRef.current());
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

        {alert ? <p className="text-center text-sm text-accent">{alert}</p> : null}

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
                window.localStorage.setItem("magnata-voice", "off");
                setVoiceOn(false);
              } else {
                // Religar a voz sai do modo texto e volta à ligação:
                // pergunta falada volta falando (Paulo, 28/12 15:13).
                window.localStorage.setItem("magnata-voice", "on");
                setVoiceOn(true);
                modeRef.current = "voz";
                setMode("voz");
                callRef.current = true;
                setCallActive(true);
                if (!greetedRef.current) greetByVoice();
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
            <Button size="sm" variant="secondary" onClick={() => setProposal(null)}>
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
  useEffect(refresh, [refresh]);
  if (!status) return null;
  const row = (
    label: string,
    ok: boolean,
    action: () => Promise<void>,
    actionLabel: string,
  ) => (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-sm">
        {label}: <strong>{ok ? "ligado" : "desligado"}</strong>
      </span>
      {!ok ? (
        <Button size="sm" variant="secondary" onClick={() => void action().then(refresh)}>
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
      {row("Voar por cima dos apps", status.overlay, () => magnataNative.requestOverlay(), "Permitir")}
      {row("Ver a tela e tirar dúvida", status.accessibility, () => magnataNative.requestAccessibility(), "Permitir")}
      {row("Ler notificações (Pix)", status.notificationAccess, () => magnataNative.requestNotificationAccess(), "Permitir")}
      {status.overlay ? (
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            onClick={() =>
              void magnataNative.startOverlay()
                .then(() => setNote("MAGNATA voando. Toque nele em qualquer app para conversar."))
                .catch(() => setNote("Não consegui ligar o voo agora."))
            }
          >
            Ligar MAGNATA voando
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void magnataNative.stopOverlay()}>
            Desligar
          </Button>
        </div>
      ) : null}
      {note ? <p className="text-xs text-muted" aria-live="polite">{note}</p> : null}
    </div>
  );
}
