package com.financelab.app;

import android.speech.tts.TextToSpeech;
import android.speech.tts.Voice;
import java.util.Locale;
import java.util.Set;

/**
 * Voz reserva do aparelho (só quando a voz do servidor falha):
 * masculina pt-BR, grave, a 1,2x — nunca a feminina robótica padrão
 * sem escolha (Paulo, 29/12/2026). Sem voz masculina identificável,
 * usa a pt-BR disponível com tom bem grave.
 */
final class MagnataVoice {

    private MagnataVoice() {}

    static void configure(TextToSpeech tts) {
        Locale ptBr = new Locale("pt", "BR");
        tts.setLanguage(ptBr);
        boolean male = false;
        try {
            Set<Voice> voices = tts.getVoices();
            if (voices != null) {
                Voice best = null;
                int bestScore = -1;
                for (Voice voice : voices) {
                    Locale locale = voice.getLocale();
                    if (locale == null || !"pt".equals(locale.getLanguage())) continue;
                    String name = voice.getName() == null ? "" : voice.getName().toLowerCase(Locale.ROOT);
                    boolean female = name.contains("female") || name.contains("femin");
                    boolean isMale = !female && (name.contains("male") || name.contains("mascul"));
                    int score = ("BR".equals(locale.getCountry()) ? 2 : 0) + (isMale ? 4 : 0) - (female ? 8 : 0);
                    if (score > bestScore) {
                        bestScore = score;
                        best = voice;
                        male = isMale;
                    }
                }
                if (best != null) tts.setVoice(best);
            }
        } catch (Exception ignored) {
            // Sem lista de vozes: idioma + tom grave abaixo resolvem.
        }
        tts.setPitch(male ? 0.72f : 0.55f);
        tts.setSpeechRate(1.2f);
    }
}
