import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

/**
 * MAGNATA voando por cima dos apps (APK, Paulo 28/12/2026).
 * Na web isto é inerte: sobrepor/ver tela só existe no app instalado,
 * com permissão aceita pelo cliente, uma por uma.
 *
 * Escuta dentro do APK é NATIVA (SpeechRecognizer do Android via
 * plugin): a escuta web dentro do WebView recebia "not-allowed"
 * mesmo com o microfone aceito no Android, e a ligação desligava
 * sozinha (teste A06, 29/12/2026). Permissão do Android não é
 * permissão da página — dentro do app quem ouve é o Android.
 */
export type MagnataNativeStatus = {
  overlay: boolean;
  accessibility: boolean;
  notificationAccess: boolean;
  microphone: boolean;
  microphoneUseAllowed?: boolean;
  notifications: boolean;
  camera: boolean;
  /** Diagnóstico do voando (v16): última transcrição/comando/ação/erro. */
  lastTranscript?: string;
  lastCommand?: string;
  lastAction?: string;
  lastError?: string;
  /** Fonte de microfone que funcionou neste aparelho (v21). */
  micSource?: string;
};

export type MagnataSpeechEvent = {
  type: "start" | "partial" | "final" | "end" | "error" | "audio";
  transcript?: string;
  /** Código exato do erro (ex.: "not-allowed", "audio-nao-gravando"). */
  error?: string;
  /** Fala gravada no app (WAV base64) para o servidor transcrever. */
  audioBase64?: string;
  /** Fonte de microfone usada nesta escuta (v21). */
  source?: string;
};

type MagnataNativePlugin = {
  status(): Promise<MagnataNativeStatus>;
  requestOverlay(): Promise<void>;
  requestAccessibility(): Promise<void>;
  requestNotificationAccess(): Promise<void>;
  requestMicrophone(): Promise<void>;
  requestNotifications(): Promise<void>;
  startOverlay(): Promise<void>;
  stopOverlay(): Promise<void>;
  startListening(): Promise<void>;
  stopListening(): Promise<void>;
  /** Executa comando do celular no aparelho; erro volta com motivo exato. */
  runPhoneCommand(options: { command: string }): Promise<{
    done: boolean;
    reply: string;
    error: string;
  }>;
  speakText(options: { text: string }): Promise<void>;
  addListener(
    eventName: "magnataSpeech",
    listener: (event: MagnataSpeechEvent) => void,
  ): Promise<PluginListenerHandle>;
  lastContext(): Promise<{
    screenText: string;
    screenAt: number;
    notification: string;
    notificationAt: number;
  }>;
};

const plugin = registerPlugin<MagnataNativePlugin>("MagnataNative");

export const isNativeApp = () => Capacitor.isNativePlatform();
export const magnataNative = plugin;
