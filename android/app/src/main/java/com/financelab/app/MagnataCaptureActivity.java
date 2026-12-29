package com.financelab.app;

import android.app.Activity;
import android.content.Intent;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Bundle;

/**
 * Pede o consentimento de captura de tela do Android (obrigatório,
 * a cada sessão de captura) e entrega o resultado ao serviço do
 * MAGNATA voando. Sem aceite, nada é capturado.
 */
public class MagnataCaptureActivity extends Activity {
    private static final int REQUEST_CAPTURE = 41;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        MediaProjectionManager manager =
            (MediaProjectionManager) getSystemService(MEDIA_PROJECTION_SERVICE);
        if (manager == null) { finish(); return; }
        Intent consent = Build.VERSION.SDK_INT >= 34
            ? manager.createScreenCaptureIntent(
                android.media.projection.MediaProjectionConfig.createConfigForDefaultDisplay())
            : manager.createScreenCaptureIntent();
        startActivityForResult(consent, REQUEST_CAPTURE);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQUEST_CAPTURE && resultCode != RESULT_OK) {
            Intent service = new Intent(this, MagnataOverlayService.class);
            service.setAction(MagnataOverlayService.ACTION_CAPTURE_DENIED);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(service);
            } else {
                startService(service);
            }
        }
        if (requestCode == REQUEST_CAPTURE && resultCode == RESULT_OK && data != null) {
            Intent service = new Intent(this, MagnataOverlayService.class);
            service.setAction(MagnataOverlayService.ACTION_CAPTURE_GRANTED);
            service.putExtra("resultCode", resultCode);
            service.putExtra("resultData", data);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(service);
            } else {
                startService(service);
            }
        }
        finish();
    }
}
