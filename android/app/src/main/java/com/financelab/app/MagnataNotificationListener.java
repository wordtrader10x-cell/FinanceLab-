package com.financelab.app;

import android.content.SharedPreferences;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

/**
 * Lê notificações (ex.: aviso de Pix) só se o cliente autorizar o
 * acesso a notificações nas Configurações. Guarda a última, no aparelho.
 */
public class MagnataNotificationListener extends NotificationListenerService {
    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        Bundle extras = sbn.getNotification().extras;
        CharSequence title = extras.getCharSequence("android.title");
        CharSequence text = extras.getCharSequence("android.text");
        if (title == null && text == null) return;
        SharedPreferences prefs = getSharedPreferences(MagnataAccessibilityService.PREFS, MODE_PRIVATE);
        prefs.edit()
            .putString("last_notification", (title == null ? "" : title) + " — " + (text == null ? "" : text))
            .putLong("last_notification_at", System.currentTimeMillis())
            .apply();
    }
}
