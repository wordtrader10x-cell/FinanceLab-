package com.financelab.app;

import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.util.Base64;
import java.io.ByteArrayOutputStream;

/**
 * Escuta do MAGNATA sem depender do reconhecedor do aparelho: no A06
 * o SpeechRecognizer devolvia erro de permissão (9) mesmo com o
 * microfone aceito e a linha mostrando "ligado" (29/12/2026). Aqui
 * quem grava é o próprio app (RECORD_AUDIO aceito) e quem transcreve
 * é o servidor do FinanceLab. Espera concluir: só fecha após ~1,8s
 * de silêncio depois da fala, no máximo 30s.
 */
final class MagnataRecorder {

    interface Callback {
        void onAudio(String wavBase64);
        void onSilence();
        void onError(String code);
    }

    private static final int SAMPLE_RATE = 16000;

    // Um dono do microfone por vez (v20, regressão do v19): o loop
    // infinito de silêncio do rosto flutuante segurava o microfone
    // e o painel gravava silêncio sem erro nenhum — "todas as
    // permissões ligadas e não escuta nem executa". Painel (dentro
    // do app) tem prioridade e toma o microfone do voando; voando
    // nunca toma do painel.
    private static MagnataRecorder currentOwner;
    private static volatile long panelActiveAt = 0;

    private final String owner;
    private volatile boolean cancelled = false;
    private Thread thread;
    private AudioRecord record;

    MagnataRecorder(String owner) {
        this.owner = owner;
    }

    static boolean panelRecentlyActive() {
        return System.currentTimeMillis() - panelActiveAt < 90_000;
    }

    synchronized boolean isRecording() {
        return thread != null && thread.isAlive() && !cancelled;
    }

    void start(Callback callback) {
        Thread previous;
        synchronized (MagnataRecorder.class) {
            if ("painel".equals(owner)) panelActiveAt = System.currentTimeMillis();
            if (currentOwner != null && currentOwner != this && currentOwner.isRecording()) {
                if (!"painel".equals(owner)) {
                    // Voando não rouba o microfone do painel.
                    callback.onError("microfone-ocupado-painel");
                    return;
                }
                currentOwner.cancel();
            }
            currentOwner = this;
        }
        synchronized (this) {
            if (isRecording()) return;
            previous = thread;
            cancelled = false;
            // Reinício logo após cancelar (enviar -> falar -> ouvir):
            // antes, start() com a thread antiga ainda morrendo era
            // ignorado em silêncio e a escuta nunca voltava.
            thread = new Thread(() -> {
                if (previous != null && previous.isAlive()) {
                    try { previous.join(1500); } catch (Exception ignored) {}
                }
                run(callback);
            }, "magnata-recorder-" + owner);
            thread.start();
        }
    }

    synchronized void cancel() {
        cancelled = true;
        AudioRecord current = record;
        if (current != null) {
            try { current.stop(); } catch (Exception ignored) {}
        }
    }

    private void run(Callback callback) {
        int minBuffer = AudioRecord.getMinBufferSize(
            SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        if (minBuffer <= 0) {
            callback.onError("audio-buffer");
            return;
        }
        AudioRecord audio;
        try {
            // v16 (escuta errada no A06): MIC cru, sem o processamento
            // do VOICE_RECOGNITION que achatava a fala; se o aparelho
            // recusar, volta para VOICE_RECOGNITION.
            audio = new AudioRecord(
                MediaRecorder.AudioSource.MIC,
                SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT, Math.max(minBuffer, SAMPLE_RATE));
            if (audio.getState() != AudioRecord.STATE_INITIALIZED) {
                try { audio.release(); } catch (Exception ignored) {}
                audio = new AudioRecord(
                    MediaRecorder.AudioSource.VOICE_RECOGNITION,
                    SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT, Math.max(minBuffer, SAMPLE_RATE));
            }
        } catch (Exception e) {
            callback.onError("audio-" + e.getClass().getSimpleName());
            return;
        }
        record = audio;
        if (audio.getState() != AudioRecord.STATE_INITIALIZED) {
            try { audio.release(); } catch (Exception ignored) {}
            record = null;
            callback.onError("audio-nao-inicializou");
            return;
        }
        ByteArrayOutputStream pcm = new ByteArrayOutputStream();
        byte[] buffer = new byte[3200]; // 100ms
        long startedAt = System.currentTimeMillis();
        long lastVoiceAt = 0;
        boolean heardVoice = false;
        // v15: aparar silêncio das pontas. Áudio com segundos de
        // silêncio/ruído antes da fala fazia a transcrição delirar.
        int firstVoiceByte = -1;
        int lastVoiceByte = 0;
        // Limiar adaptativo (v16): mede o ruído do ambiente nos
        // primeiros 500ms; fala é o que passa bem acima dele. Limiar
        // fixo cortava fala baixa e aceitava ruído como voz.
        double noiseFloor = 0;
        int noiseSamples = 0;
        double maxRms = 0;
        try {
            audio.startRecording();
            if (audio.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) {
                callback.onError("audio-nao-gravando");
                return;
            }
            while (!cancelled) {
                int read = audio.read(buffer, 0, buffer.length);
                if (read < 0) {
                    callback.onError("audio-leitura-" + read);
                    return;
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
                if (rms > maxRms) maxRms = rms;
                long now = System.currentTimeMillis();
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
            if (!cancelled) callback.onError("audio-" + e.getClass().getSimpleName());
            return;
        } finally {
            try { audio.stop(); } catch (Exception ignored) {}
            try { audio.release(); } catch (Exception ignored) {}
            record = null;
        }
        if (cancelled) return;
        if (maxRms < 1.0) {
            // Áudio todo zerado: outro dono segurando o microfone ou
            // microfone mudo. Erro exato, nunca silêncio fingido.
            callback.onError("microfone-mudo");
            return;
        }
        if (!heardVoice || pcm.size() < SAMPLE_RATE) {
            callback.onSilence();
            return;
        }
        byte[] all = pcm.toByteArray();
        int preRoll = SAMPLE_RATE * 2 * 3 / 10; // 300ms antes da fala
        int from = Math.max(0, (firstVoiceByte < 0 ? 0 : firstVoiceByte) - preRoll);
        int to = Math.min(all.length, lastVoiceByte + preRoll);
        if (to - from < SAMPLE_RATE) { from = 0; to = all.length; }
        byte[] speech = new byte[to - from];
        System.arraycopy(all, from, speech, 0, speech.length);
        normalize(speech);
        callback.onAudio(Base64.encodeToString(wav(speech), Base64.NO_WRAP));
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

    private byte[] wav(byte[] pcm) {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        int byteRate = SAMPLE_RATE * 2;
        writeAscii(out, "RIFF");
        writeInt(out, 36 + pcm.length);
        writeAscii(out, "WAVEfmt ");
        writeInt(out, 16);
        writeShort(out, 1);
        writeShort(out, 1);
        writeInt(out, SAMPLE_RATE);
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
