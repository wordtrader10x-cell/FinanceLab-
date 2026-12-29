package com.financelab.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * Escuta do MAGNATA sem depender do reconhecedor do aparelho: no A06
 * o SpeechRecognizer devolvia erro de permissão (9) mesmo com o
 * microfone aceito e a linha mostrando "ligado" (29/12/2026). Aqui
 * quem grava é o próprio app (RECORD_AUDIO aceito) e quem transcreve
 * é o servidor do FinanceLab. Espera concluir: só fecha após ~1,8s
 * de silêncio depois da fala, no máximo 30s.
 *
 * v21 (print do Paulo, 05:05: tudo ligado, "microfone-mudo", ele não
 * escuta): duas causas tratadas aqui.
 * 1) Corrida de reinício: cancel() ligava uma flag e start() logo em
 *    seguida desligava a MESMA flag antes de a thread antiga morrer;
 *    a antiga seguia gravando junto com a nova e um dos dois
 *    AudioRecord recebia só zeros. Agora cada gravação tem geração
 *    própria, cancelar invalida a geração, e a nova só abre o
 *    microfone depois que a anterior (própria ou do outro dono)
 *    morreu de verdade.
 * 2) Fonte muda no aparelho: se uma fonte de áudio entregar só zeros
 *    (áudio real nunca é zero exato por mais de um segundo), troca
 *    de fonte NA HORA, dentro da mesma escuta, e lembra a fonte que
 *    funcionou para a próxima vez. Nunca fica "ouvindo" mudo.
 */
final class MagnataRecorder {

    interface Callback {
        void onAudio(String wavBase64, String source);
        void onSilence(String source);
        void onError(String code, String source);
    }

    private static final class Source {
        final int audioSource;
        final int sampleRate;
        final String name;

        Source(int audioSource, int sampleRate, String name) {
            this.audioSource = audioSource;
            this.sampleRate = sampleRate;
            this.name = name;
        }
    }

    // Ordem de tentativa sem memória: VOICE_RECOGNITION é a fonte
    // afinada do aparelho (ganho/redução de ruído do fabricante);
    // MIC cru (v16) vinha mudo no A06. DEFAULT/CAMCORDER/
    // VOICE_COMMUNICATION são rotas diferentes do mesmo microfone;
    // 44,1 kHz por último, caso 16 kHz seja o problema.
    private static final Source[] SOURCES = {
        new Source(MediaRecorder.AudioSource.VOICE_RECOGNITION, 16000, "reconhecimento"),
        new Source(MediaRecorder.AudioSource.DEFAULT, 16000, "padrao"),
        new Source(MediaRecorder.AudioSource.MIC, 16000, "mic"),
        new Source(MediaRecorder.AudioSource.CAMCORDER, 16000, "camera"),
        new Source(MediaRecorder.AudioSource.VOICE_COMMUNICATION, 16000, "comunicacao"),
        new Source(MediaRecorder.AudioSource.DEFAULT, 44100, "padrao-44k"),
    };

    private static final String PREF_SOURCE = "mic_source_ok";
    // Áudio todo zero por este tempo = fonte muda: troca na hora.
    private static final long MUTE_PROBE_MS = 1200;

    // Um dono do microfone por vez (v20, regressão do v19): o loop
    // infinito de silêncio do rosto flutuante segurava o microfone
    // e o painel gravava silêncio sem erro nenhum — "todas as
    // permissões ligadas e não escuta nem executa". Painel (dentro
    // do app) tem prioridade e toma o microfone do voando; voando
    // nunca toma do painel.
    private static MagnataRecorder currentOwner;
    private static volatile long panelActiveAt = 0;

    private final String owner;
    private final Context context;
    private volatile int generation = 0;
    private volatile Thread thread;
    private volatile AudioRecord record;

    MagnataRecorder(String owner, Context context) {
        this.owner = owner;
        this.context = context == null ? null : context.getApplicationContext();
    }

    static boolean panelRecentlyActive() {
        return System.currentTimeMillis() - panelActiveAt < 90_000;
    }

    boolean isRecording() {
        Thread current = thread;
        return current != null && current.isAlive();
    }

    void start(Callback callback) {
        Thread previousOwn;
        Thread previousOther = null;
        int gen;
        synchronized (MagnataRecorder.class) {
            if ("painel".equals(owner)) panelActiveAt = System.currentTimeMillis();
            if (currentOwner != null && currentOwner != this && currentOwner.isRecording()) {
                if (!"painel".equals(owner)) {
                    // Voando não rouba o microfone do painel.
                    callback.onError("microfone-ocupado-painel", "");
                    return;
                }
                previousOther = currentOwner.thread;
                currentOwner.cancel();
            }
            currentOwner = this;
        }
        synchronized (this) {
            previousOwn = thread;
            gen = ++generation;
            Thread waitOther = previousOther;
            thread = new Thread(() -> {
                // Só abre o microfone com o anterior morto: dois
                // AudioRecord vivos = um deles mudo (v20/v21).
                joinQuietly(previousOwn);
                joinQuietly(waitOther);
                if (gen != generation) return;
                if ((previousOwn != null && previousOwn.isAlive())
                        || (waitOther != null && waitOther.isAlive())) {
                    callback.onError("microfone-ocupado", "");
                    return;
                }
                run(callback, gen);
            }, "magnata-recorder-" + owner);
            thread.start();
        }
    }

