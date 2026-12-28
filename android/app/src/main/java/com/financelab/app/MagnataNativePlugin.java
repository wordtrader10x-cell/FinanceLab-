package com.financelab.app;

import android.Manifest;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.webkit.CookieManager;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

/**
 * Ponte do FinanceLab (web) com o MAGNATA nativo do APK: permissões uma
 * por uma, com botão, só o que o cliente aceitar (Paulo, 28/12/2026).
 */
@CapacitorPlugin(name = "MagnataNative", permissions = {
    @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }),
    @Permission(alias = "camera", strings = { Manifest.permission.CAMERA }),
    @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
})
public class MagnataNativePlugin extends Plugin {

    private boolean accessibilityEnabled(Context context) {
        String enabled = Settings.Secure.getString(
            context.getContentResolver(), Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
        if (enabled == null) return false;
        ComponentName expected = new ComponentName(context, MagnataAccessibilityService.class);
        return enabled.contains(expected.flattenToString())
            || enabled.contains(expected.flattenToShortString());
    }

    private boolean notificationAccessEnabled(Context context) {
        String enabled = Settings.Secure.getString(
            context.getContentResolver(), "enabled_notification_listeners");
        return enabled != null && enabled.contains(context.getPackageName());
    }

    @PluginMethod
    public void status(PluginCall call) {
        Context context = getContext();
        JSObject result = new JSObject();
        result.put("overlay", Settings.canDrawOverlays(context));
        result.put("accessibility", accessibilityEnabled(context));
        result.put("notificationAccess", notificationAccessEnabled(context));
        result.put("microphone", ContextCompat.checkSelfPermission(
            context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED);
        result.put("camera", ContextCompat.checkSelfPermission(
            context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED);
        call.resolve(result);
    }

    @PluginMethod
    public void requestOverlay(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:" + getContext().getPackageName()));
        getActivity().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void requestAccessibility(PluginCall call) {
        getActivity().startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
        call.resolve();
    }

    @PluginMethod
    public void requestNotificationAccess(PluginCall call) {
        getActivity().startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
        call.resolve();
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
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.startForegroundService(intent);
        } else {
            context.startService(intent);
        }
        call.resolve();
    }

    @PluginMethod
    public void requestMicrophone(PluginCall call) {
        ActivityCompat.requestPermissions(getActivity(),
            new String[] { Manifest.permission.RECORD_AUDIO }, 42);
        call.resolve();
    }

    @PluginMethod
    public void stopOverlay(PluginCall call) {
        getContext().stopService(new Intent(getContext(), MagnataOverlayService.class));
        call.resolve();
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
