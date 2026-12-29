package com.financelab.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.Image;
import android.media.ImageReader;
import android.media.MediaPlayer;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.provider.Settings;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.util.Base64;
import android.util.DisplayMetrics;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.WindowManager;
import android.widget.ImageView;
import android.widget.Toast;
import androidx.core.content.ContextCompat;
import java.io.BufferedReader;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * MAGNATA assistente pessoal voando por cima dos outros apps
 * (Paulo, 28/12/2026). Toque no rosto = ligar/desligar a conversa
 * por voz SEM abrir o FinanceLab: escuta, manda para o mesmo
 * cérebro/voz do FinanceLab (sessão do próprio usuário, nenhuma
 * chave no aparelho), executa ordens no painel pelo servidor e
 * responde falando a 1,2x. Depois da resposta volta a ouvir —
 * ligação contínua até tocar de novo. Arrastar move; toque longo
 * abre o FinanceLab.
 *
 * Ver a tela: texto/estrutura via acessibilidade (se aceita) vai
 * junto da conversa; captura de imagem só com consentimento de
 * captura de tela do Android, pedido na hora em que ele pergunta
 * pela tela — nada é capturado escondido.
 */
public class MagnataOverlayService extends Service {
    public static final String EXTRA_SERVER_URL = "serverUrl";
    public static final String EXTRA_COOKIE = "cookie";
    public static final String ACTION_CAPTURE_GRANTED = "com.financelab.app.CAPTURE_GRANTED";
    public static final String ACTION_CAPTURE_DENIED = "com.financelab.app.CAPTURE_DENIED";

    private WindowManager windowManager;
    private ImageView face;
    private WindowManager.LayoutParams params;
    private final Handler main = new Handler(Looper.getMainLooper());

    private String serverUrl;
    private String cookie;
    private boolean callActive = false;
    private boolean speaking = false;
    private final MagnataRecorder recorder = new MagnataRecorder("voando", this);
    private TextToSpeech tts;
    private MediaPlayer player;
    private int silenceCycles = 0;