    private static void joinQuietly(Thread other) {
        if (other == null || other == Thread.currentThread()) return;
        try { other.join(2500); } catch (Exception ignored) {}
    }

    void cancel() {
        generation++;
        AudioRecord current = record;
        if (current != null) {
            try { current.stop(); } catch (Exception ignored) {}
        }
    }

    private boolean alive(int gen) {
        return gen == generation;
    }

    private List<Source> sourceOrder() {
        List<Source> order = new ArrayList<>();
        String remembered = null;
        try {
            if (context != null) {
                SharedPreferences prefs = context.getSharedPreferences(
                    MagnataAccessibilityService.PREFS, Context.MODE_PRIVATE);
                remembered = prefs.getString(PREF_SOURCE, null);
            }
        } catch (Exception ignored) {}
        for (Source source : SOURCES) {
            if (source.name.equals(remembered)) order.add(0, source);
            else order.add(source);
        }
        return order;
    }

    private void rememberSource(Source source) {
        try {
            if (context != null) {
                context.getSharedPreferences(
                        MagnataAccessibilityService.PREFS, Context.MODE_PRIVATE)
                    .edit().putString(PREF_SOURCE, source.name).apply();
            }
        } catch (Exception ignored) {}
    }

    private void run(Callback callback, int gen) {
        StringBuilder tried = new StringBuilder();
        for (Source source : sourceOrder()) {
            if (!alive(gen)) return;
            if (tried.length() > 0) tried.append("+");
            tried.append(source.name);
            Outcome outcome = recordOnce(source, gen);
            if (!alive(gen)) return;
            switch (outcome.kind) {
                case AUDIO:
                    rememberSource(source);
                    callback.onAudio(
                        Base64.encodeToString(outcome.wav, Base64.NO_WRAP), source.name);
                    return;
                case SILENCE:
                    // Fonte viva (ruído ambiente real), só ninguém falou.
                    rememberSource(source);
                    callback.onSilence(source.name);
                    return;
                case MUTE:
                case INIT_FAILED:
                    // Fonte muda/sem inicializar: próxima fonte, mesma escuta.
                    break;
                default:
                    callback.onError(outcome.error, source.name);
                    return;
            }
        }
        if (alive(gen)) {
            callback.onError("microfone-mudo-todas-fontes", tried.toString());
        }
    }

    private enum Kind { AUDIO, SILENCE, MUTE, INIT_FAILED, ERROR }

    private static final class Outcome {
        final Kind kind;
        final byte[] wav;
        final String error;

        private Outcome(Kind kind, byte[] wav, String error) {
            this.kind = kind;
            this.wav = wav;
            this.error = error;
        }

        static Outcome audio(byte[] wav) { return new Outcome(Kind.AUDIO, wav, null); }
        static Outcome silence() { return new Outcome(Kind.SILENCE, null, null); }
        static Outcome mute() { return new Outcome(Kind.MUTE, null, null); }
        static Outcome initFailed() { return new Outcome(Kind.INIT_FAILED, null, null); }
        static Outcome error(String error) { return new Outcome(Kind.ERROR, null, error); }
    }

