package io.github.kisara115522.diverelay;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.MotionEvent;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.journeyapps.barcodescanner.ScanContract;
import com.journeyapps.barcodescanner.ScanOptions;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.util.ArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;

/** OmniDesk phone controller: pair, stream the PC/phone, touch/type/voice, swap target. */
public class OmniActivity extends AppCompatActivity implements OmniLink.Listener, SurfaceHolder.Callback, RecognitionListener {
    private static final String TAG = "OmniActivity";
    private static final int REQ_MIC = 100;
    private static final int REQ_CAMERA = 101;

    private SurfaceView surfaceView;
    private TextView statusText;
    private View taskPanel;
    private ProgressBar taskThrobber;
    private TextView taskTitle;
    private TextView taskActions;
    private boolean taskPollScheduled = false;
    private TextView overlayText;
    private TextView voiceText;
    private TextView pairError;
    private View pairingBar;
    private Button btnPairConnect;
    private Button btnScan;
    private Button btnPairShow;
    private boolean pendingScan = false;
    private Button btnTarget;
    private Button btnBridge;
    private Button btnDisconnect;
    private Button btnPtt;
    private Button btnLive;
    private Button btnMicTest;
    private Button btnZoomIn;
    private Button btnZoomOut;
    private Button btnFit;
    private EditText linkInput;
    private EditText baseInput;
    private WebView chatWebView;
    private Button btnMode;
    private TextView modePill;
    private View topBar;
    private View header;
    private View modeBar;
    private View rootView;
    private int insetLeft;
    private int insetTop;
    private int insetRight;
    private int insetBottom;
    private Button btnScreenAction;
    private Button btnZoomInTop;
    private Button btnZoomFitTop;
    private Button btnZoomOutTop;
    private View videoContainer;
    private View controls;
    private boolean chatMode = true;
    private boolean nativeMode = false;
    private boolean chatWebLoaded = false;