    private MediaProjection projection;
    private VirtualDisplay virtualDisplay;
    private ImageReader imageReader;
    private String pendingScreenQuestion;
    private String captureDeclinedFor;

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (!Settings.canDrawOverlays(this)) { stopSelf(); return START_NOT_STICKY; }
        if (intent != null) {
            if (intent.hasExtra(EXTRA_SERVER_URL)) serverUrl = intent.getStringExtra(EXTRA_SERVER_URL);
            if (intent.hasExtra(EXTRA_COOKIE)) cookie = intent.getStringExtra(EXTRA_COOKIE);
            if (ACTION_CAPTURE_GRANTED.equals(intent.getAction())) {
                startProjection(intent);
            }
            if (ACTION_CAPTURE_DENIED.equals(intent.getAction())) {
                // Sem aceite: responde com o texto da acessibilidade
                // ou honestamente que não está vendo — sem pedir de novo.
                String question = pendingScreenQuestion;
                pendingScreenQuestion = null;
                captureDeclinedFor = question;
                if (question != null) askServer(question, null);
                else main.post(() -> listen());
            }
        }
        startForegroundTyped("Assistente ativo. Toque no MAGNATA para conversar.");
        if (face == null) {
            try {
                showFace();
            } catch (Exception e) {
                toast("MAGNATA: não consegui voar por cima agora. Confira a permissão de sobrepor outros apps.");
                stopSelf();
                return START_NOT_STICKY;
            }
        }
        return START_STICKY;
    }

    /**
     * Tipo do serviço em primeiro plano conforme o que está aceito
     * DE VERDADE agora: declarar microfone/captura sem a permissão/
     * consentimento faz o Android 14+ derrubar o serviço ao ligar —
     * o rosto nunca aparecia (A06, 29/12/2026). Base é specialUse;
     * microfone entra se aceito; captura só depois do consentimento.
     */
    private void startForegroundTyped(String text) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            startForeground(7, buildNotification(text));
            return;
        }
        int type = ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED) {
            type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
        }
        if (projection != null) {
            type |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION;
        }
        try {
            startForeground(7, buildNotification(text), type);
        } catch (Exception e) {
            // Nunca morrer em silêncio: tenta só com o tipo base.
            try {
                startForeground(7, buildNotification(text),
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } catch (Exception ignored) {}
        }
    }

    private Notification buildNotification(String text) {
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
            .setContentText(text)
            .setSmallIcon(R.drawable.magnata_rosto)
            .setContentIntent(pending)
            .setOngoing(true)
            .build();
    }

    private void notifyStatus(String text) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) nm.notify(7, buildNotification(text));
    }

    private void toast(String text) {
        main.post(() -> Toast.makeText(this, text, Toast.LENGTH_LONG).show());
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
                        long held = System.currentTimeMillis() - downAt;
                        boolean still = Math.abs(event.getRawX() - touchX) < 24
                            && Math.abs(event.getRawY() - touchY) < 24;
                        if (still && held >= 600) {
                            Intent open = new Intent(MagnataOverlayService.this, MainActivity.class);
                            open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(open);
                        } else if (still) {
                            toggleCall();
                        }
                        return true;
                    default:
                        return false;
                }
            }
        });
        windowManager.addView(face, params);
    }

    // ---------- Ligação contínua fora do app ----------

    private void toggleCall() {
        if (callActive) {
            endCall("Conversa encerrada. Toque no MAGNATA para falar de novo.");
            return;
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                != PackageManager.PERMISSION_GRANTED) {
            toast("MAGNATA: falta aceitar o microfone no FinanceLab, em \"MAGNATA voando\".");
            return;
        }
        if (serverUrl == null || cookie == null || cookie.isEmpty()) {
            toast("MAGNATA: abra o FinanceLab, entre na conta e ligue o MAGNATA voando de novo.");
            return;
        }
        callActive = true;
        silenceCycles = 0;
        notifyStatus("MAGNATA ouvindo. Fale; toque nele para encerrar.");
        toast("MAGNATA ouvindo. Pode falar.");
        listen();
    }

    private void endCall(String message) {
        callActive = false;
        speaking = false;
        recorder.cancel();
        if (tts != null) { try { tts.stop(); } catch (Exception ignored) {} }
        if (player != null) { try { player.stop(); } catch (Exception ignored) {} }
        notifyStatus("Assistente ativo. Toque no MAGNATA para conversar.");
        if (message != null) toast(message);
    }

    private void listen() {
        if (!callActive || speaking || recorder.isRecording()) return;
        // Dentro do FinanceLab quem ouve é o painel (v20): o voando
        // gravando junto segurava o microfone e o painel não ouvia
        // nada, sem erro. Espera o app sair da frente.
        if (MainActivity.foreground || MagnataRecorder.panelRecentlyActive()) {
            main.postDelayed(() -> listen(), 2000);
            return;
        }
        // Grava no app, servidor transcreve (SpeechRecognizer do
        // A06 devolvia erro 9 com microfone aceito, 29/12/2026).
        recorder.start(new MagnataRecorder.Callback() {
            @Override public void onAudio(String wavBase64, String source) {
                MagnataPhoneControl.noteDiagnostic(
                    MagnataOverlayService.this, "mic_source_ok", source);
                silenceCycles = 0;
                if (callActive) askServerAudio(wavBase64);
            }
            @Override public void onSilence(String source) {
                if (!callActive || speaking) return;
                // v19 (Paulo: "responde por uns instantes e para"):
                // silêncio NÃO encerra a conversa. Segue ouvindo até
                // ele tocar para encerrar ou mandar desligar.
                silenceCycles++;
                main.postDelayed(() -> listen(), 400);
            }
            @Override public void onError(String code, String source) {
                if (source != null && !source.isEmpty()) {
                    MagnataPhoneControl.noteDiagnostic(
                        MagnataOverlayService.this, "last_mic_sources", source);
                }
                // Erro transitório de escuta também não derruba a
                // conversa: registra o erro exato e tenta de novo.
                MagnataPhoneControl.noteDiagnostic(
                    MagnataOverlayService.this, "last_error", "escuta-" + code);
                if (!callActive || speaking) return;
                long wait = code != null && code.startsWith("microfone-") ? 5000 : 1500;
                main.postDelayed(() -> listen(), wait);
            }
        });
    }

    private void handleHeard(String text) {
        String lower = text.toLowerCase(Locale.ROOT);
        if (lower.matches(".*\\b(desliga|encerra|encerrar|para de ouvir|tchau magnata)\\b.*")) {
            endCall("Conversa encerrada. Toque no MAGNATA para falar de novo.");
            return;
        }
        boolean asksScreen = lower.contains("tela") || lower.contains("o que voce ve")
            || lower.contains("o que você vê") || lower.contains("esta vendo")
            || lower.contains("está vendo");
        if (asksScreen && projection == null) {
            // Captura de imagem só com consentimento do Android, na hora.
            pendingScreenQuestion = text;
            toast("MAGNATA: aceite a captura de tela para eu ver esta tela.");
            Intent consent = new Intent(this, MagnataCaptureActivity.class);
            consent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(consent);
            return;
        }
        if (asksScreen && projection != null) {
            captureAndAsk(text);
            return;
        }
        askServer(text, null);
    }

    // ---------- Captura de tela com consentimento ----------

    private void startProjection(Intent data) {
        try {
            MediaProjectionManager manager =
                (MediaProjectionManager) getSystemService(MEDIA_PROJECTION_SERVICE);
            int resultCode = data.getIntExtra("resultCode", 0);
            Intent resultData = Build.VERSION.SDK_INT >= 33
                ? data.getParcelableExtra("resultData", Intent.class)
                : data.getParcelableExtra("resultData");
            if (manager == null || resultData == null) {
                if (pendingScreenQuestion != null) askServer(pendingScreenQuestion, null);
                pendingScreenQuestion = null;
                return;
            }
            projection = manager.getMediaProjection(resultCode, resultData);
            startForegroundTyped("MAGNATA vendo a tela com seu aceite. Toque nele para conversar.");
            projection.registerCallback(new MediaProjection.Callback() {
                @Override public void onStop() {
                    projection = null;
                    if (virtualDisplay != null) { virtualDisplay.release(); virtualDisplay = null; }
                }
            }, main);
            String question = pendingScreenQuestion;
            pendingScreenQuestion = null;
            if (question != null) {
                main.postDelayed(() -> captureAndAsk(question), 600);
            }
        } catch (Exception e) {
            String question = pendingScreenQuestion;
            pendingScreenQuestion = null;
            if (question != null) askServer(question, null);
        }
    }

    private void captureAndAsk(String question) {
        try {
            DisplayMetrics metrics = getResources().getDisplayMetrics();
            int width = metrics.widthPixels;
            int height = metrics.heightPixels;
            int density = metrics.densityDpi;
            if (imageReader != null) imageReader.close();
            imageReader = ImageReader.newInstance(width, height, PixelFormat.RGBA_8888, 2);
            if (virtualDisplay != null) virtualDisplay.release();
            virtualDisplay = projection.createVirtualDisplay(
                "magnata-tela", width, height, density,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                imageReader.getSurface(), null, main);
            imageReader.setOnImageAvailableListener(reader -> {
                Image image = null;
                try {
                    image = reader.acquireLatestImage();
                    if (image == null) return;
                    Image.Plane plane = image.getPlanes()[0];
                    ByteBuffer buffer = plane.getBuffer();
                    int pixelStride = plane.getPixelStride();
                    int rowStride = plane.getRowStride();
                    int rowPadding = rowStride - pixelStride * width;
                    Bitmap bitmap = Bitmap.createBitmap(
                        width + rowPadding / pixelStride, height, Bitmap.Config.ARGB_8888);
                    bitmap.copyPixelsFromBuffer(buffer);
                    Bitmap cropped = Bitmap.createBitmap(bitmap, 0, 0, width, height);
                    Bitmap scaled = Bitmap.createScaledBitmap(
                        cropped, Math.min(720, width),
                        (int) (height * (Math.min(720, width) / (float) width)), true);
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    scaled.compress(Bitmap.CompressFormat.JPEG, 70, out);
                    String dataUrl = "data:image/jpeg;base64,"
                        + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
                    reader.setOnImageAvailableListener(null, null);
                    // v24: bitmaps de tela cheia sem reciclar estouram
                    // a memória e o Android fecha o app com aviso de bug.
                    if (scaled != cropped) scaled.recycle();
                    if (cropped != bitmap) cropped.recycle();
                    bitmap.recycle();
                    askServer(question, dataUrl);
                } catch (Exception e) {
                    askServer(question, null);
                } finally {
                    if (image != null) image.close();
                }
            }, main);
            main.postDelayed(() -> {
                // Sem imagem em 4s: responde com o texto da acessibilidade.
                if (imageReader != null) imageReader.setOnImageAvailableListener(null, null);
            }, 4000);
        } catch (Exception e) {
            askServer(question, null);
        }
    }

    // ---------- Cérebro/voz do FinanceLab ----------

    private void askServerAudio(String wavBase64) {
        askServer(null, null, wavBase64);
    }

    private void askServer(String text, String attachmentDataUrl) {
        askServer(text, attachmentDataUrl, null);
    }

    private void askServer(String text, String attachmentDataUrl, String audioBase64) {
        notifyStatus("MAGNATA pensando…");
        new Thread(() -> {
            try {
                // Contexto fresco a cada mensagem (v15): lê a janela
                // atual agora, com pacote e idade do dado.
                MagnataAccessibilityService a11y = MagnataAccessibilityService.instance;
                if (a11y != null) a11y.refreshNow();
                SharedPreferences prefs = getSharedPreferences(
                    MagnataAccessibilityService.PREFS, MODE_PRIVATE);
                String screenText = prefs.getString("last_screen_text", "");
                String screenPackage = prefs.getString("last_screen_package", "");
                long screenAt = prefs.getLong("last_screen_at", 0);
                long screenAgeMs = screenAt > 0 ? System.currentTimeMillis() - screenAt : Long.MAX_VALUE;
                if (screenAgeMs > 30_000) screenText = "";
                String notification = prefs.getString("last_notification", "");

                JSONObject body = new JSONObject();
                if (text != null) body.put("message", text);
                if (audioBase64 != null) body.put("audioBase64", audioBase64);
                body.put("month", new SimpleDateFormat("yyyy-MM", Locale.ROOT).format(new Date()));
                body.put("hour", Integer.parseInt(
                    new SimpleDateFormat("H", Locale.ROOT).format(new Date())));
                if (screenText != null && !screenText.isEmpty()) {
                    body.put("screenText", screenText);
                    if (screenPackage != null && !screenPackage.isEmpty())
                        body.put("screenPackage", screenPackage);
                    body.put("screenAgeMs", Math.min(screenAgeMs, 86_400_000L));
                }
                if (notification != null && !notification.isEmpty()) body.put("notification", notification);
                if (attachmentDataUrl != null) body.put("attachmentDataUrl", attachmentDataUrl);

                HttpURLConnection conn = (HttpURLConnection)
                    new URL(serverUrl + "/api/magnata/native").openConnection();
                conn.setRequestMethod("POST");
                conn.setConnectTimeout(15000);
                conn.setReadTimeout(60000);
                conn.setDoOutput(true);
                conn.setRequestProperty("Content-Type", "application/json");
                if (cookie != null) conn.setRequestProperty("Cookie", cookie);
                try (OutputStream os = conn.getOutputStream()) {
                    os.write(body.toString().getBytes("UTF-8"));
                }
                int code = conn.getResponseCode();
                if (code == 401) {
                    main.post(() -> endCall(
                        "Sua sessão venceu. Abra o FinanceLab, entre de novo e ligue o MAGNATA voando."));
                    return;
                }
                StringBuilder sb = new StringBuilder();
                try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                        code >= 200 && code < 300 ? conn.getInputStream() : conn.getErrorStream(),
                        "UTF-8"))) {
                    String line;
                    while ((line = reader.readLine()) != null) sb.append(line);
                }
                if (code < 200 || code >= 300) {
                    main.post(() -> {
                        toast("MAGNATA: não consegui responder agora. Tente de novo.");
                        listen();
                    });
                    return;
                }
                JSONObject json = new JSONObject(sb.toString());
                String reply = json.optString("reply", "");
                String spokenReply = json.optString("spokenReply", reply);
                String transcript = json.optString("transcript", "");
                if (!transcript.isEmpty()) {
                    MagnataPhoneControl.noteDiagnostic(this, "last_transcript", transcript);
                }
                String phoneCommand = json.optString("phoneCommand", "");
                // Pergunta de tela do celular: captura com consentimento
                // (o caminho de áudio não passava por handleHeard, então
                // a captura nunca era pedida — Paulo, 29/12/2026).
                if (attachmentDataUrl == null && asksPhoneScreen(transcript)
                        && !transcript.equals(captureDeclinedFor)) {
                    if (projection != null) {
                        main.post(() -> captureAndAsk(transcript));
                        return;
                    }
                    if (MagnataAccessibilityService.instance == null) {
                        // Sem acessibilidade e sem captura: a resposta
                        // honesta do servidor é a que vale.
                    } else {
                        pendingScreenQuestion = transcript;
                        main.post(() -> {
                            toast("MAGNATA: aceite a captura de tela para eu ver esta tela.");
                            Intent consent = new Intent(this, MagnataCaptureActivity.class);
                            consent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(consent);
                        });
                        return;
                    }
                }
                // Controle do celular: o servidor reconhece a ordem
                // (parser único) e o aparelho executa, confirmando
                // falando o resultado real ou o motivo exato (v16).
                if (!phoneCommand.isEmpty()) {
                    main.post(() -> runScreenCommand(phoneCommand));
                    return;
                }
                JSONArray audios = json.optJSONArray("audiosBase64");
                boolean voiceFailed = json.optBoolean("voiceFailed", true);
                double voiceRate = json.optDouble("voiceRate", 1.2);
                String mimeType = json.optString("mimeType", "audio/wav");
                main.post(() -> speakReply(spokenReply, audios, voiceFailed, voiceRate, mimeType));
            } catch (Exception e) {
                main.post(() -> {
                    toast("MAGNATA: sem conexão agora. Tente de novo.");
                    listen();
                });
            }
        }).start();
    }

    private boolean asksPhoneScreen(String transcript) {
        if (transcript == null) return false;
        String t = transcript.toLowerCase(Locale.ROOT);
        return t.contains("vendo") || t.contains("minha tela")
            || t.contains("tela do celular") || t.contains("nessa tela")
            || t.contains("nesta tela") || t.contains("o que estou fazendo")
            || t.contains("o que eu estou fazendo") || t.contains("o que voce ve")
            || t.contains("o que você vê") || t.contains("consegue ver");
    }

    /**
     * Controle real fora do app (Paulo, 29/12/2026): executa pelo
     * mesmo executor do painel e confirma falando o resultado ou o
     * motivo exato — nunca finge.
     */
    private void runScreenCommand(String command) {
        MagnataPhoneControl.Result result = MagnataPhoneControl.run(this, command);
        speakNative(result.reply);
    }

    private void speakReply(String reply, JSONArray audios, boolean voiceFailed, double voiceRate, String mimeType) {
        if (!callActive) return;
        notifyStatus(reply == null || reply.isEmpty() ? "MAGNATA ouvindo." : reply);
        if (voiceFailed || audios == null || audios.length() == 0) {
            // Voz reserva do Android: nunca calar a resposta, e nunca
            // entrar sem aviso (Paulo, 29/12/2026).
            toast("MAGNATA: voz principal falhou; usando a voz reserva do aparelho.");
            if (reply != null && !reply.isEmpty()) {
                speaking = true;
                speakNative(reply);
            } else {
                toast("MAGNATA: não consegui falar agora.");
                listen();
            }
            return;
        }
        speaking = true;
        playChunk(audios, 0, voiceRate, mimeType);
    }

    private void speakNative(String reply) {
        Runnable speak = () -> {
            MagnataVoice.configure(tts);
            tts.setOnUtteranceProgressListener(new UtteranceProgressListener() {
                @Override public void onStart(String id) {}
                @Override public void onDone(String id) {
                    main.post(() -> {
                        speaking = false;
                        notifyStatus("MAGNATA ouvindo. Fale; toque nele para encerrar.");
                        listen();
                    });
                }
                @Override public void onError(String id) {
                    main.post(() -> { speaking = false; toast(reply); listen(); });
                }
            });
            if (tts.speak(reply, TextToSpeech.QUEUE_FLUSH, null, "magnata") == TextToSpeech.ERROR) {
                speaking = false;
                toast(reply);
                listen();
            }
        };
        if (tts != null) {
            speak.run();
        } else {
            tts = new TextToSpeech(this, status -> {
                if (status == TextToSpeech.SUCCESS) main.post(speak);
                else main.post(() -> { speaking = false; toast(reply); listen(); });
            });
        }
    }

    private void playChunk(JSONArray audios, int index, double voiceRate, String mimeType) {
        if (!callActive) { speaking = false; return; }
        if (index >= audios.length()) {
            speaking = false;
            notifyStatus("MAGNATA ouvindo. Fale; toque nele para encerrar.");
            listen();
            return;
        }
        try {
            byte[] wav = Base64.decode(audios.getString(index), Base64.DEFAULT);
            String extension = mimeType != null && mimeType.contains("mpeg") ? ".mp3" : ".wav";
            File file = new File(getCacheDir(), "magnata-voz-" + index + extension);
            try (FileOutputStream fos = new FileOutputStream(file)) { fos.write(wav); }
            if (player != null) { player.release(); }
            player = new MediaPlayer();
            player.setDataSource(file.getAbsolutePath());
            player.setOnPreparedListener(mp -> {
                try {
                    mp.setPlaybackParams(mp.getPlaybackParams().setSpeed((float) voiceRate));
                } catch (Exception ignored) {}
                mp.start();
            });
            player.setOnCompletionListener(mp -> playChunk(audios, index + 1, voiceRate, mimeType));
            player.setOnErrorListener((mp, what, extra) -> {
                playChunk(audios, index + 1, voiceRate, mimeType);
                return true;
            });
            player.prepareAsync();
        } catch (Exception e) {
            playChunk(audios, index + 1, voiceRate, mimeType);
        }
    }

    @Override
    public void onDestroy() {
        callActive = false;
        recorder.cancel();
        if (tts != null) { try { tts.stop(); tts.shutdown(); } catch (Exception ignored) {} }
        if (player != null) { try { player.release(); } catch (Exception ignored) {} }
        if (virtualDisplay != null) virtualDisplay.release();
        if (projection != null) projection.stop();
        if (face != null && windowManager != null) {
            try { windowManager.removeView(face); } catch (Exception ignored) {}
            face = null;
        }
        super.onDestroy();
    }
}