    private Outcome recordOnce(Source source, int gen) {
        int sampleRate = source.sampleRate;
        int minBuffer = AudioRecord.getMinBufferSize(
            sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        if (minBuffer <= 0) return Outcome.initFailed();
        AudioRecord audio;
        try {
            audio = new AudioRecord(
                source.audioSource,
                sampleRate, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT, Math.max(minBuffer, sampleRate));
        } catch (Exception e) {
            return Outcome.initFailed();
        }
        if (audio.getState() != AudioRecord.STATE_INITIALIZED) {
            try { audio.release(); } catch (Exception ignored) {}
            return Outcome.initFailed();
        }
        record = audio;
        ByteArrayOutputStream pcm = new ByteArrayOutputStream();
        byte[] buffer = new byte[sampleRate / 5]; // 100ms
        long startedAt = System.currentTimeMillis();
        long lastVoiceAt = 0;
        boolean heardVoice = false;
        boolean heardAnything = false;
        // v15: aparar silêncio das pontas. Áudio com segundos de
        // silêncio/ruído antes da fala fazia a transcrição delirar.
        int firstVoiceByte = -1;
        int lastVoiceByte = 0;
        // Limiar adaptativo (v16): mede o ruído do ambiente nos
        // primeiros 500ms; fala é o que passa bem acima dele. Limiar
        // fixo cortava fala baixa e aceitava ruído como voz.
        double noiseFloor = 0;
        int noiseSamples = 0;
        try {
            audio.startRecording();
            if (audio.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) {
                return Outcome.initFailed();
            }
            while (alive(gen)) {
                int read = audio.read(buffer, 0, buffer.length);
                if (read < 0) {
                    return Outcome.error("audio-leitura-" + read);
                }
                if (read == 0) continue;
                pcm.write(buffer, 0, read);
                double sum = 0;
                int samples = read / 2;
                for (int i = 0; i + 1 < read; i += 2) {
                    int sample = (buffer[i] & 0xff) | (buffer[i + 1] << 8);
                    sum += (double) sample * sample;
                }
                double rms = samples > 0 ? Math.sqrt(sum / samples) : 0;
                long now = System.currentTimeMillis();
                if (rms >= 1.0) heardAnything = true;
                // Fonte muda: zero exato por mais de 1,2s não é
                // silêncio de ambiente, é rota morta. Troca já,
                // sem esperar os 12s de silêncio (v21).
                if (!heardAnything && now - startedAt >= MUTE_PROBE_MS) {
                    return Outcome.mute();
                }
                if (!heardVoice && now - startedAt <= 500) {
                    noiseFloor = (noiseFloor * noiseSamples + rms) / (noiseSamples + 1);
                    noiseSamples++;
                }
                double threshold = Math.max(280, noiseFloor * 3.0);
                if (rms > threshold) {
                    if (!heardVoice) firstVoiceByte = pcm.size() - read;
                    heardVoice = true;
                    lastVoiceAt = now;
                    lastVoiceByte = pcm.size();
                }
                if (heardVoice && now - lastVoiceAt >= 1800) break;
                if (!heardVoice && now - startedAt >= 12000) break;
                if (now - startedAt >= 30000) break;
            }
        } catch (Exception e) {
            if (alive(gen)) return Outcome.error("audio-" + e.getClass().getSimpleName());
            return Outcome.silence();
        } finally {
            try { audio.stop(); } catch (Exception ignored) {}
            try { audio.release(); } catch (Exception ignored) {}
            if (record == audio) record = null;
        }
        if (!alive(gen)) return Outcome.silence();
        if (!heardAnything) return Outcome.mute();
        if (!heardVoice || pcm.size() < sampleRate) {
            return Outcome.silence();
        }
        byte[] all = pcm.toByteArray();
        int preRoll = sampleRate * 2 * 3 / 10; // 300ms antes da fala
        int from = Math.max(0, (firstVoiceByte < 0 ? 0 : firstVoiceByte) - preRoll);
        int to = Math.min(all.length, lastVoiceByte + preRoll);
        if (to - from < sampleRate) { from = 0; to = all.length; }
        byte[] speech = new byte[to - from];
        System.arraycopy(all, from, speech, 0, speech.length);
        normalize(speech);
        return Outcome.audio(wav(speech, sampleRate));
    }

    /** Ganho: fala baixa do A06 sobe para perto do pico, sem estourar. */
    private void normalize(byte[] pcm) {
        int peak = 0;
        for (int i = 0; i + 1 < pcm.length; i += 2) {
            int sample = (pcm[i] & 0xff) | (pcm[i + 1] << 8);
            peak = Math.max(peak, Math.abs(sample));
        }
        if (peak < 1000 || peak >= 29000) return;
        double gain = 29000.0 / peak;
        for (int i = 0; i + 1 < pcm.length; i += 2) {
            int sample = (pcm[i] & 0xff) | (pcm[i + 1] << 8);
            int scaled = (int) Math.round(sample * gain);
            scaled = Math.max(-32768, Math.min(32767, scaled));
            pcm[i] = (byte) (scaled & 0xff);
            pcm[i + 1] = (byte) ((scaled >> 8) & 0xff);
        }
    }

    private byte[] wav(byte[] pcm, int sampleRate) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        int byteRate = sampleRate * 2;
        writeAscii(out, "RIFF");
        writeInt(out, 36 + pcm.length);
        writeAscii(out, "WAVEfmt ");
        writeInt(out, 16);
        writeShort(out, 1);
        writeShort(out, 1);
        writeInt(out, sampleRate);
        writeInt(out, byteRate);
        writeShort(out, 2);
        writeShort(out, 16);
        writeAscii(out, "data");
        writeInt(out, pcm.length);
        out.write(pcm, 0, pcm.length);
        return out.toByteArray();
    }

    private void writeAscii(ByteArrayOutputStream out, String text) {
        for (int i = 0; i < text.length(); i++) out.write(text.charAt(i));
    }

    private void writeInt(ByteArrayOutputStream out, int value) {
        out.write(value & 0xff);
        out.write((value >> 8) & 0xff);
        out.write((value >> 16) & 0xff);
        out.write((value >> 24) & 0xff);
    }

    private void writeShort(ByteArrayOutputStream out, int value) {
        out.write(value & 0xff);
        out.write((value >> 8) & 0xff);
    }
}