    private final AtomicReference<Bitmap> latestBitmap = new AtomicReference<>();
    private final AtomicReference<FrameMeta> latestMeta = new AtomicReference<>();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService decodeExecutor = Executors.newSingleThreadExecutor();
    private final Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG);

    private OmniLink link;
    private volatile boolean shouldReconnect = false;
    private volatile boolean connected = false;
    private String baseUrl;
    private String token;
    private String sessionCode = "";
    private String target = "pc";
    private int reconnectAttempts = 0;
    private boolean reconnectScheduled = false;
    private boolean rendererRunning = false;
    private Thread rendererThread;

    private float zoom = 1f;
    private float panX = 0f;
    private float panY = 0f;

    // touch state
    private boolean tracking = false;
    private boolean moved = false;
    private float lastTouchX, lastTouchY, startTouchX, startTouchY;
    private float startNormX, startNormY;
    private long lastMoveSent = 0L;

    // voice
    private SpeechRecognizer recognizer;
    private boolean pttActive = false;
    private boolean liveMic = false;
    private boolean listening = false;

    private final ActivityResultLauncher<ScanOptions> scanLauncher =
            registerForActivityResult(new ScanContract(), result -> {
                if (result != null && result.getContents() != null) {
                    linkInput.setText(result.getContents());
                    attemptConnect();
                }
            });

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        setContentView(R.layout.activity_omni);
        bindViews();
        installSystemInsets();
        surfaceView.getHolder().addCallback(this);
        rendererThread = new Thread(new Renderer(), "omni-renderer");
        rendererRunning = true;
        rendererThread.start();

        if (hasMicPermission()) {
            // fine
        } else {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
        }
        if (!hasCameraPermission()) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.CAMERA}, REQ_CAMERA);
        }

        String savedBase = OmniPairing.base(this);
        String savedToken = OmniPairing.token(this);
        if (savedBase != null && savedToken != null) {
            baseUrl = savedBase;
            token = savedToken;
            sessionCode = OmniPairing.sessionCode(this);
            showChatMode();
            startTaskPoll();
        } else {
            showPairingBar();
            statusText.setText("Pair with your OmniDesk PC to begin.");
        }
    }

    private void bindViews() {
        statusText = findViewById(R.id.statusText);
        taskPanel = findViewById(R.id.taskPanel);
        taskThrobber = findViewById(R.id.taskThrobber);
        taskTitle = findViewById(R.id.taskTitle);
        taskActions = findViewById(R.id.taskActions);
        overlayText = findViewById(R.id.overlayText);
        voiceText = findViewById(R.id.voiceText);
        pairError = findViewById(R.id.pairError);
        pairingBar = findViewById(R.id.pairingBar);
        btnPairConnect = findViewById(R.id.btnPairConnect);
        btnScan = findViewById(R.id.btnScan);
        btnPairShow = findViewById(R.id.btnPairShow);
        btnTarget = findViewById(R.id.btnTarget);
        btnBridge = findViewById(R.id.btnBridge);
        btnDisconnect = findViewById(R.id.btnDisconnect);
        btnPtt = findViewById(R.id.btnPtt);
        btnLive = findViewById(R.id.btnLive);
        btnMicTest = findViewById(R.id.btnMicTest);
        btnZoomIn = findViewById(R.id.btnZoomIn);
        btnZoomOut = findViewById(R.id.btnZoomOut);
        btnFit = findViewById(R.id.btnFit);
        linkInput = findViewById(R.id.linkInput);
        baseInput = findViewById(R.id.baseInput);
        surfaceView = findViewById(R.id.surface);
        videoContainer = findViewById(R.id.videoContainer);
        controls = findViewById(R.id.controls);
        chatWebView = findViewById(R.id.chatWebView);
        btnMode = findViewById(R.id.btnMode);
        modePill = findViewById(R.id.modePill);
        topBar = findViewById(R.id.topBar);
        header = findViewById(R.id.header);
        modeBar = findViewById(R.id.modeBar);
        rootView = findViewById(R.id.omniRoot);
        btnScreenAction = findViewById(R.id.btnScreenAction);
        btnZoomInTop = findViewById(R.id.btnZoomInTop);
        btnZoomFitTop = findViewById(R.id.btnZoomFitTop);
        btnZoomOutTop = findViewById(R.id.btnZoomOutTop);
        chatWebView.getSettings().setJavaScriptEnabled(true);
        chatWebView.getSettings().setDomStorageEnabled(true);
        chatWebView.setWebViewClient(new WebViewClient() { });
        btnMode.setOnClickListener(v -> toggleMode());
        btnScreenAction.setOnClickListener(v -> {
            if (chatMode) showNativeMode();
            else showChatMode();
        });
        btnZoomInTop.setOnClickListener(v -> changeZoom(1.25f));
        btnZoomOutTop.setOnClickListener(v -> changeZoom(0.8f));
        btnZoomFitTop.setOnClickListener(v -> {
            zoom = 1f;
            panX = 0f;
            panY = 0f;
            updateOverlay();
        });

        btnPairConnect.setOnClickListener(v -> attemptConnect());
        btnScan.setOnClickListener(v -> startQrScan());
        btnPairShow.setOnClickListener(v -> {
            if (pairingBar.getVisibility() == View.VISIBLE) {
                pairingBar.setVisibility(View.GONE);
            } else {
                pairingBar.setVisibility(View.VISIBLE);
                pairError.setText("");
            }
        });
        btnTarget.setOnClickListener(v -> toggleTarget());
        btnBridge.setOnClickListener(v -> startActivity(new Intent(this, BridgeActivity.class)));
        btnDisconnect.setOnClickListener(v -> disconnect());
        btnPtt.setOnTouchListener((v, event) -> {
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    startPtt();
                    return true;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    stopPtt();
                    return true;
                default:
                    return true;
            }
        });
        btnLive.setOnClickListener(v -> toggleLive());
        btnMicTest.setOnClickListener(v -> testMic());
        btnZoomIn.setOnClickListener(v -> changeZoom(1.25f));
        btnZoomOut.setOnClickListener(v -> changeZoom(0.8f));
        btnFit.setOnClickListener(v -> {
            zoom = 1f;
            panX = 0f;
            panY = 0f;
            updateOverlay();
        });
        surfaceView.setOnTouchListener(this::onSurfaceTouch);
    }

    private boolean hasMicPermission() {
        return ActivityCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasCameraPermission() {
        return ActivityCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                == PackageManager.PERMISSION_GRANTED;
    }

    // ---- pairing / connection ----

    private void startQrScan() {
        if (!hasCameraPermission()) {
            pendingScan = true;
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.CAMERA}, REQ_CAMERA);
            return;
        }
        ScanOptions options = new ScanOptions();
        options.setDesiredBarcodeFormats(ScanOptions.QR_CODE);
        options.setPrompt("Scan the OmniDesk pairing QR");
        options.setBeepEnabled(false);
        options.setOrientationLocked(true);
        options.setBarcodeImageEnabled(false);
        scanLauncher.launch(options);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_CAMERA) return;
        boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        if (pendingScan) {
            pendingScan = false;
            if (granted) startQrScan();
            else pairError.setText("Camera permission is required to scan the pairing QR.");
        }
    }

    private void attemptConnect() {
        String raw = linkInput.getText().toString().trim();
        String manualBase = baseInput.getText().toString().trim();
        OmniPairing.Input parsed = OmniPairing.parse(raw);
        String code = parsed != null ? parsed.code : raw;
        if (parsed != null && parsed.base != null && parsed.code == null) code = null;
        java.util.List<String> candidates = OmniPairing.connectionCandidates(
                parsed,
                manualBase.isEmpty() ? null : manualBase,
                OmniPairing.base(this));
        if (candidates.isEmpty()) {
            pairError.setText("Enter the PC address (http://host:port) and the pairing code, or scan the QR code.");
            return;
        }
        if (code == null || code.isEmpty()) {
            pairError.setText("Enter the pairing code or scan the QR code.");
            return;
        }
        pairError.setText("");
        statusText.setText("Pairing…");
        final String connectCode = code;
        final java.util.List<String> connectBases = candidates;
        new Thread(() -> {
            Exception lastError = null;
            for (String connectBase : connectBases) {
                try {
                    OmniPairing.PairResult result = OmniPairing.exchange(this, connectBase, connectCode, "Android phone");
                    String b = result.base;
                    String t = result.token;
                    OmniPairing.rememberWorkingBase(this, b, connectBases);
                    runOnUiThread(() -> {
                        OmniPairing.save(this, b, t, result.sessionCode, "Android phone");
                        OmniPairing.rememberWorkingBase(this, b, connectBases);
                        baseUrl = b;
                        token = t;
                        sessionCode = result.sessionCode;
                        chatWebLoaded = false;
                        showChatMode();
                        startTaskPoll();
                    });
                    return;
                } catch (Exception e) {
                    lastError = e;
                    if (!OmniPairing.shouldTryNextBase(e)) break;
                }
            }
            final String message = lastError == null || lastError.getMessage() == null
                    ? "Pairing failed."
                    : lastError.getMessage();
            runOnUiThread(() -> {
                pairError.setText(message);
                statusText.setText("Pairing failed.");
            });
        }).start();
    }

    private void startLink(String base, String tokenValue) {
        baseUrl = base;
        token = tokenValue;
        connected = false;
        shouldReconnect = true;
        reconnectAttempts = 0;
        reconnectScheduled = false;
        statusText.setText("Connecting…");
        new Thread(() -> {
            java.util.LinkedHashSet<String> bases = new java.util.LinkedHashSet<>();
            if (base != null) bases.add(base);
            bases.addAll(OmniPairing.alternateBases(this));
            Exception lastError = null;
            for (String candidate : bases) {
                try {
                    String ticket = OmniPairing.fetchTicket(this, candidate, tokenValue);
                    final String wsUrl = OmniPairing.wsUrl(candidate, ticket);
                    final String working = candidate;
                    OmniPairing.rememberWorkingBase(this, working, new java.util.ArrayList<>(bases));
                    runOnUiThread(() -> {
                        baseUrl = working;
                        if (link != null) link.close();
                        link = new OmniLink(wsUrl, this);
                        link.connect();
                    });
                    return;
                } catch (Exception e) {
                    lastError = e;
                }
            }
            final String message = lastError == null ? "Connection failed." : safe(lastError.getMessage());
            runOnUiThread(() -> {
                if (!shouldReconnect) return;
                statusText.setText("Connection failed: " + message);
                scheduleReconnect();
            });
        }).start();
    }

    private void scheduleReconnect() {
        if (!shouldReconnect || reconnectScheduled) return;
        reconnectScheduled = true;
        reconnectAttempts++;
        int delay = Math.min(8000, 1200 * (1 << Math.min(reconnectAttempts, 3)));
        statusText.setText("Reconnecting in " + (delay / 1000) + "s…");
        handler.postDelayed(() -> {
            reconnectScheduled = false;
            if (shouldReconnect && token != null && baseUrl != null) {
                startLink(baseUrl, token);
            }
        }, delay);
    }

    private void disconnect() {
        shouldReconnect = false;
        connected = false;
        if (link != null) {
            link.close();
            link = null;
        }
        stopVoice();
        stopTaskPoll();
        chatWebLoaded = false;
        showPairingBar();
        statusText.setText("Disconnected.");
        overlayText.setText("Pair to begin");
    }

    private void forcePair(String reason) {
        shouldReconnect = false;
        connected = false;
        if (link != null) {
            link.close();
            link = null;
        }
        stopVoice();
        stopTaskPoll();
        chatWebLoaded = false;
        OmniPairing.clear(this);
        baseUrl = null;
        token = null;
        sessionCode = "";
        showPairingBar();
        statusText.setText("Pair required.");
        pairError.setText(reason == null ? "" : reason);
    }

    private void installSystemInsets() {
        if (rootView == null) return;
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);
        WindowInsetsControllerCompat bars = WindowCompat.getInsetsController(getWindow(), rootView);
        if (bars != null) {
            bars.setAppearanceLightStatusBars(false);
            bars.setAppearanceLightNavigationBars(false);
        }
        ViewCompat.setOnApplyWindowInsetsListener(rootView, (view, windowInsets) -> {
            Insets system = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            insetLeft = system.left;
            insetTop = system.top;
            insetRight = system.right;
            insetBottom = Math.max(system.bottom, ime.bottom);
            applyRootPadding();
            return windowInsets;
        });
        ViewCompat.requestApplyInsets(rootView);
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private void applyRootPadding() {
        if (rootView == null) return;
        boolean chatVisible = chatWebView != null && chatWebView.getVisibility() == View.VISIBLE;
        int extra = chatVisible ? 0 : dp(12);
        rootView.setPadding(
                insetLeft + extra,
                insetTop + extra,
                insetRight + extra,
                insetBottom + extra);
    }

    private void showNativeChrome(boolean visible) {
        int visibility = visible ? View.VISIBLE : View.GONE;
        if (header != null) header.setVisibility(visibility);
        if (statusText != null) statusText.setVisibility(visibility);
    }

    private void showPairingBar() {
        pairingBar.setVisibility(View.VISIBLE);
        if (taskPanel != null) taskPanel.setVisibility(View.GONE);
        btnPairShow.setText("Hide pairing");
        videoContainer.setVisibility(View.GONE);
        controls.setVisibility(View.GONE);
        chatWebView.setVisibility(View.GONE);
        showNativeChrome(true);
        btnMode.setEnabled(false);
        btnMode.setText("Pair to begin");
        if (modeBar != null) modeBar.setVisibility(View.GONE);
        updateModePill("Pair");
        if (topBar != null) topBar.setVisibility(View.GONE);
        applyRootPadding();
    }

    private void hidePairingBar() {
        pairingBar.setVisibility(View.GONE);
        btnPairShow.setText("Pair / re-pair");
    }

    private void updateModePill(String text) {
        if (modePill != null) modePill.setText(text);
    }

    private void updateScreenAction() {
        if (topBar == null) return;
        topBar.setVisibility(View.VISIBLE);
        if (chatMode) {
            btnScreenAction.setText("Show screen");
            btnZoomInTop.setVisibility(View.GONE);
            btnZoomFitTop.setVisibility(View.GONE);
            btnZoomOutTop.setVisibility(View.GONE);
        } else {
            btnScreenAction.setText("Disable screen");
            btnZoomInTop.setVisibility(View.VISIBLE);
            btnZoomFitTop.setVisibility(View.VISIBLE);
            btnZoomOutTop.setVisibility(View.VISIBLE);
        }
    }

    private void showChatMode() {
        chatMode = true;
        nativeMode = false;
        if (link != null) {
            link.close();
            link = null;
        }
        pairingBar.setVisibility(View.GONE);
        videoContainer.setVisibility(View.GONE);
        controls.setVisibility(View.GONE);
        chatWebView.setVisibility(View.VISIBLE);
        showNativeChrome(false);
        if (topBar != null) topBar.setVisibility(View.GONE);
        btnMode.setEnabled(true);
        btnMode.setText("Native screen");
        if (modeBar != null) modeBar.setVisibility(View.VISIBLE);
        updateModePill("Chat");
        statusText.setText("Chat with Omni");
        applyRootPadding();
        if (!chatWebLoaded) {
            loadChatWeb();
            chatWebLoaded = true;
        }
    }

    private void showNativeMode() {
        if (baseUrl == null || token == null) return;
        chatMode = false;
        nativeMode = true;
        if (chatWebView != null) {
            // Keep the chat page loaded so toggling back to chat restores it
            // instead of re-opening the web UI with a stale pair parameter.
        }
        pairingBar.setVisibility(View.GONE);
        videoContainer.setVisibility(View.VISIBLE);
        controls.setVisibility(View.VISIBLE);
        chatWebView.setVisibility(View.GONE);
        showNativeChrome(true);
        if (modeBar != null) modeBar.setVisibility(View.GONE);
        btnMode.setEnabled(true);
        btnMode.setText("Chat with Omni");
        updateModePill("Native");
        updateScreenAction();
        statusText.setText("Native screen");
        applyRootPadding();
        if (link == null || !link.isOpen()) {
            startLink(baseUrl, token);
        }
    }

    private void loadChatWeb() {
        if (baseUrl == null || token == null || chatWebView == null) return;
        chatWebView.getSettings().setJavaScriptEnabled(true);
        chatWebView.getSettings().setDomStorageEnabled(true);
        chatWebView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                injectNativeSession(view);
            }
        });
        // Load the chat shell without putting the bearer token or session code in the URL.
        // The page adopts the already-issued session, so the user is not asked to type the code.
        chatWebView.loadUrl(baseUrl + "/remote");
    }

    private void injectNativeSession(WebView view) {
        if (view == null || token == null || token.isEmpty()) return;
        String tokenJs = JSONObject.quote(token);
        String codeJs = JSONObject.quote(sessionCode == null ? "" : sessionCode);
        String script = "(function(){window.__omnideskNativeSession={token:" + tokenJs
                + ",sessionCode:" + codeJs + "};"
                + "if(window.omnideskAdoptNativeSession){window.omnideskAdoptNativeSession("
                + tokenJs + "," + codeJs + ");}})();";
        view.evaluateJavascript(script, null);
    }

    private void startTaskPoll() {
        if (taskPollScheduled || token == null || baseUrl == null) return;
        taskPollScheduled = true;
        handler.post(taskPollRunnable);
    }

    private void stopTaskPoll() {
        taskPollScheduled = false;
        handler.removeCallbacks(taskPollRunnable);
        if (taskPanel != null) taskPanel.setVisibility(View.GONE);
    }

    private final Runnable taskPollRunnable = new Runnable() {
        @Override
        public void run() {
            if (!taskPollScheduled || token == null || baseUrl == null) return;
            final String pollBase = baseUrl;
            final String pollToken = token;
            new Thread(() -> {
                try {
                    JSONObject boot = OmniPairing.fetchBootstrap(pollBase, pollToken);
                    runOnUiThread(() -> renderTaskStream(boot));
                } catch (Exception ignored) {
                }
                handler.postDelayed(taskPollRunnable, 1000);
            }).start();
        }
    };

    private void renderTaskStream(JSONObject boot) {
        if (taskPanel == null || boot == null) return;
        // Chat mode already shows the web throbber and action stream.
        if (chatMode) {
            taskPanel.setVisibility(View.GONE);
            return;
        }
        JSONObject arbiter = boot.optJSONObject("arbiter");
        String controller = arbiter == null ? "idle" : arbiter.optString("activeController", "idle");
        JSONArray actions = boot.optJSONArray("recentActions");
        boolean running = "text_chat".equals(controller) || "live_voice".equals(controller);
        StringBuilder lines = new StringBuilder();
        String latest = "";
        if (actions != null) {
            int start = Math.max(0, actions.length() - 6);
            for (int i = start; i < actions.length(); i++) {
                JSONObject action = actions.optJSONObject(i);
                if (action == null) continue;
                String label = action.optString("label", action.optString("toolName", "Action"));
                String status = action.optString("status", "");
                if ("running".equals(status)) {
                    running = true;
                    latest = label;
                }
                if (lines.length() > 0) lines.append('\n');
                lines.append("running".equals(status) ? "● " : "○ ").append(label);
            }
        }
        if (!running) {
            taskPanel.setVisibility(View.GONE);
            return;
        }
        taskPanel.setVisibility(View.VISIBLE);
        taskTitle.setText(latest.isEmpty() ? "Working on your PC" : latest);
        taskActions.setText(lines.length() == 0 ? "Starting…" : lines.toString());
    }

    private void toggleMode() {
        if (chatMode) {
            showNativeMode();
        } else {
            showChatMode();
        }
    }

    // ---- OmniLink.Listener ----

    @Override
    public void onHello(JSONObject hello) {
        runOnUiThread(() -> {
            connected = true;
            reconnectAttempts = 0;
            JSONObject ct = hello.optJSONObject("controlTarget");
            String t = null;
            if (ct != null) {
                t = ct.optString("activeTarget", ct.optString("target", null));
            }
            if (t == null || t.isEmpty()) t = hello.optString("activeTarget", hello.optString("target", null));
            if (t != null && !t.isEmpty()) target = t;
            updateTargetButton();
            updateOverlay();
            statusText.setText("Connected to " + (target.equals("phone") ? "phone" : "PC") + ".");
            if (link != null) link.sendRequestFrame();
        });
    }

    @Override
    public void onFrame(byte[] jpeg, int width, int height, long seq) {
        // Decode on the WebSocket thread; the renderer only displays the latest frame.
        try {
            BitmapFactory.Options options = new BitmapFactory.Options();
            options.inPreferredConfig = Bitmap.Config.RGB_565;
            Bitmap bitmap = BitmapFactory.decodeByteArray(jpeg, 0, jpeg.length, options);
            if (bitmap == null) return;
            latestBitmap.set(bitmap);
            latestMeta.set(new FrameMeta(bitmap.getWidth(), bitmap.getHeight(), seq));
        } catch (Exception e) {
            Log.d(TAG, "Frame decode failed", e);
        }
    }

    @Override
    public void onAck(long seq, boolean ok, String error, String action) {
        if (!ok && error != null && !error.isEmpty()) {
            runOnUiThread(() -> statusText.setText("Input blocked: " + error));
        }
    }

    @Override
    public void onTarget(JSONObject targetState) {
        runOnUiThread(() -> {
            String t = null;
            if (targetState != null) {
                JSONObject ct = targetState.optJSONObject("controlTarget");
                if (ct != null) t = ct.optString("activeTarget", ct.optString("target", null));
                if (t == null || t.isEmpty()) t = targetState.optString("activeTarget", targetState.optString("target", null));
            }
            if (t != null && !t.isEmpty()) {
                target = t;
                updateTargetButton();
                updateOverlay();
            }
        });
    }

    @Override
    public void onLocked(boolean locked, String message) {
        runOnUiThread(() -> {
            if (locked) {
                statusText.setText("PC is locked or offline. Unlock it, or reconnect.");
            } else {
                statusText.setText("Connected to " + (target.equals("phone") ? "phone" : "PC") + ".");
            }
        });
    }

    @Override
    public void onError(String message, boolean rePair) {
        runOnUiThread(() -> {
            if (rePair) {
                forcePair(message);
            } else {
                statusText.setText("Connection: " + safe(message));
                scheduleReconnect();
            }
        });
    }

    @Override
    public void onClosed(String reason) {
        runOnUiThread(() -> {
            if (shouldReconnect && token != null) {
                scheduleReconnect();
            } else {
                connected = false;
                statusText.setText("Disconnected.");
                showPairingBar();
            }
        });
    }

    // ---- touch / input ----

    private boolean onSurfaceTouch(View view, MotionEvent event) {
        if (!connected || link == null || !link.isOpen()) return false;
        float x = event.getX();
        float y = event.getY();
        switch (event.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                tracking = true;
                moved = false;
                startTouchX = x;
                startTouchY = y;
                lastTouchX = x;
                lastTouchY = y;
                startNormX = toNormX(x, y);
                startNormY = toNormY(x, y);
                return true;
            case MotionEvent.ACTION_MOVE:
                if (!tracking) return true;
                float dx = x - lastTouchX;
                float dy = y - lastTouchY;
                if (zoom > 1.01f) {
                    panX += dx;
                    panY += dy;
                    clampPan();
                    lastTouchX = x;
                    lastTouchY = y;
                    updateOverlay();
                    return true;
                }
                if (!moved && Math.hypot(x - startTouchX, y - startTouchY) > 12f) {
                    moved = true;
                }
                lastTouchX = x;
                lastTouchY = y;
                if (moved && System.currentTimeMillis() - lastMoveSent > 40L) {
                    lastMoveSent = System.currentTimeMillis();
                    link.sendInput("move", Math.round(toNormX(x, y)), Math.round(toNormY(x, y)), null, null, null, null, null);
                }
                return true;
            case MotionEvent.ACTION_UP:
                if (!tracking) return true;
                tracking = false;
                if (zoom > 1.01f && moved) {
                    // Panned the zoomed view; no desktop input.
                    moved = false;
                    return true;
                }
                if (moved) {
                    float endX = toNormX(x, y);
                    float endY = toNormY(x, y);
                    link.sendInput("drag", Math.round(startNormX), Math.round(startNormY),
                            Math.round(endX), Math.round(endY), null, null, null);
                } else {
                    link.sendInput("click", Math.round(toNormX(x, y)), Math.round(toNormY(x, y)),
                            null, null, null, null, null);
                }
                moved = false;
                return true;
            case MotionEvent.ACTION_CANCEL:
                if (tracking && link != null) link.sendCancelDrag();
                tracking = false;
                moved = false;
                return true;
            default:
                return true;
        }
    }

    private void clampPan() {
        if (zoom <= 1.01f) {
            panX = 0f;
            panY = 0f;
            return;
        }
        // Keep the center of the image roughly covered; enough for pan/zoom control.
        float maxDX = (surfaceView.getWidth() * (zoom - 1f) * 0.5f);
        float maxDY = (surfaceView.getHeight() * (zoom - 1f) * 0.5f);
        panX = Math.max(-maxDX, Math.min(maxDX, panX));
        panY = Math.max(-maxDY, Math.min(maxDY, panY));
    }

    private float toNormX(float x, float y) {
        FrameMeta meta = latestMeta.get();
        Rect rect = displayRect();
        if (meta == null || rect.width() <= 0 || rect.height() <= 0) return 500f;
        float sx = (x - rect.left) * (float) meta.width / rect.width();
        float sy = (y - rect.top) * (float) meta.height / rect.height();
        sx = Math.max(0f, Math.min(meta.width, sx));
        sy = Math.max(0f, Math.min(meta.height, sy));
        return sx / meta.width * 1000f;
    }

    private float toNormY(float x, float y) {
        FrameMeta meta = latestMeta.get();
        Rect rect = displayRect();
        if (meta == null || rect.width() <= 0 || rect.height() <= 0) return 500f;
        float sx = (x - rect.left) * (float) meta.width / rect.width();
        float sy = (y - rect.top) * (float) meta.height / rect.height();
        sx = Math.max(0f, Math.min(meta.width, sx));
        sy = Math.max(0f, Math.min(meta.height, sy));
        return sy / meta.height * 1000f;
    }

    private Rect displayRect() {
        int w = surfaceView.getWidth();
        int h = surfaceView.getHeight();
        FrameMeta m = latestMeta.get();
        if (w <= 0 || h <= 0 || m == null || m.width <= 0 || m.height <= 0) {
            return new Rect(0, 0, Math.max(1, w), Math.max(1, h));
        }
        if (zoom <= 1.001f) {
            panX = 0f;
            panY = 0f;
        }
        float fit = Math.min((float) w / m.width, (float) h / m.height);
        float scale = fit * zoom;
        float imageW = m.width * scale;
        float imageH = m.height * scale;
        float left = (w - imageW) / 2f + panX;
        float top = (h - imageH) / 2f + panY;
        return new Rect((int) left, (int) top, (int) (left + imageW), (int) (top + imageH));
    }

    private void changeZoom(float factor) {
        zoom = Math.max(1f, Math.min(3f, zoom * factor));
        if (zoom <= 1.01f) {
            zoom = 1f;
            panX = 0f;
            panY = 0f;
        }
        updateOverlay();
        if (link != null && link.isOpen()) link.sendRequestFrame();
    }

    private void updateOverlay() {
        overlayText.setText(target + " · zoom " + String.format(java.util.Locale.US, "%.2f", zoom) + "x"
                + (connected ? " · live" : ""));
    }

    private void updateTargetButton() {
        btnTarget.setText("Target: " + ("phone".equals(target) ? "Phone" : "PC"));
    }

    // ---- voice ----

    private void toggleLive() {
        if (liveMic) {
            liveMic = false;
            stopListening();
            btnLive.setText("Live mic: off");
        } else {
            if (!hasMicPermission()) {
                ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
                return;
            }
            liveMic = true;
            btnLive.setText("Live mic: on");
            startListening();
        }
    }

    private void startPtt() {
        if (pttActive || liveMic) return;
        if (!hasMicPermission()) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
            return;
        }
        pttActive = true;
        startListening();
    }

    private void stopPtt() {
        if (!pttActive) return;
        pttActive = false;
        stopListening();
    }

    private void startListening() {
        if (!hasMicPermission()) return;
        try {
            if (recognizer == null) {
                recognizer = SpeechRecognizer.createSpeechRecognizer(this);
                recognizer.setRecognitionListener(this);
            }
            if (listening) return;
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            intent.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
            intent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);
            recognizer.startListening(intent);
            listening = true;
            voiceText(pttActive ? "Listening… release to send." : "Live mic — speak naturally.");
        } catch (Exception e) {
            listening = false;
            voiceText("Speech recognizer unavailable: " + safe(e.getMessage()));
        }
    }

    private void stopListening() {
        if (recognizer != null) {
            try {
                recognizer.stopListening();
            } catch (Exception ignored) {
            }
        }
        listening = false;
    }

    private void stopVoice() {
        pttActive = false;
        liveMic = false;
        stopListening();
        btnLive.setText("Live mic: off");
    }

    private void sendTranscript(String transcript) {
        String text = transcript == null ? "" : transcript.trim();
        if (text.isEmpty()) return;
        if (token == null || baseUrl == null) return;
        voiceText("Sending: " + abbreviate(text, 140));
        new Thread(() -> {
            try {
                JSONObject response = OmniPairing.voiceCommand(this, baseUrl, token, text);
                runOnUiThread(() -> {
                    String summary = response.optString("summary", "");
                    if (summary.isEmpty()) summary = "Voice command sent.";
                    voiceText(summary);
                    JSONObject ct = response.optJSONObject("controlTarget");
                    if (ct != null) {
                        String t = ct.optString("activeTarget", ct.optString("target", null));
                        if (t != null && !t.isEmpty()) {
                            target = t;
                            updateTargetButton();
                            updateOverlay();
                        }
                    }
                });
            } catch (Exception e) {
                runOnUiThread(() -> voiceText("Voice failed: " + safe(e.getMessage())));
            }
        }).start();
    }

    private void testMic() {
        if (!hasMicPermission()) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
            return;
        }
        voiceText("Testing mic…");
        new Thread(() -> {
            AudioRecord record = null;
            try {
                int sampleRate = 16000;
                int minBuffer = AudioRecord.getMinBufferSize(sampleRate,
                        AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
                int bufferSize = Math.max(minBuffer, 16384);
                record = new AudioRecord(MediaRecorder.AudioSource.MIC, sampleRate,
                        AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, bufferSize);
                if (record.getState() != AudioRecord.STATE_INITIALIZED) {
                    throw new IOException("AudioRecord could not be initialized");
                }
                record.startRecording();
                short[] samples = new short[1024];
                double sum = 0;
                int count = 0;
                long start = System.currentTimeMillis();
                while (System.currentTimeMillis() - start < 2000) {
                    int read = record.read(samples, 0, samples.length);
                    if (read > 0) {
                        for (int i = 0; i < read; i++) sum += samples[i] * samples[i];
                        count += read;
                    }
                }
                double rms = count == 0 ? 0 : Math.sqrt(sum / count);
                int percent = (int) Math.max(0, Math.min(100, Math.round(rms / 3000.0 * 100)));
                final int level = percent;
                runOnUiThread(() -> voiceText("Mic level: " + level + "%" + (level > 5 ? " — looks good" : " — speak louder")));
            } catch (Exception e) {
                runOnUiThread(() -> voiceText("Mic test failed: " + safe(e.getMessage())));
            } finally {
                if (record != null) record.release();
            }
        }).start();
    }

    // RecognitionListener

    @Override public void onReadyForSpeech(Bundle bundle) { if (pttActive || liveMic) voiceText("Listening…"); }
    @Override public void onBeginningOfSpeech() { if (pttActive || liveMic) voiceText("Listening…"); }
    @Override public void onRmsChanged(float rms) { }
    @Override public void onBufferReceived(byte[] buffer) { }
    @Override public void onEndOfSpeech() { }
    @Override public void onPartialResults(Bundle bundle) {
        ArrayList<String> partial = resultStrings(bundle);
        if (partial != null && !partial.isEmpty()) voiceText("… " + partial.get(0));
    }
    @Override public void onResults(Bundle bundle) {
        ArrayList<String> results = resultStrings(bundle);
        String text = results != null && !results.isEmpty() ? results.get(0) : null;
        if (text != null && !text.isEmpty()) {
            boolean wasLive = liveMic && !pttActive;
            sendTranscript(text);
            if (wasLive) {
                // Keep the live stream going after a final result.
                startListening();
            }
        }
        listening = false;
    }
    @Override public void onError(int error) {
        listening = false;
        pttActive = false;
        voiceText("Speech error: " + error + (error == SpeechRecognizer.ERROR_NO_MATCH ? " (try again)" : ""));
        if (liveMic && !pttActive) {
            // The recognizer stopped; the user can tap Live again.
        }
    }
    @Override public void onEvent(int eventType, Bundle params) { }

    private static ArrayList<String> resultStrings(Bundle bundle) {
        if (bundle == null) return null;
        ArrayList<String> out = bundle.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
        if (out == null) out = bundle.getStringArrayList("partial_results");
        if (out == null) out = bundle.getStringArrayList("results");
        return out;
    }

    private void toggleTarget() {
        if (baseUrl == null || token == null) {
            statusText.setText("Not paired.");
            return;
        }
        String next = "phone".equals(target) ? "pc" : "phone";
        statusText.setText("Switching to " + next + "…");
        new Thread(() -> {
            try {
                JSONObject response = OmniPairing.setTarget(this, baseUrl, token, next);
                runOnUiThread(() -> {
                    JSONObject ct = response.optJSONObject("controlTarget");
                    String t = null;
                    if (ct != null) t = ct.optString("activeTarget", ct.optString("target", null));
                    if (t == null || t.isEmpty()) t = response.optString("activeTarget", response.optString("target", next));
                    if (t != null && !t.isEmpty()) target = t;
                    updateTargetButton();
                    updateOverlay();
                    statusText.setText("Target: " + target + ".");
                });
            } catch (Exception e) {
                runOnUiThread(() -> statusText.setText("Target switch failed: " + safe(e.getMessage())));
            }
        }).start();
    }

    // ---- renderer ----

    private final class Renderer implements Runnable {
        @Override
        public void run() {
            while (rendererRunning) {
                Bitmap bitmap = latestBitmap.get();
                FrameMeta meta = latestMeta.get();
                if (bitmap != null && meta != null) {
                    Canvas canvas = surfaceView.getHolder().lockCanvas();
                    if (canvas != null) {
                        Rect rect = displayRect();
                        canvas.drawColor(Color.BLACK);
                        canvas.drawBitmap(bitmap, null, rect, paint);
                        surfaceView.getHolder().unlockCanvasAndPost(canvas);
                    }
                }
                try {
                    Thread.sleep(16L);
                } catch (InterruptedException e) {
                    break;
                }
            }
        }
    }

    private static final class FrameMeta {
        final int width;
        final int height;
        final long seq;
        FrameMeta(int width, int height, long seq) {
            this.width = width; this.height = height; this.seq = seq;
        }
    }

    // ---- lifecycle ----

    @Override
    public void surfaceCreated(SurfaceHolder holder) { }

    @Override
    public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) { }

    @Override
    public void surfaceDestroyed(SurfaceHolder holder) { }

    @Override
    protected void onPause() {
        stopVoice();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        rendererRunning = false;
        if (rendererThread != null) rendererThread.interrupt();
        shouldReconnect = false;
        if (link != null) link.close();
        if (recognizer != null) {
            try { recognizer.destroy(); } catch (Exception ignored) { }
            recognizer = null;
        }
        decodeExecutor.shutdownNow();
        super.onDestroy();
    }

    private void statusText(String message) {
        statusText.setText(message);
    }

    private void voiceText(String message) {
        voiceText.setText(message);
    }

    private static String safe(String message) {
        return message == null ? "" : message;
    }

    private static String abbreviate(String text, int max) {
        if (text == null) return "";
        return text.length() <= max ? text : text.substring(0, max) + "…";
    }
}