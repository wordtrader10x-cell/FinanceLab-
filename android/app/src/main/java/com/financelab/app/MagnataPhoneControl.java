package com.financelab.app;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.provider.AlarmClock;
import java.util.List;
import java.util.Locale;

/**
 * Controle do celular por comando de voz (Paulo, 29/12/2026: "tudo
 * que eu faço manualmente no celular ele tem que fazer por mim").
 * Um executor só para o painel (plugin) e para o rosto flutuante:
 * antes só o voando controlava, e dentro do app a ordem caía no
 * cérebro, que só falava (v15 reprovado). Executa de verdade e
 * devolve o resultado ou o motivo EXATO da falha — nunca finge.
 * Diagnóstico (última transcrição/comando/ação/erro) fica nas
 * preferências do aparelho para a seção "MAGNATA voando" mostrar.
 */
final class MagnataPhoneControl {

    static final class Result {
        final boolean done;
        final String reply;
        final String error;

        Result(boolean done, String reply, String error) {
            this.done = done;
            this.reply = reply;
            this.error = error;
        }
    }

    private MagnataPhoneControl() {}

    static void noteDiagnostic(Context context, String key, String value) {
        try {
            SharedPreferences prefs = context.getSharedPreferences(
                MagnataAccessibilityService.PREFS, Context.MODE_PRIVATE);
            prefs.edit().putString(key, value == null ? "" : value).apply();
        } catch (Exception ignored) {}
    }

    static Result run(Context context, String command) {
        Result result = execute(context, command == null ? "" : command.trim());
        noteDiagnostic(context, "last_command", command);
        noteDiagnostic(context, "last_action", result.done ? result.reply : "não executou");
        noteDiagnostic(context, "last_error", result.done ? "" : result.error);
        return result;
    }

    private static Result execute(Context context, String command) {
        try {
            if (command.startsWith("alarme:")) {
                return runAlarm(context, command.substring(7));
            }
            if (command.startsWith("abrir-app:")) {
                return runOpenApp(context, command.substring(10).trim());
            }
            MagnataAccessibilityService service = MagnataAccessibilityService.instance;
            if (service == null) {
                String reason =
                    "o MAGNATA vendo a tela está desligado na acessibilidade do FinanceLab";
                return new Result(false,
                    "Não consegui controlar a tela, senhor: " + reason
                        + ". Ligue ele nas permissões do MAGNATA voando e me manda de novo.",
                    reason);
            }
            String failure = service.runCommandWithReason(command);
            if (failure != null) {
                return new Result(false,
                    "Não consegui executar isso na tela agora, senhor. Motivo: " + failure + ".",
                    failure);
            }
            String reply = "menu-apps".equals(command)
                ? "Abrindo o menu de ferramentas, senhor."
                : command.startsWith("tocar:")
                    ? "Toquei, senhor."
                    : "Pronto, senhor.";
            return new Result(true, reply, "");
        } catch (Exception e) {
            String reason = "erro " + e.getClass().getSimpleName()
                + (e.getMessage() != null ? ": " + e.getMessage() : "");
            return new Result(false,
                "Não consegui executar agora, senhor. Motivo: " + reason + ".", reason);
        }
    }

    private static Result runAlarm(Context context, String time) {
        try {
            String[] parts = time.split(":");
            int hour = Integer.parseInt(parts[0].trim());
            int minute = parts.length > 1 ? Integer.parseInt(parts[1].trim()) : 0;
            Intent intent = new Intent(AlarmClock.ACTION_SET_ALARM);
            intent.putExtra(AlarmClock.EXTRA_HOUR, hour);
            intent.putExtra(AlarmClock.EXTRA_MINUTES, minute);
            intent.putExtra(AlarmClock.EXTRA_MESSAGE, "MAGNATA");
            intent.putExtra(AlarmClock.EXTRA_SKIP_UI, true);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            if (intent.resolveActivity(context.getPackageManager()) == null) {
                String reason = "nenhum relógio deste aparelho aceita criar despertador";
                return new Result(false,
                    "Não consegui ligar o despertador agora, senhor. Motivo: " + reason + ".",
                    reason);
            }
            context.startActivity(intent);
            return new Result(true,
                String.format(Locale.ROOT, "Despertador ligado para %d:%02d, senhor.", hour, minute),
                "");
        } catch (Exception e) {
            String reason = "o relógio do aparelho recusou o comando ("
                + e.getClass().getSimpleName() + ")";
            return new Result(false,
                "Não consegui ligar o despertador agora, senhor. Motivo: " + reason + ".",
                reason);
        }
    }

