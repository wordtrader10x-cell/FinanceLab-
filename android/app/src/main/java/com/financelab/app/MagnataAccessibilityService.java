package com.financelab.app;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.graphics.Path;
import android.content.SharedPreferences;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.util.List;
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

    /** Leitura fresca sob demanda, antes de responder (v15). */
    public void refreshNow() {
        try { readScreen(); } catch (Exception ignored) {}
    }

    private void readScreen() {
        AccessibilityNodeInfo root = null;
        String rootPackage = "";
        // Janela de OUTRO app, não a do rosto flutuante/FinanceLab:
        // sem isto ele "via" a própria janela e delirava (29/12/2026).
        try {
            List<AccessibilityWindowInfo> windows = getWindows();
            if (windows != null) {
                for (AccessibilityWindowInfo window : windows) {
                    AccessibilityNodeInfo candidate = window.getRoot();
                    if (candidate == null || candidate.getPackageName() == null) continue;
                    String pkg = candidate.getPackageName().toString();
                    if (!pkg.equals(getPackageName())) {
                        root = candidate;
                        rootPackage = pkg;
                        break;
                    }
                }
            }
        } catch (Exception ignored) {}
        if (root == null) {
            root = getRootInActiveWindow();
            if (root != null && root.getPackageName() != null)
                rootPackage = root.getPackageName().toString();
        }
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
                .putString("last_screen_package", rootPackage)
                .putLong("last_screen_at", System.currentTimeMillis())
                .apply();
        }
    }

    /**
     * Controle de tela de verdade (Paulo, 29/12/2026: "nada do que
     * pede para controlar a tela funciona"). Executa e devolve se
     * executou — nunca finge. Sem serviço ligado, devolve false e
     * quem chamou diz honestamente o que falta.
     */
    public boolean runCommand(String command) {
        return runCommandWithReason(command) == null;
    }

    /**
     * Executa e devolve null se executou, ou o motivo EXATO da falha
     * (v16: erro engolido virava "não controla o celular" sem
     * explicação para o Paulo).
     */
    public String runCommandWithReason(String command) {
        try {
            switch (command) {
                case "voltar":
                    return performGlobalAction(GLOBAL_ACTION_BACK)
                        ? null : "o Android recusou a ação de voltar";
                case "inicio":
                    return performGlobalAction(GLOBAL_ACTION_HOME)
                        ? null : "o Android recusou ir para a tela inicial";
                case "recentes":
                    return performGlobalAction(GLOBAL_ACTION_RECENTS)
                        ? null : "o Android recusou mostrar os recentes";
                case "notificacoes":
                    return performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS)
                        ? null : "o Android recusou abrir as notificações";
                case "rolar-baixo":
                    return scroll(true) ? null : scrollFailureReason();
                case "rolar-cima":
                    return scroll(false) ? null : scrollFailureReason();
                case "menu-apps":
                    return openAppDrawer()
                        ? null : "o Android bloqueou o gesto de abrir o menu de ferramentas";
                default:
                    if (command.startsWith("tocar:")) {
                        String target = command.substring(6).trim();
                        return clickByText(target)
                            ? null
                            : "não achei \"" + target + "\" tocável na tela atual";
                    }
                    return "comando desconhecido: " + command;
            }
        } catch (Exception e) {
            return "erro " + e.getClass().getSimpleName()
                + (e.getMessage() != null ? ": " + e.getMessage() : "");
        }
    }

    private String scrollFailureReason() {
        return getRootInActiveWindow() == null
            ? "não consegui ler a janela atual (acessibilidade sem janela ativa)"
            : "a tela atual não tem área rolável";
    }

    private boolean scroll(boolean forward) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;
        ArrayDeque<AccessibilityNodeInfo> queue = new ArrayDeque<>();
        queue.add(root);
        int visited = 0;
        while (!queue.isEmpty() && visited < 600) {
            AccessibilityNodeInfo node = queue.poll();
            visited++;
            if (node.isScrollable()) {
                return node.performAction(forward
                    ? AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
                    : AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD);
            }
            for (int i = 0; i < node.getChildCount(); i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child != null) queue.add(child);
            }
        }
        return false;
    }

    /**
     * Menu de ferramentas/gaveta de apps (Paulo, 29/12/2026): não há
     * ação global para gaveta; vai para a tela inicial e desliza para
     * cima, como o dedo faria. Devolve se o gesto foi aceito.
     */
    public boolean openAppDrawer() {
        try {
            performGlobalAction(GLOBAL_ACTION_HOME);
            android.util.DisplayMetrics metrics = getResources().getDisplayMetrics();
            int w = metrics.widthPixels;
            int h = metrics.heightPixels;
            Path path = new Path();
            path.moveTo(w / 2f, h * 0.85f);
            path.lineTo(w / 2f, h * 0.35f);
            GestureDescription gesture = new GestureDescription.Builder()
                .addStroke(new GestureDescription.StrokeDescription(path, 350, 300))
                .build();
            return dispatchGesture(gesture, null, null);
        } catch (Exception e) {
            return false;
        }
    }

    private boolean clickByText(String wanted) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null || wanted.isEmpty()) return false;
        String needle = wanted.toLowerCase(java.util.Locale.ROOT);
        ArrayDeque<AccessibilityNodeInfo> queue = new ArrayDeque<>();
        queue.add(root);
        int visited = 0;
        while (!queue.isEmpty() && visited < 600) {
            AccessibilityNodeInfo node = queue.poll();
            visited++;
            CharSequence text = node.getText();
            CharSequence desc = node.getContentDescription();
            String label = ((text == null ? "" : text.toString()) + " "
                + (desc == null ? "" : desc.toString())).toLowerCase(java.util.Locale.ROOT);
            if (label.contains(needle)) {
                AccessibilityNodeInfo target = node;
                while (target != null && !target.isClickable()) target = target.getParent();
                if (target != null) {
                    return target.performAction(AccessibilityNodeInfo.ACTION_CLICK);
                }
            }
            for (int i = 0; i < node.getChildCount(); i++) {
                AccessibilityNodeInfo child = node.getChild(i);
                if (child != null) queue.add(child);
            }
        }
        return false;
    }

    @Override
    public void onInterrupt() {}
}
