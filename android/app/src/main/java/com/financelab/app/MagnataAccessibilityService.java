package com.financelab.app;

import android.accessibilityservice.AccessibilityService;
import android.content.SharedPreferences;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import java.util.ArrayDeque;

/**
 * MAGNATA vendo a tela (Paulo, 28/12/2026): só funciona se o cliente
 * ligar este serviço nas Configurações de Acessibilidade. Guarda só o
 * texto visível mais recente, no aparelho, para responder dúvida em
 * tempo real. Nada é enviado sem o cliente conversar com o MAGNATA.
 */
public class MagnataAccessibilityService extends AccessibilityService {
    public static final String PREFS = "magnata-native";

    // Instância viva = serviço conectado de verdade. A tela do app
    // consulta isto junto da lista oficial do sistema: no A06 o
    // serviço estava Ativado nas Configurações e o app mostrava
    // "desligado" (29/12/2026) — detecção tem que refletir a verdade.
    public static volatile MagnataAccessibilityService instance;

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        instance = this;
    }

    @Override
    public boolean onUnbind(android.content.Intent intent) {
        if (instance == this) instance = null;
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        if (instance == this) instance = null;
        super.onDestroy();
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        // Nunca derrubar o serviço por um evento estranho: se cair,
        // o Android desativa e o cliente acha que "desativou sozinho".
        try {
            readScreen();
        } catch (Exception ignored) {}
    }

    private void readScreen() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return;
        StringBuilder out = new StringBuilder();
        ArrayDeque<AccessibilityNodeInfo> queue = new ArrayDeque<>();
        queue.add(root);
        int visited = 0;
        while (!queue.isEmpty() && visited < 400 && out.length() < 4000) {
            AccessibilityNodeInfo node = queue.poll();
            visited++;
            CharSequence text = node.getText();
            if (text != null && text.length() > 0) out.append(text).append(" | ");
            CharSequence desc = node.getContentDescription();
            if (desc != null && desc.length() > 0) out.append(desc).append(" | ");
            for (int i = 0; i < node.getChildCount(); i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child != null) queue.add(child);
            }
        }
        if (out.length() > 0) {
            SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
            prefs.edit()
                .putString("last_screen_text", out.toString())
                .putLong("last_screen_at", System.currentTimeMillis())
                .apply();
        }
    }

    @Override
    public void onInterrupt() {}
}
