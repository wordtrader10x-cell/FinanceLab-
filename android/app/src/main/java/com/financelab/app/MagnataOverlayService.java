package com.financelab.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.graphics.PixelFormat;
import android.os.Build;
import android.os.IBinder;
import android.provider.Settings;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.WindowManager;
import android.widget.ImageView;

/**
 * MAGNATA voando por cima dos outros apps (Paulo, 28/12/2026).
 * Só roda com a permissão "sobrepor outros apps" aceita pelo cliente;
 * arrastar move, tocar abre o FinanceLab na conversa.
 */
public class MagnataOverlayService extends Service {
    private WindowManager windowManager;
    private ImageView face;
    private WindowManager.LayoutParams params;

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (!Settings.canDrawOverlays(this)) { stopSelf(); return START_NOT_STICKY; }
        startForeground(7, buildNotification());
        if (face == null) showFace();
        return START_STICKY;
    }

    private Notification buildNotification() {
        String channelId = "magnata-overlay";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                channelId, "MAGNATA assistente", NotificationManager.IMPORTANCE_LOW);
            getSystemService(NotificationManager.class).createNotificationChannel(channel);
        }
        Intent open = new Intent(this, MainActivity.class);
        PendingIntent pending = PendingIntent.getActivity(
            this, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, channelId)
            : new Notification.Builder(this);
        return builder
            .setContentTitle("MAGNATA")
            .setContentText("Assistente ativo. Toque para conversar.")
            .setSmallIcon(R.drawable.magnata_rosto)
            .setContentIntent(pending)
            .build();
    }

    private void showFace() {
        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        face = new ImageView(this);
        face.setImageResource(R.drawable.magnata_rosto);
        face.setContentDescription("MAGNATA, toque para conversar");
        int size = (int) (76 * getResources().getDisplayMetrics().density);
        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            : WindowManager.LayoutParams.TYPE_PHONE;
        params = new WindowManager.LayoutParams(
            size, size, type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT);
        params.gravity = Gravity.TOP | Gravity.START;
        params.x = 24;
        params.y = 240;
        face.setOnTouchListener(new android.view.View.OnTouchListener() {
            private int startX, startY;
            private float touchX, touchY;
            private long downAt;
            @Override
            public boolean onTouch(android.view.View v, MotionEvent event) {
                switch (event.getAction()) {
                    case MotionEvent.ACTION_DOWN:
                        startX = params.x; startY = params.y;
                        touchX = event.getRawX(); touchY = event.getRawY();
                        downAt = System.currentTimeMillis();
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        params.x = startX + (int) (event.getRawX() - touchX);
                        params.y = startY + (int) (event.getRawY() - touchY);
                        windowManager.updateViewLayout(face, params);
                        return true;
                    case MotionEvent.ACTION_UP:
                        boolean tap = System.currentTimeMillis() - downAt < 250
                            && Math.abs(event.getRawX() - touchX) < 24
                            && Math.abs(event.getRawY() - touchY) < 24;
                        if (tap) {
                            Intent open = new Intent(MagnataOverlayService.this, MainActivity.class);
                            open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(open);
                        }
                        return true;
                    default:
                        return false;
                }
            }
        });
        windowManager.addView(face, params);
    }

    @Override
    public void onDestroy() {
        if (face != null && windowManager != null) {
            try { windowManager.removeView(face); } catch (Exception ignored) {}
            face = null;
        }
        super.onDestroy();
    }
}
