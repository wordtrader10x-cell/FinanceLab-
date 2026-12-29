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
import android.provider.AlarmClock;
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
    private final MagnataRecorder recorder = new MagnataRecorder();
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
        // Grava no app, servidor transcreve (SpeechRecognizer do
        // A06 devolvia erro 9 com microfone aceito, 29/12/2026).
        recorder.start(new MagnataRecorder.Callback() {
            @Override public void onAudio(String wavBase64) {
                if (callActive) askServerAudio(wavBase64);
            }
            @Override public void onSilence() {
                if (!callActive || speaking) return;
                silenceCycles++;
                if (silenceCycles >= 6) {
                    main.post(() -> endCall("Fiquei em silêncio por aqui. Toque no MAGNATA para falar de novo."));
                    return;
                }
                main.postDelayed(() -> listen(), 400);
            }
            @Override public void onError(String code) {
                main.post(() -> endCall("Não consegui ouvir agora (erro " + code + "). Toque no MAGNATA para tentar de novo."));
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
                String transcript = json.optString("transcript", "");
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
                String screenCommand = screenCommandOf(transcript);
                if (screenCommand != null) {
                    main.post(() -> runScreenCommand(screenCommand));
                    return;
                }
                JSONArray audios = json.optJSONArray("audiosBase64");
                boolean voiceFailed = json.optBoolean("voiceFailed", true);
                main.post(() -> speakReply(reply, audios, voiceFailed));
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
     * Controle real fora do app (Paulo, 29/12/2026): tudo que ele faz
     * na mão no celular, o MAGNATA faz por comando de voz na chamada,
     * em tempo real. Executa de verdade e só confirma depois; se não
     * conseguir, diz o motivo — nunca finge.
     */
    private String screenCommandOf(String transcript) {
        if (transcript == null) return null;
        String t = transcript.toLowerCase(Locale.ROOT);
        boolean order = t.matches(".*\\b(abre|abrir|abra|liga|ligar|inicia|iniciar|coloca|colocar|poe|põe|manda|vai|volta|voltar|toca|tocar|clica|clicar|rola|rolar|desce|descer|sobe|subir|mostra|mostrar)\\b.*");
        if (!order) return null;
        if (t.contains("despertador") || t.contains("alarme")) return "alarme:" + t;
        if (t.contains("menu de ferramentas") || t.contains("gaveta") || t.contains("todos os apps")
                || t.contains("menu de aplicativos") || t.contains("lista de aplicativos"))
            return "menu-apps";
        if (t.matches(".*\\b(rola|rolar|desce|descer)\\b.*(baixo|tela)?.*")
                && (t.contains("baixo") || t.contains("rola") || t.contains("desce")))
            return "rolar-baixo";
        if (t.matches(".*\\b(rola|rolar|sobe|subir)\\b.*") && (t.contains("cima") || t.contains("sobe")))
            return "rolar-cima";
        java.util.regex.Matcher open = java.util.regex.Pattern
            .compile("(?:abre|abrir|abra|inicia|iniciar|liga|ligar)(?:\\s+o|\\s+a)?\\s+(.+)")
            .matcher(t);
        if (open.find()) {
            String app = open.group(1).trim().replaceAll("[.!?]+$", "");
            if (appPackageOf(app) != null) return "abrir-app:" + app;
        }
        if (t.contains("tela inicial") || t.matches(".*\\b(inicio|início|home)\\b.*")) return "inicio";
        if (t.contains("recente")) return "recentes";
        if (t.contains("notifica")) return "notificacoes";
        if (t.matches(".*\\b(volta|voltar)\\b.*")) return "voltar";
        java.util.regex.Matcher m = java.util.regex.Pattern
            .compile("(?:toca|tocar|clica|clicar|aperte|aperta)(?:\\s+em|\\s+no|\\s+na)?\\s+(.+)")
            .matcher(t);
        if (m.find()) return "tocar:" + m.group(1).trim().replaceAll("[.!?]+$", "");
        return null;
    }

    private String appPackageOf(String app) {
        String a = app.toLowerCase(Locale.ROOT);
        if (a.contains("whatsapp") || a.contains("whats")) return "com.whatsapp";
        if (a.contains("instagram")) return "com.instagram.android";
        if (a.contains("youtube")) return "com.google.android.youtube";
        if (a.contains("chrome") || a.contains("navegador")) return "com.android.chrome";
        if (a.contains("configura")) return "com.android.settings";
        if (a.contains("facebook")) return "com.facebook.katana";
        if (a.contains("tiktok")) return "com.zhiliaoapp.musically";
        if (a.contains("gmail") || a.contains("e-mail") || a.contains("email")) return "com.google.android.gm";
        if (a.contains("camera") || a.contains("câmera")) return "camera";
        if (a.contains("financelab")) return getPackageName();
        if (a.contains("relogio") || a.contains("relógio")) return "com.sec.android.app.clockpackage";
        if (a.contains("galeria") || a.contains("fotos")) return "com.sec.android.gallery3d";
        if (a.contains("telefone")) return "com.samsung.android.dialer";
        if (a.contains("mensagens")) return "com.samsung.android.messaging";
        return null;
    }

    private int spokenHour(String t) {
        java.util.Map<String, Integer> words = new java.util.HashMap<>();
        String[] names = {"zero","uma","duas","tres","três","quatro","cinco","seis","sete","oito","nove","dez","onze","doze"};
        for (int i = 0; i < names.length; i++) words.put(names[i], i == 1 ? 1 : i);
        java.util.regex.Matcher digits = java.util.regex.Pattern
            .compile("(\\d{1,2})(?:\\s*(?:h|:|horas?)\\s*(\\d{1,2})?)?").matcher(t);
        int hour = -1;
        int minute = 0;
        while (digits.find()) {
            int h = Integer.parseInt(digits.group(1));
            if (h >= 0 && h <= 23) {
                hour = h;
                if (digits.group(2) != null) minute = Integer.parseInt(digits.group(2));
                break;
            }
        }
        if (hour < 0) {
            for (java.util.Map.Entry<String, Integer> e : words.entrySet()) {
                if (t.matches(".*\\b" + e.getKey() + "\\b.*")) { hour = e.getValue(); break; }
            }
        }
        if (t.contains("e meia")) minute = 30;
        if (hour >= 0 && hour <= 12 && (t.contains("tarde") || t.contains("noite")) && hour < 12)
            hour += 12;
        return hour < 0 ? -1 : hour * 100 + minute;
    }

    private String runAlarm(String t) {
        int packed = spokenHour(t);
        if (packed < 0)
            return "Para que horas eu ligo o despertador, senhor?";
        int hour = packed / 100;
        int minute = packed % 100;
        try {
            Intent intent = new Intent(AlarmClock.ACTION_SET_ALARM);
            intent.putExtra(AlarmClock.EXTRA_HOUR, hour);
            intent.putExtra(AlarmClock.EXTRA_MINUTES, minute);
            intent.putExtra(AlarmClock.EXTRA_MESSAGE, "MAGNATA");
            intent.putExtra(AlarmClock.EXTRA_SKIP_UI, true);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
            return String.format(Locale.ROOT,
                "Despertador ligado para %d:%02d, senhor.", hour, minute);
        } catch (Exception e) {
            return "Não consegui ligar o despertador agora, senhor. O relógio do aparelho recusou o comando.";
        }
    }

    private String runOpenApp(String app) {
        String pkg = appPackageOf(app);
        if (pkg == null) return "Não achei esse aplicativo no aparelho, senhor.";
        try {
            Intent intent;
            if ("camera".equals(pkg)) {
                intent = new Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE);
            } else {
                intent = getPackageManager().getLaunchIntentForPackage(pkg);
                if (intent == null && "com.sec.android.app.clockpackage".equals(pkg))
                    intent = new Intent(AlarmClock.ACTION_SHOW_ALARMS);
            }
            if (intent == null)
                return "Esse aplicativo não está instalado ou não abre por aqui, senhor.";
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(intent);
            return "Abrindo " + app + ", senhor.";
        } catch (Exception e) {
            return "Não consegui abrir " + app + " agora, senhor.";
        }
    }

    private void runScreenCommand(String command) {
        speaking = true;
        if (command.startsWith("alarme:")) {
            speakNative(runAlarm(command.substring(7)));
            return;
        }
        if (command.startsWith("abrir-app:")) {
            speakNative(runOpenApp(command.substring(10)));
            return;
        }
        MagnataAccessibilityService service = MagnataAccessibilityService.instance;
        if (service == null) {
            speakNative("Para controlar a tela, senhor, preciso do MAGNATA vendo a tela ligado na acessibilidade do FinanceLab.");
            return;
        }
        boolean done = service.runCommand(command);
        String reply;
        if (!done) {
            reply = "menu-apps".equals(command)
                ? "Não consegui abrir o menu de ferramentas agora, senhor. O Android bloqueou o gesto."
                : "Não consegui executar isso na tela agora, senhor.";
        } else if ("menu-apps".equals(command)) {
            reply = "Abrindo o menu de ferramentas, senhor.";
        } else {
            reply = "Pronto, senhor.";
        }
        speakNative(reply);
    }

    private void speakReply(String reply, JSONArray audios, boolean voiceFailed) {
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
        playChunk(audios, 0);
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

    private void playChunk(JSONArray audios, int index) {
        if (!callActive) { speaking = false; return; }
        if (index >= audios.length()) {
            speaking = false;
            notifyStatus("MAGNATA ouvindo. Fale; toque nele para encerrar.");
            listen();
            return;
        }
        try {
            byte[] wav = Base64.decode(audios.getString(index), Base64.DEFAULT);
            File file = new File(getCacheDir(), "magnata-voz-" + index + ".wav");
            try (FileOutputStream fos = new FileOutputStream(file)) { fos.write(wav); }
            if (player != null) { player.release(); }
            player = new MediaPlayer();
            player.setDataSource(file.getAbsolutePath());
            player.setOnPreparedListener(mp -> {
                try {
                    mp.setPlaybackParams(mp.getPlaybackParams().setSpeed(1.2f));
                } catch (Exception ignored) {}
                mp.start();
            });
            player.setOnCompletionListener(mp -> playChunk(audios, index + 1));
            player.setOnErrorListener((mp, what, extra) -> {
                playChunk(audios, index + 1);
                return true;
            });
            player.prepareAsync();
        } catch (Exception e) {
            playChunk(audios, index + 1);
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
