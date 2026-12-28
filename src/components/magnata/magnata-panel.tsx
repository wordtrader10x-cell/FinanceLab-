import { Paperclip, Phone, PhoneOff, Send, Square, Volume2, VolumeX, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { formatBRL, todayISO, type Transaction } from "@/lib/budget/model";
import { greetingForHour, greetingPhrase, type LaunchProposal, type Treatment } from "@/lib/magnata/logic";
import {
  clearMagnataHistory,
  loadMagnata,
  magnataChat,
  recordMagnataNote,
  setMagnataTreatment,
  type MagnataMessage,
} from "@/lib/magnata/server";

type Props = {
  month: string;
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

export function MagnataPanel({ month, incomeCents, expenseCents, balanceCents, onConfirmLaunch }: Props) {
  const [messages, setMessages] = useState<MagnataMessage[]>([]);
  const [treatment, setTreatment] = useState<Treatment>("senhor");
  const [input, setInput] = useState("");
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const [proposal, setProposal] = useState<LaunchProposal | null>(null);
  const [busy, setBusy] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [listening, setListening] = useState(false);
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
  const [loadError, setLoadError] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recognitionRef = useRef<any>(null);

  const hour = new Date().getHours();
  const greeting = greetingForHour(hour, treatment);

  useEffect(() => {
    let active = true;
    loadMagnata({ data: { month } })
      .then((data) => {
        if (!active) return;
        setMessages(data.history);
        setTreatment(data.treatment);
      })
      .catch(() => {
        if (active) setLoadError("Não consegui carregar o histórico do MAGNATA agora. O FinanceLab continua funcionando.");
      });
    return () => {
      active = false;
      callRef.current = false;
      try {
        recognitionRef.current?.stop();
      } catch {
        /* já parado */
      }
      window.speechSynthesis?.cancel();
    };
    // Histórico é da conta, não do mês: carrega uma vez ao abrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, proposal, busy]);

  const speak = useCallback(
    (text: string, after?: () => void) => {
      if (!voiceOn || modeRef.current === "texto" || !("speechSynthesis" in window)) {
        after?.();
        return;
      }
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text.replace(/[📎*_#]/g, ""));
      utterance.lang = "pt-BR";
      utterance.rate = 0.96;
      utterance.pitch = 0.72;
      const voice = window.speechSynthesis
        .getVoices()
        .find((v) => v.lang.toLowerCase().startsWith("pt") && /male|mascul|daniel|ricardo|felipe/i.test(v.name));
      if (voice) utterance.voice = voice;
      utterance.onstart = () => setSpeaking(true);
      utterance.onend = () => {
        setSpeaking(false);
        after?.();
      };
      utterance.onerror = () => {
        setSpeaking(false);
        after?.();
      };
      window.speechSynthesis.speak(utterance);
    },
    [voiceOn],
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
    recognition.interimResults = false;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    recognition.onresult = (event: any) => {
      const transcript = event.results?.[0]?.[0]?.transcript ?? "";
      setListening(false);
      if (transcript) void sendRef.current(transcript);
      else if (callRef.current) window.setTimeout(() => startListeningRef.current(), 400);
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    recognition.onerror = (event: any) => {
      setListening(false);
      if (event?.error === "not-allowed" || event?.error === "service-not-allowed") {
        callRef.current = false;
        setCallActive(false);
        setMessages((prev) => [
          ...prev,
          {
            id: `voice-${Date.now()}`,
            role: "assistant",
            content: `O microfone não foi liberado, ${treatmentRef.current}. Toque em Ligação e permita o microfone, ou converse pela caixinha de texto.`,
            attachmentName: null,
            createdAt: new Date().toISOString(),
          },
        ]);
      } else if (callRef.current && event?.error !== "aborted") {
        window.setTimeout(() => startListeningRef.current(), 600);
      }
    };
    recognitionRef.current = recognition;
    setListening(true);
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
    if (greetedRef.current || modeRef.current === "texto") return;
    greetedRef.current = true;
    setGreeted(true);
    callRef.current = true;
    setCallActive(true);
    speak(greetingPhrase(new Date().getHours(), treatmentRef.current), () => startListeningRef.current());
  }, [speak]);

  useEffect(() => {
    treatmentRef.current = treatment;
  }, [treatment]);

  useEffect(() => {
    // Só tenta sozinho se o navegador já liberou áudio nesta sessão;
    // senão espera o primeiro toque (não queima a saudação em silêncio).
    const timer = window.setTimeout(() => {
      if (navigator.userActivation?.hasBeenActive) greetByVoice();
    }, 600);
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

  function stopSpeaking() {
    window.speechSynthesis?.cancel();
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
          content: "Não consegui falar com o servidor agora. Sua conversa anterior está guardada; tente de novo em instantes.",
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
        ? "Em ligação — ouvindo você…"
        : busy
          ? "Em ligação — pensando…"
          : speaking
            ? "Em ligação — falando…"
            : callActive
              ? "Em ligação"
              : "Toque para entrar em ligação por voz";

  return (
    <section className="magnata-slot" data-magnata-slot aria-label="MAGNATA">
      <div className="grid w-full gap-3 text-left">
        <div className="flex items-center gap-3">
          <img
            src="/magnata-rosto.png"
            alt="Rosto holográfico do MAGNATA"
            className={`magnata-face ${busy || speaking || listening ? "magnata-face-active" : ""}`}
            width={72}
            height={54}
          />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold tracking-[0.28em] text-accent">MAGNATA</p>
            <p className="text-sm text-ink">
              {greeting} Entradas {formatBRL(incomeCents)} · Saídas {formatBRL(expenseCents)} · Sobra{" "}
              {formatBRL(balanceCents)}
            </p>
            <p className="text-xs text-muted" aria-live="polite">
              {state}
              {!greeted && voiceOn && mode === "voz" ? " · Toque na tela e já entra em ligação" : ""}
            </p>
          </div>
          <div className="flex shrink-0 flex-col gap-1">
            <div className="flex gap-1" role="group" aria-label="Como o MAGNATA lhe trata">
              {(["senhor", "madame"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  aria-pressed={treatment === option}
                  onClick={() => void chooseTreatment(option)}
                  className={`rounded-control px-2 text-xs font-semibold ${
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
                if (voiceOn) stopSpeaking();
                window.localStorage.setItem("magnata-voice", voiceOn ? "off" : "on");
                setVoiceOn((v) => !v);
              }}
              className="inline-flex items-center justify-center gap-1 rounded-control bg-sheet px-2 text-xs text-muted"
            >
              {voiceOn ? <Volume2 className="size-4" /> : <VolumeX className="size-4" />} Voz
            </button>
          </div>
        </div>

        {loadError ? <p className="text-sm text-expense">{loadError}</p> : null}

        <div ref={scrollRef} className="magnata-chat" aria-label="Conversa com o MAGNATA">
          {messages.length === 0 ? (
            <p className="text-sm text-muted">
              {greeting} Pergunte “quanto sobra?”, peça “lança um gasto de 50 no mercado” ou anexe um print de
              comprovante. Nossa conversa fica guardada na sua conta.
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
            placeholder={mode === "texto" ? "Texto (voz inibida) — toque no telefone para voltar à voz" : `Ou fale por texto, ${treatment}…`}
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
