package com.financelab.app;

import android.Manifest;
import android.accessibilityservice.AccessibilityServiceInfo;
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
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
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
import java.util.ArrayList;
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
    private SpeechRecognizer recognizer;
    private boolean listening = false;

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
        result.put("notifications", Build.VERSION.SDK_INT < 33
            || granted(Manifest.permission.POST_NOTIFICATIONS));
        result.put("camera", granted(Manifest.permission.CAMERA));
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

    @PluginMethod
    public void stopOverlay(PluginCall call) {
        getContext().stopService(new Intent(getContext(), MagnataOverlayService.class));
        call.resolve();
    }

    // ---------- Escuta nativa dentro do app ----------

    private void emitSpeech(String type, String transcript, String error) {
        JSObject event = new JSObject();
        event.put("type", type);
        if (transcript != null) event.put("transcript", transcript);
        if (error != null) event.put("error", error);
        notifyListeners("magnataSpeech", event);
    }

    private String firstResult(Bundle results) {
        ArrayList<String> heard = results == null ? null
            : results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        return heard == null || heard.isEmpty() ? "" : heard.get(0).trim();
    }

    private SpeechRecognizer recognizer() {
        if (recognizer == null) {
            recognizer = SpeechRecognizer.createSpeechRecognizer(getContext());
            recognizer.setRecognitionListener(new RecognitionListener() {
                @Override public void onReadyForSpeech(Bundle p) {
                    listening = true;
                    emitSpeech("start", null, null);
                }
                @Override public void onBeginningOfSpeech() {}
                @Override public void onRmsChanged(float v) {}
                @Override public void onBufferReceived(byte[] b) {}
                @Override public void onEndOfSpeech() {}
                @Override public void onPartialResults(Bundle p) {
                    String text = firstResult(p);
                    if (!text.isEmpty()) emitSpeech("partial", text, null);
                }
                @Override public void onEvent(int t, Bundle p) {}
                @Override public void onError(int error) {
                    listening = false;
                    // Código exato, sem traduzir para "sem permissão"
                    // quando não é: 9 = microfone negado de verdade.
                    String code;
                    switch (error) {
                        case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                            code = "not-allowed"; break;
                        case SpeechRecognizer.ERROR_NO_MATCH:
                            code = "no-match"; break;
                        case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
                            code = "no-speech"; break;
                        case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
                            code = "busy"; break;
                        case SpeechRecognizer.ERROR_NETWORK:
                        case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
                            code = "network"; break;
                        case SpeechRecognizer.ERROR_AUDIO:
                            code = "audio"; break;
                        case SpeechRecognizer.ERROR_CLIENT:
                            code = "client"; break;
                        default:
                            code = "erro-" + error; break;
                    }
                    emitSpeech("error", null, code);
                }
                @Override public void onResults(Bundle results) {
                    listening = false;
                    String text = firstResult(results);
                    if (!text.isEmpty()) emitSpeech("final", text, null);
                    emitSpeech("end", null, null);
                }
            });
        }
        return recognizer;
    }

    @PluginMethod
    public void startListening(PluginCall call) {
        main.post(() -> {
            if (!granted(Manifest.permission.RECORD_AUDIO)) {
                emitSpeech("error", null, "not-allowed");
                call.resolve();
                return;
            }
            if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
                emitSpeech("error", null, "service-not-allowed");
                call.resolve();
                return;
            }
            if (listening) {
                call.resolve();
                return;
            }
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-BR");
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            // Espera concluir: silêncio maior antes de fechar a fala
            // (o painel ainda segura ~2s antes de enviar).
            intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2000);
            intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 2000);
            intent.putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 1500);
            try {
                listening = true;
                recognizer().startListening(intent);
            } catch (Exception e) {
                listening = false;
                emitSpeech("error", null, "busy");
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void stopListening(PluginCall call) {
        main.post(() -> {
            listening = false;
            if (recognizer != null) {
                try { recognizer.cancel(); } catch (Exception ignored) {}
            }
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        if (recognizer != null) {
            try { recognizer.destroy(); } catch (Exception ignored) {}
            recognizer = null;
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
