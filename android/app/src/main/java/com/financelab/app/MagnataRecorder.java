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
    private volatile boolean cancelled = false;
    private Thread thread;
    private AudioRecord record;

    synchronized boolean isRecording() {
        return thread != null && thread.isAlive();
    }

    synchronized void start(Callback callback) {
        if (isRecording()) return;
        cancelled = false;
        thread = new Thread(() -> run(callback), "magnata-recorder");
        thread.start();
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
            audio = new AudioRecord(
                MediaRecorder.AudioSource.VOICE_RECOGNITION,
                SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT, Math.max(minBuffer, SAMPLE_RATE));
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
                long now = System.currentTimeMillis();
                if (rms > 700) {
                    heardVoice = true;
                    lastVoiceAt = now;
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
        if (!heardVoice || pcm.size() < SAMPLE_RATE) {
            callback.onSilence();
            return;
        }
        callback.onAudio(Base64.encodeToString(wav(pcm.toByteArray()), Base64.NO_WRAP));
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