    /** Pacotes conhecidos; o resto procura pelo nome visível do app. */
    private static String knownPackage(Context context, String app) {
        String a = app.toLowerCase(Locale.ROOT);
        // Google é o app de busca do Google, NUNCA a Play Store
        // (v18: "abre o Google" abriu a Play Store porque "google"
        // não estava no mapa e a busca por nome pegou o primeiro
        // rótulo parcial, "Google Play Store").
        if (a.contains("play store") || a.contains("loja de aplicativos")
                || a.equals("play")) return "com.android.vending";
        if (a.equals("google") || a.contains("busca do google")
                || a.contains("google busca"))
            return "com.google.android.googlequicksearchbox";
        if (a.contains("whatsapp") || a.contains("whats")) return "com.whatsapp";
        if (a.contains("instagram")) return "com.instagram.android";
        if (a.contains("youtube")) return "com.google.android.youtube";
        if (a.contains("chrome") || a.contains("navegador")) return "com.android.chrome";
        if (a.contains("configura")) return "com.android.settings";
        if (a.contains("facebook")) return "com.facebook.katana";
        if (a.contains("tiktok")) return "com.zhiliaoapp.musically";
        if (a.contains("gmail") || a.contains("e-mail") || a.contains("email"))
            return "com.google.android.gm";
        if (a.contains("financelab")) return context.getPackageName();
        if (a.contains("relogio") || a.contains("relógio"))
            return "com.sec.android.app.clockpackage";
        if (a.contains("galeria") || a.contains("fotos")) return "com.sec.android.gallery3d";
        if (a.contains("telefone")) return "com.samsung.android.dialer";
        if (a.contains("mensagens")) return "com.samsung.android.messaging";
        if (a.contains("shopee")) return "com.shopee.br";
        if (a.contains("mercado livre")) return "com.mercadolibre";
        if (a.contains("hotmart")) return "com.hotmart.sparkle";
        return null;
    }

    private static Result runOpenApp(Context context, String app) {
        if (app.isEmpty()) {
            return new Result(false, "Abrir qual aplicativo, senhor?", "app não dito");
        }
        try {
            Intent intent;
            String lower = app.toLowerCase(Locale.ROOT);
            if (lower.contains("camera") || lower.contains("câmera")) {
                intent = new Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE);
            } else {
                String pkg = knownPackage(context, app);
                intent = pkg != null
                    ? context.getPackageManager().getLaunchIntentForPackage(pkg)
                    : null;
                if (intent == null && pkg == null) {
                    // Só app desconhecido procura pelo nome visível.
                    // App conhecido sem intent = não instalado/sem
                    // entrada: erro honesto, nunca abrir outro app
                    // parecido (Play Store no lugar do Google, v18).
                    intent = launchIntentByLabel(context, app);
                }
                if (intent == null
                        && "com.google.android.googlequicksearchbox".equals(pkg)) {
                    // Sem o app de busca do Google no aparelho, o
                    // Chrome é o caminho do Google — nunca Play Store.
                    intent = context.getPackageManager()
                        .getLaunchIntentForPackage("com.android.chrome");
                }
                if (intent == null && "com.sec.android.app.clockpackage".equals(pkg)) {
                    intent = new Intent(AlarmClock.ACTION_SHOW_ALARMS);
                }
            }
            if (intent == null) {
                String reason = "não achei o aplicativo \"" + app + "\" instalado neste aparelho";
                return new Result(false,
                    "Não consegui abrir, senhor: " + reason + ".", reason);
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            return new Result(true, "Abrindo " + app + ", senhor.", "");
        } catch (Exception e) {
            String reason = "o Android recusou abrir \"" + app + "\" ("
                + e.getClass().getSimpleName() + ")";
            return new Result(false,
                "Não consegui abrir " + app + " agora, senhor. Motivo: " + reason + ".",
                reason);
        }
    }

    /** Procura app instalado pelo nome que aparece na tela. */
    private static Intent launchIntentByLabel(Context context, String app) {
        try {
            PackageManager pm = context.getPackageManager();
            Intent main = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> apps = pm.queryIntentActivities(main, 0);
            String wanted = normalizeLabel(app);
            ResolveInfo partial = null;
            int partialLabelLength = Integer.MAX_VALUE;
            for (ResolveInfo info : apps) {
                ApplicationInfo appInfo = info.activityInfo.applicationInfo;
                String label = normalizeLabel(String.valueOf(pm.getApplicationLabel(appInfo)));
                if (label.equals(wanted)) {
                    return pm.getLaunchIntentForPackage(appInfo.packageName);
                }
                // Parcial só por palavra inteira e o rótulo mais curto
                // vence: "google" não pode casar "google play store"
                // (v18 abriu a Play Store). Play Store só se pedida.
                boolean playStore = "com.android.vending".equals(appInfo.packageName);
                if (playStore && !wanted.contains("play")) continue;
                boolean wordMatch = (" " + label + " ").contains(" " + wanted + " ");
                if (wordMatch && label.length() < partialLabelLength) {
                    partial = info;
                    partialLabelLength = label.length();
                }
            }
            if (partial != null) {
                return pm.getLaunchIntentForPackage(
                    partial.activityInfo.applicationInfo.packageName);
            }
        } catch (Exception ignored) {}
        return null;
    }

    private static String normalizeLabel(String text) {
        return java.text.Normalizer.normalize(text.toLowerCase(Locale.ROOT),
                java.text.Normalizer.Form.NFD)
            .replaceAll("[^a-z0-9 ]", "")
            .replaceAll("\\s+", " ")
            .trim();
    }
}
