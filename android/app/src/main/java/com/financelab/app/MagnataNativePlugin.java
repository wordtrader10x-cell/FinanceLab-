package com.financelab.app;

import android.Manifest;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.AppOpsManager;
import android.os.Process;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.view.accessibility.AccessibilityManager;
import android.webkit.CookieManager;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.Locale;
import java.util.List;

/**
 * Ponte do FinanceLab (web) com o MAGNATA nativo do APK: permissões uma
 * por uma, com botão, só o que o cliente aceitar (Paulo, 28/12/2026).
 *
 * Escuta DENTRO do app é nativa (SpeechRecognizer do Android): a
 * escuta web no WebView recebia "not-allowed" mesmo com o microfone
 * aceito no Android, porque permissão do Android não é permissão da
 * página, e a ligação desligava sozinha (teste A06, 29/12/2026).
 * Aqui quem ouve é o Android e entrega o texto ao painel pelo evento
 * "magnataSpeech" — mesma conversa, mesmo cérebro, ordem executada
 * no painel como na web.
 */
@CapacitorPlugin(name = "MagnataNative", permissions = {
    @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }),
    @Permission(alias = "camera", strings = { Manifest.permission.CAMERA }),
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public class MagnataNativePlugin extends Plugin {

    private final Handler main = new Handler(Looper.getMainLooper());
    private MagnataRecorder recorder;

    private MagnataRecorder recorder() {
        if (recorder == null) recorder = new MagnataRecorder("painel", getContext());
        return recorder;
    }
    private TextToSpeech tts;
    private boolean ttsReady = false;

    private boolean granted(String permission) {
        return ContextCompat.checkSelfPermission(getContext(), permission)
            == PackageManager.PERMISSION_GRANTED;
    }

    private boolean accessibilityEnabled(Context context) {
        // Verdade pelo sistema: serviço habilitado na lista oficial.
        try {
            AccessibilityManager manager = (AccessibilityManager)
                context.getSystemService(Context.ACCESSIBILITY_SERVICE);
            if (manager != null) {
                List<AccessibilityServiceInfo> enabled = manager
                    .getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK);
                for (AccessibilityServiceInfo info : enabled) {
                    ServiceInfo service = info.getResolveInfo().serviceInfo;
                    if (context.getPackageName().equals(service.packageName)
                            && MagnataAccessibilityService.class.getName().equals(service.name)) {
                        return true;
                    }
                }
            }
        } catch (Exception ignored) {}
        String enabled = Settings.Secure.getString(
            context.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        if (enabled == null) return false;
        ComponentName expected = new ComponentName(context, MagnataAccessibilityService.class);
        for (String entry : enabled.split(":")) {
            ComponentName parsed = ComponentName.unflattenFromString(entry.trim());
            if (expected.equals(parsed)) return true;
        }
        return false;
    }

    private boolean notificationAccessEnabled(Context context) {
        String enabled = Settings.Secure.getString(
            context.getContentResolver(), "enabled_notification_listeners");
        if (enabled == null) return false;
        for (String entry : enabled.split(":")) {
            ComponentName parsed = ComponentName.unflattenFromString(entry.trim());
            if (parsed != null && context.getPackageName().equals(parsed.getPackageName())) {
                return true;
            }
        }
        return false;
    }

    @PluginMethod
    public void status(PluginCall call) {
        Context context = getContext();
        JSObject result = new JSObject();
        result.put("overlay", Settings.canDrawOverlays(context));
        result.put("accessibility", MagnataAccessibilityService.instance != null
            || accessibilityEnabled(context));
        result.put("notificationAccess", notificationAccessEnabled(context));
        result.put("microphone", granted(Manifest.permission.RECORD_AUDIO));
        // Diagnóstico real: permissão concedida mas uso negado pelo
        // sistema (microfone "só durante o uso" em segundo plano).
        boolean micUseAllowed = false;
        try {
            AppOpsManager ops = (AppOpsManager) context.getSystemService(Context.APP_OPS_SERVICE);
            micUseAllowed = ops != null && ops.checkOpNoThrow(
                AppOpsManager.OPSTR_RECORD_AUDIO, Process.myUid(), context.getPackageName())
                == AppOpsManager.MODE_ALLOWED;
        } catch (Exception ignored) {}
        result.put("microphoneUseAllowed", micUseAllowed);
        result.put("notifications", Build.VERSION.SDK_INT < 33
            || granted(Manifest.permission.POST_NOTIFICATIONS));
        result.put("camera", granted(Manifest.permission.CAMERA));
        // Diagnóstico do voando (v16): última transcrição, comando,
        // ação e erro exato, para a seção mostrar sem chute.
        SharedPreferences prefs = context.getSharedPreferences(
            MagnataAccessibilityService.PREFS, Context.MODE_PRIVATE);
        result.put("lastTranscript", prefs.getString("last_transcript", ""));
        result.put("lastCommand", prefs.getString("last_command", ""));
        result.put("lastAction", prefs.getString("last_action", ""));
        result.put("lastError", prefs.getString("last_error", ""));
        result.put("micSource", prefs.getString("mic_source_ok", ""));
        call.resolve(result);
    }

    @PluginMethod
    public void requestOverlay(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                Uri.parse("package:" + getContext().getPackageName()));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Não consegui abrir a tela de sobrepor outros apps deste aparelho.");
        }
    }

    @PluginMethod
    public void requestAccessibility(PluginCall call) {
        // Tela de acessibilidade do Android; lá o cliente toca em
        // "MAGNATA vendo a tela" e liga. Se o aparelho recusar a
        // tela, erro honesto em vez de botão que "não faz nada".
        try {
            Intent intent = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Não consegui abrir a tela de acessibilidade deste aparelho.");
        }
    }

    @PluginMethod
    public void requestNotificationAccess(PluginCall call) {
        try {
            Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(intent);
            call.resolve();
        } catch (Exception e) {
            call.reject("Não consegui abrir a tela de acesso a notificações deste aparelho.");
        }
    }

    @PluginMethod
    public void startOverlay(PluginCall call) {
        Context context = getContext();
        if (!Settings.canDrawOverlays(context)) {
            call.reject("Permissão de sobrepor outros apps ainda não aceita.");
            return;
        }
        Intent intent = new Intent(context, MagnataOverlayService.class);
        // Sessão do próprio usuário para o rosto flutuante conversar
        // com o mesmo cérebro/voz fora do app. Vai só na memória do
        // serviço (nunca gravada em arquivo, nunca chave de API).
        try {
            String url = getBridge().getWebView().getUrl();
            if (url != null) {
                java.net.URL parsed = new java.net.URL(url);
                String origin = parsed.getProtocol() + "://" + parsed.getHost()
                    + (parsed.getPort() > 0 ? ":" + parsed.getPort() : "");
                intent.putExtra(MagnataOverlayService.EXTRA_SERVER_URL, origin);
                String cookie = CookieManager.getInstance().getCookie(origin);
                if (cookie != null) intent.putExtra(MagnataOverlayService.EXTRA_COOKIE, cookie);
            }
        } catch (Exception ignored) {}
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent);
            } else {
                context.startService(intent);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Não consegui ligar o MAGNATA voando agora. Confira as permissões acima e tente de novo.");
        }
    }

    // Pedido de permissão só resolve DEPOIS da resposta do cliente:
    // antes resolvia na hora e a tela relia "desligado" mesmo aceitando.
    @PluginMethod
    public void requestMicrophone(PluginCall call) {
        if (granted(Manifest.permission.RECORD_AUDIO)) {
            call.resolve();
            return;
        }
        requestPermissionForAlias("microphone", call, "permissionAnswered");
    }

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || granted(Manifest.permission.POST_NOTIFICATIONS)) {
            call.resolve();
            return;
        }
        requestPermissionForAlias("notifications", call, "permissionAnswered");
    }

    @PermissionCallback
    private void permissionAnswered(PluginCall call) {
        call.resolve();
    }

    /**
     * Controle do celular de dentro do app (v16): mesma execução do
     * rosto flutuante, com resultado ou motivo exato de volta.
     */
    @PluginMethod
    public void runPhoneCommand(PluginCall call) {
        String command = call.getString("command", "");
        main.post(() -> {
            MagnataPhoneControl.Result result =
                MagnataPhoneControl.run(getContext(), command);
            JSObject out = new JSObject();
            out.put("done", result.done);
            out.put("reply", result.reply);
            out.put("error", result.error);
            call.resolve(out);
        });
    }

    @PluginMethod
    public void stopOverlay(PluginCall call) {
        getContext().stopService(new Intent(getContext(), MagnataOverlayService.class));
        call.resolve();
    }

    // ---------- Escuta nativa dentro do app ----------
    // Grava o microfone no app e o servidor transcreve: o
    // SpeechRecognizer do A06 devolvia erro 9 (permissão) mesmo com
    // microfone aceito (29/12/2026). Um dono do microfone por vez:
    // quem grava aqui é o painel; o voando só grava fora do app.

    private void emitSpeech(String type, String transcript, String error, String audioBase64) {
        emitSpeech(type, transcript, error, audioBase64, null);
    }

    private void emitSpeech(String type, String transcript, String error,
            String audioBase64, String source) {
        JSObject event = new JSObject();
        event.put("type", type);
        if (transcript != null) event.put("transcript", transcript);
        if (error != null) event.put("error", error);
        if (audioBase64 != null) event.put("audioBase64", audioBase64);
        // Fonte de microfone em uso (v21): diagnóstico mostra qual
        // rota funcionou quando outra vinha muda.
        if (source != null && !source.isEmpty()) event.put("source", source);
        notifyListeners("magnataSpeech", event);
    }

    private void beginRecording() {
        emitSpeech("start", null, null, null);
        recorder().start(new MagnataRecorder.Callback() {
            @Override public void onAudio(String wavBase64, String source) {
                main.post(() -> emitSpeech("audio", null, null, wavBase64, source));
            }
            @Override public void onSilence(String source) {
                main.post(() -> emitSpeech("end", null, null, null, source));
            }
            @Override public void onError(String code, String source) {
                main.post(() -> emitSpeech("error", null, code, null, source));
            }
        });
    }

    @PluginMethod
    public void startListening(PluginCall call) {
        main.post(() -> {
            if (recorder().isRecording()) {
                // Reinício limpo: resolver calado com uma gravação
                // velha/presa deixava o painel "ouvindo" sem ouvir.
                recorder().cancel();
            }
            if (!granted(Manifest.permission.RECORD_AUDIO)) {
                // Diálogo do Android na hora, sem mandar caçar linha
                // embaixo: aceitou, já começa a ouvir.
                requestPermissionForAlias("microphone", call, "microphoneAnswered");
                return;
            }
            beginRecording();
            call.resolve();
        });
    }

    @PermissionCallback
    private void microphoneAnswered(PluginCall call) {
        if (granted(Manifest.permission.RECORD_AUDIO)) {
            beginRecording();
        } else {
            emitSpeech("error", null, "not-allowed", null);
        }
        call.resolve();
    }

    @PluginMethod
    public void stopListening(PluginCall call) {
        recorder().cancel();
        call.resolve();
    }

    // Voz reserva do Android (pt-BR, grave, 1,2x) quando a voz do
    // servidor falhar: resposta falada nunca some em silêncio.
    @PluginMethod
    public void speakText(PluginCall call) {
        String text = call.getString("text", "");
        main.post(() -> {
            if (text == null || text.trim().isEmpty()) {
                call.reject("texto vazio");
                return;
            }
            Runnable speak = () -> {
                MagnataVoice.configure(tts);
                tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                    @Override public void onStart(String id) {}
                    @Override public void onDone(String id) { call.resolve(); }
                    @Override public void onError(String id) { call.reject("tts-erro"); }
                });
                int result = tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "magnata");
                if (result == TextToSpeech.ERROR) call.reject("tts-erro");
            };
            if (ttsReady && tts != null) {
                speak.run();
            } else {
                tts = new TextToSpeech(getContext(), status -> {
                    ttsReady = status == TextToSpeech.SUCCESS;
                    if (ttsReady) main.post(speak);
                    else call.reject("tts-indisponivel");
                });
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        recorder().cancel();
        if (tts != null) {
            try { tts.stop(); tts.shutdown(); } catch (Exception ignored) {}
            tts = null;
        }
        super.handleOnDestroy();
    }

    @PluginMethod
    public void lastContext(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(
            MagnataAccessibilityService.PREFS, Context.MODE_PRIVATE);
        JSObject result = new JSObject();
        result.put("screenText", prefs.getString("last_screen_text", ""));
        result.put("screenAt", prefs.getLong("last_screen_at", 0));
        result.put("notification", prefs.getString("last_notification", ""));
        result.put("notificationAt", prefs.getLong("last_notification_at", 0));
        call.resolve(result);
    }
}
