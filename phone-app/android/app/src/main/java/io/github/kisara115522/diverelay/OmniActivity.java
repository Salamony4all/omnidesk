package io.github.kisara115522.diverelay;

import android.Manifest;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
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
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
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
    private static final String STANDALONE_HOST = "omnidesk.local";
    private static final String STANDALONE_URL = "https://omnidesk.local/remote?standalone=1";
    static final String EXTRA_LISTEN_ONCE = "io.github.kisara115522.diverelay.LISTEN_ONCE";
    private static java.lang.ref.WeakReference<OmniActivity> activeInstance = new java.lang.ref.WeakReference<>(null);
    private static volatile boolean sActivityResumed = false;

    static boolean isActivityResumed() {
        return sActivityResumed;
    }

    static void requestToggleAiMuteFromOverlay() {
        OmniActivity act = activeInstance.get();
        if (act != null) {
            act.runOnUiThread(() -> {
                act.webLiveAiMuted = !act.webLiveAiMuted;
                act.evalWebLive("window.OmniPhoneLive && window.OmniPhoneLive.toggleAiMute()");
            });
        }
    }

    static void notifyAccessibilityStateChanged(boolean connected) {
        OmniActivity act = activeInstance.get();
        if (act != null) {
            act.runOnUiThread(() -> {
                act.updatePhoneControlBar();
                if (act.chatWebView != null && act.chatWebLoaded) {
                    act.evalWebLive(
                            "window.omnideskOnAccessibilityChanged && window.omnideskOnAccessibilityChanged("
                                    + connected
                                    + "); window.omnideskOnNativeResume && window.omnideskOnNativeResume();");
                }
            });
        }
    }

    static boolean requestStopFromOverlay(boolean hardStop) {
        OmniActivity act = activeInstance.get();
        if (act != null) {
            act.runOnUiThread(() -> act.stopLiveVoiceFromOverlay(hardStop));
            return true;
        } else {
            A11yIpcClient.cancelActiveGesture(null);
            return false;
        }
    }
    private static final int REQ_MIC = 100;
    private static final int REQ_CAMERA = 101;
    private static final int REQ_NOTIFY = 102;
    private static final long ONCE_LISTEN_TIMEOUT_MS = 12000L;

    static void requestStopLiveVoiceFromSystem() {
        OmniActivity act = activeInstance.get();
        if (act != null) {
            act.runOnUiThread(act::stopLiveVoiceFromOverlay);
        }
    }

    private SurfaceView surfaceView;
    private TextView statusText;
    private TextView phoneUpdateStatus;
    private boolean phoneUpdateChecked;
    private View taskPanel;
    private ProgressBar taskThrobber;
    private TextView taskTitle;
    private TextView taskActions;
    private boolean taskPollScheduled = false;
    private TextView overlayText;
    private TextView voiceText;
    private TextView pairError;
    private View pairingBar;
    private TextView pairNetworkTip;
    private Button btnPastePair;
    private View pairProgressRow;
    private TextView pairProgressText;
    private Button btnToggleManual;
    private View manualPairGroup;
    private Button btnToggleLocalVoice;
    private boolean manualPairOpen = false;
    private boolean localVoiceExpanded = false;
    private volatile boolean pairingInFlight = false;
    private String clipboardPairUrl = null;
    private View phoneControlBar;
    private TextView phoneControlText;
    private Button btnPhoneAccessibility;
    private View localVoiceBar;
    private TextView localVoiceStatus;
    private Button btnLocalPtt;
    private Button btnLocalLive;
    private View chatToolsBar;
    private TextView chatToolsStatus;
    private Button btnChatMenu;
    private boolean chatMenuOpen;
    private Button btnPairConnect;
    private Button btnScan;
    private Button btnUseStandalone;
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
    private PermissionRequest pendingWebMicRequest;
    private TextView voiceOrb;
    private boolean voiceOrbDragging;
    private float voiceOrbDownX;
    private float voiceOrbDownY;
    private float voiceOrbStartX;
    private float voiceOrbStartY;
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
    private boolean standaloneMode = false;
    private boolean nativeMode = false;
    private boolean chatWebLoaded = false;
    private boolean webInterfacesAttached = false;
    private volatile String currentWebOriginHost = STANDALONE_HOST;
    private volatile boolean nativeReconnecting = false;
    private boolean upgradedWebCacheNeedsClear = false;
    private boolean standaloneWatchdogRetried = false;
    private long appVersionCode = 0L;
    private final Runnable standaloneMountWatchdog = this::checkStandaloneMounted;
    private final Runnable pairedMountWatchdog = this::checkPairedMounted;

    private final AtomicReference<Bitmap> latestBitmap = new AtomicReference<>();
    private final AtomicReference<FrameMeta> latestMeta = new AtomicReference<>();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService decodeExecutor = Executors.newSingleThreadExecutor();
    private final Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG);
    private final Paint textPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private long lastDrawnSeq = -1L;
    private long lastFrameAt = 0L;
    private long lastSignalOverlayAt = 0L;
    private boolean hasDrawnFrame = false;
    private boolean placeholderDrawn = false;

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
    private boolean onceListen = false;
    private boolean onceListenStartedForSession = false;
    private boolean pendingOnceListen = false;
    private boolean activityResumed = false;
    private boolean skipOnceListen = false;
    private boolean explicitListenLaunch = false;
    private boolean sleepAfterTranscript = false;
    private final Runnable onceListenTimeout = this::onOnceListenTimeout;
    private volatile boolean nativeMicRunning = false;
    private volatile AudioRecord nativeMicRecord = null;
    private android.media.audiofx.AcousticEchoCanceler nativeMicAec = null;
    private android.media.audiofx.NoiseSuppressor nativeMicNs = null;
    private Thread nativeMicThread = null;
    private boolean pendingNativeMicStart = false;
    private volatile boolean webLiveSessionActive = false;
    private volatile boolean webLiveConnecting = false;
    private volatile boolean webLiveAiMuted = false;
    private volatile String webLiveTarget = "phone";
    private volatile String webLiveCaption = "";
    private boolean resumeHandsFreeMic = false;
    private boolean bridgeLiveVoiceActive = false;
    private android.net.ConnectivityManager.NetworkCallback uiNetworkCallback;
    private volatile boolean networkCallbackPrimed = false;
    private final Runnable networkReconnectRunnable = () -> {
        if (isFinishing() || isDestroyed() || standaloneMode || !chatMode || token == null || token.isEmpty()) {
            return;
        }
        Log.i(TAG, "Network changed while paired; re-probing saved PC endpoints");
        attemptNativeReconnectFromWeb(false);
    };
    private final android.content.BroadcastReceiver a11yEventReceiver = new android.content.BroadcastReceiver() {
        @Override
        public void onReceive(android.content.Context context, Intent intent) {
            if (intent == null || intent.getAction() == null) return;
            String action = intent.getAction();
            if (A11yControlProvider.ACTION_A11Y_STATE_CHANGED.equals(action)) {
                boolean connected = intent.getBooleanExtra(A11yControlProvider.EXTRA_CONNECTED, false);
                notifyAccessibilityStateChanged(connected);
                if (connected) {
                    syncRelayConfigToA11y();
                }
            } else if (A11yControlProvider.ACTION_OVERLAY_TOGGLE_AI_MUTE.equals(action)) {
                requestToggleAiMuteFromOverlay();
            } else if (A11yControlProvider.ACTION_OVERLAY_STOP.equals(action)) {
                boolean hardStop = intent.getBooleanExtra(A11yControlProvider.EXTRA_HARD_STOP, false);
                stopLiveVoiceFromOverlay(hardStop);
            }
        }
    };

    private final FloatingVoiceOrbOverlay.Callbacks voiceOverlayCallbacks = new FloatingVoiceOrbOverlay.Callbacks() {
        @Override
        public void onOpenApp() {
            bringOmniToFront();
        }

        @Override
        public void onToggleAiMute() {
            handler.post(() -> {
                webLiveAiMuted = !webLiveAiMuted;
                evalWebLive("window.OmniPhoneLive && window.OmniPhoneLive.toggleAiMute()");
            });
        }

        @Override
        public void onStopSession(boolean hardStop) {
            handler.post(() -> stopLiveVoiceFromOverlay(hardStop));
        }
    };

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
        cleanOlderInstallStateIfNeeded();
        activeInstance = new java.lang.ref.WeakReference<>(this);
        android.content.IntentFilter a11yFilter = new android.content.IntentFilter();
        a11yFilter.addAction(A11yControlProvider.ACTION_A11Y_STATE_CHANGED);
        a11yFilter.addAction(A11yControlProvider.ACTION_OVERLAY_TOGGLE_AI_MUTE);
        a11yFilter.addAction(A11yControlProvider.ACTION_OVERLAY_STOP);
        ContextCompat.registerReceiver(this, a11yEventReceiver, a11yFilter, ContextCompat.RECEIVER_NOT_EXPORTED);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        setContentView(R.layout.activity_omni);
        bindViews();
        if (upgradedWebCacheNeedsClear && chatWebView != null) {
            upgradedWebCacheNeedsClear = false;
            try {
                chatWebView.clearCache(true);
                chatWebView.clearHistory();
            } catch (Throwable t) {
                Log.w(TAG, "WebView upgrade cache clear skipped", t);
            }
        }
        installSystemInsets();
        surfaceView.getHolder().addCallback(this);
        rendererThread = new Thread(new Renderer(), "omni-renderer");
        rendererRunning = true;
        rendererThread.start();

        boolean launchListenOnce = getIntent() != null && getIntent().getBooleanExtra(EXTRA_LISTEN_ONCE, false);
        if (launchListenOnce && !hasMicPermission()) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
        }

        String savedBase = OmniPairing.base(this);
        String savedToken = OmniPairing.token(this);
        boolean autoPc = OmniPairing.shouldAutoConnectPc(this) && savedBase != null && savedToken != null;
        if (hasBundledStandaloneWeb()) {
            // Standalone-first: always boot immediately into the bundled on-device UI
            // WITHOUT overwriting preferredMode so a paired PC auto-reconnects cleanly.
            showStandaloneChatMode(false);
            if (autoPc) {
                baseUrl = savedBase;
                token = savedToken;
                sessionCode = OmniPairing.sessionCode(this);
                probeSavedPcOnLaunch(savedBase, savedToken, sessionCode);
            }
        } else if (savedBase != null && savedToken != null) {
            baseUrl = savedBase;
            token = savedToken;
            sessionCode = OmniPairing.sessionCode(this);
            showChatMode();
            ensurePhoneControl();
        } else {
            showPairingBar();
            statusText.setText("Ready to pair with your PC (optional).");
        }
        applyDebugVoice(getIntent());
        applyDebugUpdateFeed(getIntent());
        noteListenLaunch(getIntent());
        requestOnceListen();
    }

    private void bindViews() {
        statusText = findViewById(R.id.statusText);
        phoneUpdateStatus = findViewById(R.id.phoneUpdateStatus);
        taskPanel = findViewById(R.id.taskPanel);
        taskThrobber = findViewById(R.id.taskThrobber);
        taskTitle = findViewById(R.id.taskTitle);
        taskActions = findViewById(R.id.taskActions);
        overlayText = findViewById(R.id.overlayText);
        voiceText = findViewById(R.id.voiceText);
        pairError = findViewById(R.id.pairError);
        pairingBar = findViewById(R.id.pairingBar);
        pairNetworkTip = findViewById(R.id.pairNetworkTip);
        btnPastePair = findViewById(R.id.btnPastePair);
        pairProgressRow = findViewById(R.id.pairProgressRow);
        pairProgressText = findViewById(R.id.pairProgressText);
        btnToggleManual = findViewById(R.id.btnToggleManual);
        manualPairGroup = findViewById(R.id.manualPairGroup);
        btnToggleLocalVoice = findViewById(R.id.btnToggleLocalVoice);
        phoneControlBar = findViewById(R.id.phoneControlBar);
        phoneControlText = findViewById(R.id.phoneControlText);
        btnPhoneAccessibility = findViewById(R.id.btnPhoneAccessibility);
        localVoiceBar = findViewById(R.id.localVoiceBar);
        localVoiceStatus = findViewById(R.id.localVoiceStatus);
        btnLocalPtt = findViewById(R.id.btnLocalPtt);
        btnLocalLive = findViewById(R.id.btnLocalLive);
        chatToolsBar = findViewById(R.id.chatToolsBar);
        chatToolsStatus = findViewById(R.id.chatToolsStatus);
        btnChatMenu = findViewById(R.id.btnChatMenu);
        btnPairConnect = findViewById(R.id.btnPairConnect);
        btnScan = findViewById(R.id.btnScan);
        btnUseStandalone = findViewById(R.id.btnUseStandalone);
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
        configureChatWebView(chatWebView);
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
        if (btnUseStandalone != null) {
            btnUseStandalone.setOnClickListener(v -> showStandaloneChatMode());
            btnUseStandalone.setVisibility(hasBundledStandaloneWeb() ? View.VISIBLE : View.GONE);
        }
        if (btnPastePair != null) {
            btnPastePair.setOnClickListener(v -> {
                if (clipboardPairUrl != null && !clipboardPairUrl.isEmpty()) {
                    linkInput.setText(clipboardPairUrl);
                    attemptConnect();
                }
            });
        }
        if (btnToggleManual != null) {
            btnToggleManual.setOnClickListener(v -> setManualPairOpen(!manualPairOpen));
        }
        if (btnToggleLocalVoice != null) {
            btnToggleLocalVoice.setOnClickListener(v -> {
                localVoiceExpanded = !localVoiceExpanded;
                updateLocalVoiceBar();
            });
        }
        btnPairShow.setOnClickListener(v -> {
            if (pairingBar.getVisibility() == View.VISIBLE) {
                pairingBar.setVisibility(View.GONE);
            } else {
                pairingBar.setVisibility(View.VISIBLE);
                showPairError(null);
            }
        });
        btnTarget.setOnClickListener(v -> toggleTarget());
        btnBridge.setOnClickListener(v -> startActivity(new Intent(this, BridgeActivity.class)));
        btnPhoneAccessibility.setOnClickListener(v ->
                startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)));
        if (btnChatMenu != null) {
            btnChatMenu.setOnClickListener(v -> {
                chatMenuOpen = !chatMenuOpen;
                btnChatMenu.setText(chatMenuOpen ? "Close" : "Menu");
                updateLocalVoiceBar();
                if (modeBar != null) modeBar.setVisibility(chatMode && chatMenuOpen ? View.VISIBLE : View.GONE);
            });
        }
        btnDisconnect.setOnClickListener(v -> disconnect());
        View.OnTouchListener pttTouch = (v, event) -> {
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
        };
        btnPtt.setOnTouchListener(pttTouch);
        if (btnLocalPtt != null) btnLocalPtt.setOnTouchListener(pttTouch);
        btnLive.setOnClickListener(v -> toggleLive());
        if (btnLocalLive != null) btnLocalLive.setOnClickListener(v -> toggleLive());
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
        if (onceListen) finishOnceListen(null);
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
        boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        if (requestCode == REQ_MIC) {
            if (granted) {
                if (pendingWebMicRequest != null) {
                    pendingWebMicRequest.grant(pendingWebMicRequest.getResources());
                    pendingWebMicRequest = null;
                }
                if (pendingNativeMicStart) {
                    pendingNativeMicStart = false;
                    boolean started = startNativeMicCapture();
                    evalWebLive("window.__omnideskNativeMicPermission && window.__omnideskNativeMicPermission(" + started + ")");
                }
                if (pendingOnceListen) requestOnceListen();
            } else {
                if (pendingWebMicRequest != null) {
                    pendingWebMicRequest.deny();
                    pendingWebMicRequest = null;
                }
                if (pendingNativeMicStart) {
                    pendingNativeMicStart = false;
                    evalWebLive("window.__omnideskNativeMicPermission && window.__omnideskNativeMicPermission(false)");
                }
                pendingOnceListen = false;
                voiceText("Allow the microphone, then open OmniDesk again or hold to speak.");
            }
            return;
        }
        if (requestCode != REQ_CAMERA) return;
        if (pendingScan) {
            pendingScan = false;
            if (granted) startQrScan();
            else showPairError("Camera permission is required to scan the pairing QR.");
        }
    }

    private void setManualPairOpen(boolean open) {
        manualPairOpen = open;
        if (manualPairGroup != null) {
            manualPairGroup.setVisibility(open ? View.VISIBLE : View.GONE);
        }
        if (btnToggleManual != null) {
            btnToggleManual.setText(open ? "Hide manual code entry" : "Enter code or link manually");
        }
    }

    private void showPairError(String message) {
        if (pairError == null) return;
        String trimmed = message == null ? "" : message.trim();
        pairError.setText(trimmed);
        pairError.setVisibility(trimmed.isEmpty() ? View.GONE : View.VISIBLE);
    }

    private void setPairingBusy(boolean busy, String stepLabel) {
        pairingInFlight = busy;
        if (pairProgressRow != null) {
            pairProgressRow.setVisibility(busy ? View.VISIBLE : View.GONE);
        }
        if (pairProgressText != null && stepLabel != null) {
            pairProgressText.setText(stepLabel);
        }
        if (btnScan != null) btnScan.setEnabled(!busy);
        if (btnPairConnect != null) btnPairConnect.setEnabled(!busy);
        if (btnPastePair != null) btnPastePair.setEnabled(!busy);
    }

    private void updatePairingNetworkBanner() {
        boolean onWifi = OmniPairing.isOnWifi(this);
        if (pairingBar != null && pairingBar.getVisibility() == View.VISIBLE) {
            updateModePill(OmniPairing.networkBadge(this));
        }
        if (pairNetworkTip != null) {
            pairNetworkTip.setVisibility(!onWifi ? View.VISIBLE : View.GONE);
        }
    }

    private void refreshClipboardPairButton() {
        if (btnPastePair == null) return;
        if (token != null && !token.isEmpty()) {
            clipboardPairUrl = null;
            btnPastePair.setVisibility(View.GONE);
            return;
        }
        String found = null;
        try {
            android.content.ClipboardManager cm =
                    (android.content.ClipboardManager) getSystemService(android.content.Context.CLIPBOARD_SERVICE);
            if (cm != null && cm.hasPrimaryClip() && cm.getPrimaryClip() != null && cm.getPrimaryClip().getItemCount() > 0) {
                CharSequence clip = cm.getPrimaryClip().getItemAt(0).coerceToText(this);
                if (clip != null) {
                    String text = clip.toString().trim();
                    OmniPairing.Input parsed = OmniPairing.parse(text);
                    if (parsed != null && parsed.base != null && parsed.code != null && !parsed.code.isEmpty()) {
                        found = text;
                    }
                }
            }
        } catch (Exception ignored) {
        }
        clipboardPairUrl = found;
        btnPastePair.setVisibility(found != null ? View.VISIBLE : View.GONE);
    }

    private void attemptConnect() {
        if (pairingInFlight) return;
        String raw = linkInput.getText().toString().trim();
        String manualBase = baseInput.getText().toString().trim();
        OmniPairing.Input parsed = OmniPairing.parse(raw);
        String code = parsed != null ? parsed.code : raw;
        if (parsed != null && parsed.base != null && parsed.code == null) code = null;
        java.util.List<String> candidates = OmniPairing.connectionCandidates(
                this,
                parsed,
                manualBase.isEmpty() ? null : manualBase,
                OmniPairing.base(this));
        if (candidates.isEmpty()) {
            setManualPairOpen(true);
            showPairError("Enter the PC address (https://... or http://192.168.x.x:3841) and pairing code, or scan the QR code.");
            return;
        }
        if (code == null || code.isEmpty()) {
            setManualPairOpen(true);
            showPairError("Enter the pairing code or scan the QR code.");
            return;
        }
        showPairError(null);
        statusText.setText("Pairing…");
        setPairingBusy(true, "Connecting via " + OmniPairing.describeBase(candidates.get(0)) + "…");
        final String connectCode = code;
        final java.util.List<String> connectBases = candidates;
        new Thread(() -> {
            Exception lastError = null;
            for (int i = 0; i < connectBases.size(); i++) {
                String connectBase = connectBases.get(i);
                final String step = i == 0
                        ? "Connecting via " + OmniPairing.describeBase(connectBase) + "…"
                        : "Switching to " + OmniPairing.describeBase(connectBase) + "…";
                runOnUiThread(() -> {
                    if (pairProgressText != null) pairProgressText.setText(step);
                });
                try {
                    OmniPairing.PairResult result = OmniPairing.exchange(this, connectBase, connectCode, "Android phone");
                    String b = result.base;
                    String t = result.token;
                    OmniPairing.rememberWorkingBase(this, b, connectBases);
                    runOnUiThread(() -> {
                        setPairingBusy(false, null);
                        OmniPairing.save(this, b, t, result.sessionCode, "Android phone");
                        OmniPairing.rememberWorkingBase(this, b, connectBases);
                        baseUrl = b;
                        token = t;
                        sessionCode = result.sessionCode;
                        syncRelayConfigToA11y();
                        chatWebLoaded = false;
                        showChatMode();
                        ensurePhoneControl();
                    });
                    return;
                } catch (Exception e) {
                    lastError = e;
                    if (!OmniPairing.shouldTryNextBase(e)) break;
                }
            }
            final String message = OmniPairing.friendlyError(this, lastError, connectBases);
            runOnUiThread(() -> {
                setPairingBusy(false, null);
                showPairError(message);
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
            java.util.List<String> bases = OmniPairing.orderedSavedBases(this, base);
            Exception lastError = null;
            for (String candidate : bases) {
                try {
                    String ticket = OmniPairing.fetchTicket(this, candidate, tokenValue);
                    final String wsUrl = OmniPairing.wsUrl(candidate, ticket);
                    final String working = candidate;
                    OmniPairing.rememberWorkingBase(this, working, bases);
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
            final String message = OmniPairing.friendlyError(this, lastError, bases);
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
        if (hasBundledStandaloneWeb()) {
            showStandaloneChatMode();
        } else {
            showPairingBar();
            statusText.setText("Disconnected.");
            overlayText.setText("Pair to begin");
        }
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
        syncRelayConfigToA11y();
        showPairingBar();
        statusText.setText("Pair required.");
        showPairError(reason);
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
        chatMode = false;
        nativeMode = false;
        localVoiceExpanded = false;
        pairingBar.setVisibility(View.VISIBLE);
        if (taskPanel != null) taskPanel.setVisibility(View.GONE);
        updatePhoneControlBar();
        updateLocalVoiceBar();
        updatePairingNetworkBanner();
        refreshClipboardPairButton();
        btnPairShow.setText("Hide pairing");
        videoContainer.setVisibility(View.GONE);
        controls.setVisibility(View.GONE);
        chatWebView.setVisibility(View.GONE);
        showNativeChrome(true);
        chatMenuOpen = false;
        if (chatToolsBar != null) chatToolsBar.setVisibility(View.GONE);
        btnMode.setEnabled(false);
        btnMode.setText("Pair to begin");
        if (modeBar != null) modeBar.setVisibility(View.GONE);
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

    private boolean hasBundledStandaloneWeb() {
        java.io.InputStream in = null;
        try {
            in = getAssets().open("www/index.html");
            return true;
        } catch (IOException ignored) {
            return false;
        } finally {
            if (in != null) {
                try { in.close(); } catch (IOException ignored) { }
            }
        }
    }

    private void cleanOlderInstallStateIfNeeded() {
        try {
            long versionCode;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                versionCode = getPackageManager()
                        .getPackageInfo(getPackageName(), 0)
                        .getLongVersionCode();
            } else {
                versionCode = getPackageManager()
                        .getPackageInfo(getPackageName(), 0)
                        .versionCode;
            }
            appVersionCode = versionCode;
            android.content.SharedPreferences prefs = getSharedPreferences("omni_bridge", MODE_PRIVATE);
            long lastCleaned = prefs.getLong("last_cleaned_version_code", -1L);
            if (lastCleaned == versionCode) {
                return;
            }
            String dataDir = getApplicationInfo().dataDir;
            java.io.File[] staleDirs = new java.io.File[]{
                    new java.io.File(dataDir, "app_webview/Default/Service Worker"),
                    new java.io.File(dataDir, "app_webview/Service Worker"),
                    new java.io.File(dataDir, "app_webview/Default/Cache"),
                    new java.io.File(dataDir, "app_webview/Default/Code Cache"),
                    new java.io.File(getCacheDir(), "org.chromium.android_webview"),
                    new java.io.File(getCacheDir(), "updates"),
            };
            for (java.io.File dir : staleDirs) {
                deleteDirRecursive(dir);
            }
            prefs.edit()
                    .remove(BridgePrefs.RUNNING)
                    .putLong("last_cleaned_version_code", versionCode)
                    .commit();
            upgradedWebCacheNeedsClear = true;
            Log.i(TAG, "Cleaned stale WebView/SW caches upgrading from " + lastCleaned + " -> " + versionCode);
        } catch (Throwable t) {
            Log.w(TAG, "Upgrade cleanup skipped safely", t);
        }
    }

    private static void deleteDirRecursive(java.io.File target) {
        if (target == null || !target.exists()) return;
        try {
            if (target.isDirectory()) {
                java.io.File[] children = target.listFiles();
                if (children != null) {
                    for (java.io.File child : children) {
                        deleteDirRecursive(child);
                    }
                }
            }
            //noinspection ResultOfMethodCallIgnored
            target.delete();
        } catch (Throwable ignored) {
        }
    }

    private String standaloneUrlWithVersion() {
        return appVersionCode > 0 ? STANDALONE_URL + "&v=" + appVersionCode : STANDALONE_URL;
    }

    private String pairedRemoteUrlWithVersion(String base) {
        String clean = base == null ? "" : base.replaceAll("/+$", "");
        return appVersionCode > 0 ? clean + "/remote?v=" + appVersionCode : clean + "/remote";
    }

    private void scheduleMountWatchdog(boolean isStandalone) {
        handler.removeCallbacks(standaloneMountWatchdog);
        handler.removeCallbacks(pairedMountWatchdog);
        handler.postDelayed(isStandalone ? standaloneMountWatchdog : pairedMountWatchdog, 5000L);
    }

    private void cancelMountWatchdogs() {
        handler.removeCallbacks(standaloneMountWatchdog);
        handler.removeCallbacks(pairedMountWatchdog);
    }

    private void checkStandaloneMounted() {
        if (isFinishing() || isDestroyed() || !standaloneMode || chatWebView == null) return;
        chatWebView.evaluateJavascript("Boolean(window.__OMNIDESK_MOUNTED__)", value -> {
            if ("true".equals(value)) return;
            if (!standaloneWatchdogRetried && !isFinishing() && !isDestroyed() && standaloneMode) {
                standaloneWatchdogRetried = true;
                Log.w(TAG, "Standalone UI not mounted after 5s; clearing cache and reloading once");
                try {
                    chatWebView.clearCache(true);
                } catch (Throwable ignored) {
                }
                chatWebView.loadUrl(standaloneUrlWithVersion());
            }
        });
    }

    private void checkPairedMounted() {
        if (isFinishing() || isDestroyed() || standaloneMode || !chatMode || chatWebView == null) return;
        chatWebView.evaluateJavascript("Boolean(window.__OMNIDESK_MOUNTED__)", value -> {
            if ("true".equals(value)) return;
            if (!isFinishing() && !isDestroyed() && !standaloneMode && chatMode && hasBundledStandaloneWeb()) {
                Log.w(TAG, "Paired UI not mounted after 5s; falling back to standalone UI and retrying PC in background");
                showStandaloneChatMode(false);
                attemptNativeReconnectFromWeb(false);
            }
        });
    }

    private android.webkit.WebResourceResponse serveStandaloneAsset(String rawPath) {
        String clean = rawPath == null ? "" : rawPath.trim();
        while (clean.startsWith("/")) clean = clean.substring(1);
        if (clean.contains("..")) return null;

        boolean looksLikeFile = false;
        int lastSlash = clean.lastIndexOf('/');
        String lastSeg = lastSlash >= 0 ? clean.substring(lastSlash + 1) : clean;
        if (lastSeg.contains(".")) looksLikeFile = true;

        String assetPath = (clean.isEmpty() || !looksLikeFile || clean.equals("remote") || clean.startsWith("remote/"))
                ? "www/index.html"
                : "www/" + clean;

        java.util.Map<String, String> headers = new java.util.HashMap<>();
        headers.put("Cache-Control", "no-store, no-cache, must-revalidate");
        headers.put("Pragma", "no-cache");
        headers.put("Expires", "0");
        headers.put("Access-Control-Allow-Origin", "https://" + STANDALONE_HOST);

        String mime = guessMimeType(assetPath);
        String encoding = (mime.startsWith("text/") || mime.contains("javascript") || mime.contains("json") || mime.contains("svg"))
                ? "UTF-8"
                : null;
        try {
            java.io.InputStream stream = getAssets().open(assetPath);
            return new android.webkit.WebResourceResponse(mime, encoding, 200, "OK", headers, stream);
        } catch (IOException e) {
            if (looksLikeFile) return null;
            try {
                java.io.InputStream fallback = getAssets().open("www/index.html");
                return new android.webkit.WebResourceResponse("text/html", "UTF-8", 200, "OK", headers, fallback);
            } catch (IOException ignored) {
                return null;
            }
        }
    }

    private static String guessMimeType(String path) {
        String lower = path.toLowerCase(java.util.Locale.US);
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
        if (lower.endsWith(".css")) return "text/css";
        if (lower.endsWith(".json") || lower.endsWith(".webmanifest")) return "application/json";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".ico")) return "image/x-icon";
        if (lower.endsWith(".woff2")) return "font/woff2";
        if (lower.endsWith(".woff")) return "font/woff";
        if (lower.endsWith(".wasm")) return "application/wasm";
        return "application/octet-stream";
    }

    private boolean isTrustedStandaloneOrigin() {
        return standaloneMode && STANDALONE_HOST.equalsIgnoreCase(currentWebOriginHost);
    }

    private boolean isTrustedPairedOrigin() {
        if (standaloneMode || token == null || token.trim().isEmpty()) return false;
        String activeHost = currentWebOriginHost == null ? "" : currentWebOriginHost.trim();
        if (activeHost.isEmpty()) return false;
        if (baseUrl != null && !baseUrl.trim().isEmpty()) {
            try {
                String baseHost = android.net.Uri.parse(baseUrl).getHost();
                if (baseHost != null && baseHost.equalsIgnoreCase(activeHost)) return true;
            } catch (Exception ignored) {
            }
        }
        try {
            for (String candidate : OmniPairing.orderedSavedBases(this, baseUrl)) {
                if (candidate == null || candidate.trim().isEmpty()) continue;
                try {
                    String candidateHost = android.net.Uri.parse(candidate).getHost();
                    if (candidateHost != null && candidateHost.equalsIgnoreCase(activeHost)) return true;
                } catch (Exception ignored) {
                }
            }
        } catch (Exception ignored) {
        }
        return false;
    }

    private boolean isTrustedPhoneBridgeOrigin() {
        return isTrustedStandaloneOrigin() || isTrustedPairedOrigin();
    }

    private void stopPhoneBridgeIfIdle() {
        if (!webLiveSessionActive && !webLiveConnecting && PhoneBridgeService.isServiceRunning()) {
            try {
                stopService(new Intent(this, PhoneBridgeService.class));
            } catch (Exception ignored) {
            }
        }
    }

    private void probeSavedPcOnLaunch(final String savedBase, final String savedToken, final String savedCode) {
        new Thread(() -> {
            java.util.List<String> bases = OmniPairing.orderedSavedBases(this, savedBase);
            for (String candidate : bases) {
                try {
                    OmniPairing.PairResult revived = OmniPairing.revive(
                            this, candidate, savedToken, savedCode, "Android phone");
                    OmniPairing.rememberWorkingBase(this, revived.base, bases);
                    runOnUiThread(() -> {
                        if (isFinishing() || isDestroyed()) return;
                        baseUrl = revived.base;
                        token = revived.token;
                        sessionCode = revived.sessionCode;
                        chatWebLoaded = false;
                        showChatMode();
                    });
                    return;
                } catch (Exception ignored) {
                }
            }
            // PC is offline/asleep: remain smoothly in standalone mode and keep saved session intact.
        }, "omni-launch-pc-probe").start();
    }

    private void showStandaloneChatMode() {
        showStandaloneChatMode(true);
    }

    private void showStandaloneChatMode(boolean persistPreferredMode) {
        standaloneMode = true;
        currentWebOriginHost = STANDALONE_HOST;
        if (persistPreferredMode) {
            OmniPairing.setPreferredMode(this, OmniPairing.MODE_STANDALONE);
        }
        chatMode = true;
        nativeMode = false;
        chatMenuOpen = false;
        stopTaskPoll();
        if (onceListen) finishOnceListen(null);
        stopListening();
        if (link != null) {
            link.close();
            link = null;
        }
        // Zero-FGS standalone operation: phone commands execute in-process directly on AutoControlService.
        stopPhoneBridgeIfIdle();
        syncRelayConfigToA11y();
        pairingBar.setVisibility(View.GONE);
        videoContainer.setVisibility(View.GONE);
        controls.setVisibility(View.GONE);
        chatWebView.setVisibility(View.VISIBLE);
        showNativeChrome(false);
        updatePhoneControlBar();
        if (chatToolsBar != null) chatToolsBar.setVisibility(View.GONE);
        updateLocalVoiceBar();
        if (topBar != null) topBar.setVisibility(View.GONE);
        btnMode.setEnabled(false);
        btnMode.setText("Standalone Phone");
        if (modeBar != null) modeBar.setVisibility(View.GONE);
        updateModePill("Phone");
        statusText.setText("Standalone Phone");
        applyRootPadding();
        loadStandaloneWeb();
    }

    private void attachWebInterfacesOnce() {
        if (chatWebView == null || webInterfacesAttached) return;
        webInterfacesAttached = true;
        chatWebView.addJavascriptInterface(new PhoneBridgeJs(), "OmniPhoneBridge");
        chatWebView.addJavascriptInterface(new PhoneLiveNativeJs(), "OmniPhoneLiveNative");
    }

    /**
     * Per Android's WebView contract, once onRenderProcessGone fires the WebView instance is
     * permanently dead and must be detached, destroyed, and replaced with a fresh WebView.
     */
    private boolean recreateChatWebView() {
        if (isFinishing() || isDestroyed()) return false;
        WebView oldView = chatWebView;
        if (oldView == null) return false;
        ViewGroup parent = oldView.getParent() instanceof ViewGroup
                ? (ViewGroup) oldView.getParent()
                : null;
        if (parent == null) return false;
        int index = parent.indexOfChild(oldView);
        ViewGroup.LayoutParams lp = oldView.getLayoutParams();
        int visibility = oldView.getVisibility();
        int viewId = oldView.getId();
        try {
            oldView.setWebViewClient(new WebViewClient());
            oldView.setWebChromeClient(null);
            parent.removeView(oldView);
            oldView.destroy();
        } catch (Throwable ignored) {
        }
        webInterfacesAttached = false;
        chatWebLoaded = false;
        WebView fresh = new WebView(this);
        fresh.setId(viewId);
        fresh.setVisibility(visibility);
        if (lp != null) {
            fresh.setLayoutParams(lp);
        }
        if (index >= 0 && index <= parent.getChildCount()) {
            parent.addView(fresh, index);
        } else {
            parent.addView(fresh);
        }
        chatWebView = fresh;
        configureChatWebView(chatWebView);
        attachWebInterfacesOnce();
        return true;
    }

    private void loadStandaloneWeb() {
        if (chatWebView == null) return;
        standaloneMode = true;
        currentWebOriginHost = STANDALONE_HOST;
        configureChatWebView(chatWebView);
        attachWebInterfacesOnce();
        chatWebView.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                try {
                    String h = url == null ? null : android.net.Uri.parse(url).getHost();
                    currentWebOriginHost = h == null ? "" : h;
                } catch (Exception ignored) {
                    currentWebOriginHost = "";
                }
            }

            @Override
            public android.webkit.WebResourceResponse shouldInterceptRequest(
                    WebView view,
                    android.webkit.WebResourceRequest request) {
                android.net.Uri uri = request != null ? request.getUrl() : null;
                if (uri != null && STANDALONE_HOST.equalsIgnoreCase(uri.getHost())) {
                    return serveStandaloneAsset(uri.getPath());
                }
                return null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, android.webkit.WebResourceRequest request) {
                android.net.Uri uri = request != null ? request.getUrl() : null;
                if (uri != null && STANDALONE_HOST.equalsIgnoreCase(uri.getHost())) return false;
                String url = uri != null ? uri.toString() : null;
                if (url != null && (url.startsWith("http://") || url.startsWith("https://"))) {
                    try {
                        startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW, uri));
                    } catch (Exception ignored) {
                    }
                }
                return true;
            }
            @Override
            public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                Log.w(TAG, "Standalone WebView renderer gone; recreating WebView cleanly without killing process");
                cancelMountWatchdogs();
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    if (recreateChatWebView()) {
                        loadStandaloneWeb();
                    }
                });
                return true;
            }
        });
        String currentUrl = chatWebView.getUrl();
        if (currentUrl == null || !currentUrl.startsWith("https://" + STANDALONE_HOST)) {
            chatWebView.loadUrl(standaloneUrlWithVersion());
        }
        chatWebLoaded = true;
        scheduleMountWatchdog(true);
    }

    private void showChatMode() {
        standaloneMode = false;
        if (baseUrl != null) {
            try {
                String h = android.net.Uri.parse(baseUrl).getHost();
                currentWebOriginHost = h == null ? "" : h;
            } catch (Exception ignored) {
                currentWebOriginHost = "";
            }
        }
        if (token != null && !token.isEmpty()) {
            OmniPairing.setPreferredMode(this, OmniPairing.MODE_PC);
        }
        chatMode = true;
        nativeMode = false;
        chatMenuOpen = false;
        stopTaskPoll();
        if (onceListen) finishOnceListen(null);
        stopListening();
        if (link != null) {
            link.close();
            link = null;
        }
        startPhoneBridge();
        pairingBar.setVisibility(View.GONE);
        videoContainer.setVisibility(View.GONE);
        controls.setVisibility(View.GONE);
        chatWebView.setVisibility(View.VISIBLE);
        showNativeChrome(false);
        updatePhoneControlBar();
        if (chatToolsBar != null) chatToolsBar.setVisibility(View.GONE);
        updateLocalVoiceBar();
        if (topBar != null) topBar.setVisibility(View.GONE);
        btnMode.setEnabled(true);
        btnMode.setText("Native screen");
        if (modeBar != null) modeBar.setVisibility(View.GONE);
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
        chatMenuOpen = false;
        if (chatToolsBar != null) chatToolsBar.setVisibility(View.GONE);
        updateLocalVoiceBar();
        if (modeBar != null) modeBar.setVisibility(View.GONE);
        btnMode.setEnabled(true);
        btnMode.setText("Chat with Omni");
        updateModePill("Native");
        updateScreenAction();
        statusText.setText("Native screen");
        applyRootPadding();
        startTaskPoll();
        if (link == null || !link.isOpen()) {
            startLink(baseUrl, token);
        }
    }

    private void loadChatWeb() {
        if (baseUrl == null || token == null || chatWebView == null) return;
        configureChatWebView(chatWebView);
        attachWebInterfacesOnce();
        chatWebView.setWebViewClient(new WebViewClient() {
            private boolean isTrustedHost(String url) {
                if (url == null) return false;
                if (baseUrl != null && url.startsWith(baseUrl)) return true;
                for (String candidate : OmniPairing.orderedSavedBases(OmniActivity.this, baseUrl)) {
                    if (candidate != null && url.startsWith(candidate)) return true;
                }
                return false;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                try {
                    String h = url == null ? null : android.net.Uri.parse(url).getHost();
                    currentWebOriginHost = h == null ? "" : h;
                } catch (Exception ignored) {
                    currentWebOriginHost = "";
                }
            }

            @Override
            public android.webkit.WebResourceResponse shouldInterceptRequest(
                    WebView view,
                    android.webkit.WebResourceRequest request) {
                android.net.Uri uri = request != null ? request.getUrl() : null;
                if (uri != null && STANDALONE_HOST.equalsIgnoreCase(uri.getHost())) {
                    return serveStandaloneAsset(uri.getPath());
                }
                return null;
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, android.webkit.WebResourceRequest request) {
                String url = request != null && request.getUrl() != null ? request.getUrl().toString() : null;
                if (isTrustedHost(url)) return false;
                if (url != null && (url.startsWith("http://") || url.startsWith("https://"))) {
                    try {
                        startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW, android.net.Uri.parse(url)));
                    } catch (Exception ignored) {
                    }
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                try {
                    String h = url == null ? null : android.net.Uri.parse(url).getHost();
                    currentWebOriginHost = h == null ? "" : h;
                } catch (Exception ignored) {
                    currentWebOriginHost = "";
                }
                if (isTrustedHost(url)) {
                    injectNativeSession(view);
                }
            }

            @Override
            public void onReceivedError(
                    WebView view,
                    android.webkit.WebResourceRequest request,
                    android.webkit.WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    cancelMountWatchdogs();
                    attemptNativeReconnectFromWeb(true);
                }
            }

            @Override
            public void onReceivedHttpError(
                    WebView view,
                    android.webkit.WebResourceRequest request,
                    android.webkit.WebResourceResponse errorResponse) {
                if (request != null && request.isForMainFrame()
                        && errorResponse != null && errorResponse.getStatusCode() >= 400) {
                    cancelMountWatchdogs();
                    if (hasBundledStandaloneWeb()) {
                        showStandaloneChatMode(false);
                        attemptNativeReconnectFromWeb(false);
                    } else {
                        attemptNativeReconnectFromWeb(true);
                    }
                }
            }

            @Override
            public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                Log.w(TAG, "Paired WebView renderer gone; recreating WebView cleanly without killing process");
                cancelMountWatchdogs();
                runOnUiThread(() -> {
                    if (isFinishing() || isDestroyed()) return;
                    if (!recreateChatWebView()) return;
                    if (hasBundledStandaloneWeb()) {
                        showStandaloneChatMode(false);
                    } else if (baseUrl != null && token != null) {
                        loadChatWeb();
                    }
                });
                return true;
            }
        });
        // Load the chat shell without putting the bearer token or session code in the URL.
        // The page adopts the already-issued session, so the user is not asked to type the code.
        chatWebView.loadUrl(pairedRemoteUrlWithVersion(baseUrl));
        scheduleMountWatchdog(false);
    }

    private final class PhoneLiveNativeJs {
        @android.webkit.JavascriptInterface
        public boolean hasNativeMic() {
            return true;
        }

        @android.webkit.JavascriptInterface
        public boolean hasMicPermission() {
            return OmniActivity.this.hasMicPermission();
        }

        @android.webkit.JavascriptInterface
        public String startCapture() {
            if (!OmniActivity.this.hasMicPermission()) {
                pendingNativeMicStart = true;
                runOnUiThread(() -> ActivityCompat.requestPermissions(
                        OmniActivity.this,
                        new String[]{Manifest.permission.RECORD_AUDIO},
                        REQ_MIC));
                return "permission_requested";
            }
            return startNativeMicCapture() ? "started" : "failed";
        }

        @android.webkit.JavascriptInterface
        public void stopCapture() {
            stopNativeMicCapture();
        }

        @android.webkit.JavascriptInterface
        public boolean isAccessibilityRunning() {
            return A11yIpcClient.isEnabled(OmniActivity.this);
        }

        @android.webkit.JavascriptInterface
        public boolean isAccessibilityListed() {
            return BridgePrefs.accessibilityEnabled(OmniActivity.this);
        }

        @android.webkit.JavascriptInterface
        public void openAccessibilitySettings() {
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
                } catch (Exception e) {
                    Log.w(TAG, "Unable to open accessibility settings", e);
                }
            });
        }

        @android.webkit.JavascriptInterface
        public void openNativeScreen() {
            runOnUiThread(OmniActivity.this::showNativeMode);
        }

        @android.webkit.JavascriptInterface
        public void openPairing() {
            runOnUiThread(OmniActivity.this::showPairingBar);
        }

        @android.webkit.JavascriptInterface
        public boolean isPcPaired() {
            return token != null && !token.isEmpty() && baseUrl != null && !baseUrl.isEmpty();
        }

        @android.webkit.JavascriptInterface
        public void openStandaloneMode() {
            runOnUiThread(OmniActivity.this::showStandaloneChatMode);
        }

        @android.webkit.JavascriptInterface
        public String getStandaloneApiKey() {
            if (!isTrustedStandaloneOrigin()) return "";
            String key = OmniPairing.standaloneApiKey(OmniActivity.this);
            return key == null ? "" : key;
        }

        @android.webkit.JavascriptInterface
        public void saveStandaloneApiKey(final String key) {
            if (!isTrustedStandaloneOrigin()) return;
            OmniPairing.saveStandaloneApiKey(OmniActivity.this, key == null ? "" : key.trim());
        }

        @android.webkit.JavascriptInterface
        public String getStandaloneSettingsJson() {
            if (!isTrustedStandaloneOrigin()) return "";
            String json = OmniPairing.standaloneSettings(OmniActivity.this);
            return json == null ? "" : json;
        }

        @android.webkit.JavascriptInterface
        public void saveStandaloneSettingsJson(final String json) {
            if (!isTrustedStandaloneOrigin()) return;
            OmniPairing.saveStandaloneSettings(OmniActivity.this, json == null ? "" : json);
        }

        @android.webkit.JavascriptInterface
        public String getStandaloneChatJson() {
            if (!isTrustedStandaloneOrigin()) return "";
            String json = OmniPairing.standaloneChatHistory(OmniActivity.this);
            return json == null ? "" : json;
        }

        @android.webkit.JavascriptInterface
        public void saveStandaloneChatJson(final String json) {
            if (!isTrustedStandaloneOrigin()) return;
            OmniPairing.saveStandaloneChatHistory(OmniActivity.this, json == null ? "" : json);
        }

        @android.webkit.JavascriptInterface
        public void onSessionUpdated(final String newToken, final String newSessionCode) {
            if (newToken == null || newToken.trim().isEmpty()) return;
            runOnUiThread(() -> {
                String cleanToken = newToken.trim();
                String cleanCode = (newSessionCode == null || newSessionCode.trim().isEmpty())
                        ? (sessionCode == null ? "" : sessionCode)
                        : newSessionCode.trim();
                token = cleanToken;
                sessionCode = cleanCode;
                if (baseUrl != null && !baseUrl.isEmpty()) {
                    OmniPairing.save(OmniActivity.this, baseUrl, cleanToken, cleanCode, "Android phone");
                }
                syncRelayConfigToA11y();
                startPhoneBridge();
            });
        }

        @android.webkit.JavascriptInterface
        public void updateEndpoints(final String endpointsJson) {
            if (endpointsJson == null || endpointsJson.trim().isEmpty()) return;
            try {
                java.util.List<String> incoming = new java.util.ArrayList<>();
                String trimmed = endpointsJson.trim();
                if (trimmed.startsWith("[")) {
                    org.json.JSONArray arr = new org.json.JSONArray(trimmed);
                    for (int i = 0; i < arr.length(); i++) {
                        String u = arr.optString(i, "");
                        if (!u.isEmpty() && !"null".equals(u)) incoming.add(u);
                    }
                } else {
                    JSONObject obj = new JSONObject(trimmed);
                    String tunnel = obj.optString("tunnel", "");
                    if (!tunnel.isEmpty() && !"null".equals(tunnel)) incoming.add(tunnel);
                    String lan = obj.optString("lan", "");
                    if (!lan.isEmpty() && !"null".equals(lan)) incoming.add(lan);
                    org.json.JSONArray extraLans = obj.optJSONArray("extraLans");
                    if (extraLans != null) {
                        for (int i = 0; i < extraLans.length(); i++) {
                            String u = extraLans.optString(i, "");
                            if (!u.isEmpty() && !"null".equals(u)) incoming.add(u);
                        }
                    }
                }
                if (!incoming.isEmpty()) {
                    OmniPairing.mergeAlternateBases(OmniActivity.this, incoming);
                    syncRelayConfigToA11y();
                }
            } catch (Throwable t) {
                Log.w(TAG, "updateEndpoints parse failed", t);
            }
        }

        @android.webkit.JavascriptInterface
        public void reconnectSession() {
            runOnUiThread(() -> attemptNativeReconnectFromWeb(false));
        }

        @android.webkit.JavascriptInterface
        public void clearSavedSession() {
            runOnUiThread(() -> {
                OmniPairing.clear(OmniActivity.this);
                sessionCode = "";
                token = null;
                baseUrl = null;
                disconnect();
            });
        }

        @android.webkit.JavascriptInterface
        public void onLevels(final double userLevel, final double aiLevel, final boolean active, final boolean muted) {
            runOnUiThread(() -> {
                boolean wasLive = webLiveSessionActive || webLiveConnecting;
                webLiveSessionActive = active;
                webLiveAiMuted = muted;
                liveMic = active && !pttActive;
                if (!active) setLiveMicLabel("Live mic: off");
                if (active && !wasLive && activityResumed) {
                    updatePhoneBridgeLiveVoice(true, webLiveCaption);
                } else if (!active && !webLiveConnecting && bridgeLiveVoiceActive) {
                    updatePhoneBridgeLiveVoice(false, "");
                }
                if (!activityResumed && (active || webLiveConnecting)) {
                    A11yIpcClient.updateVoiceOverlayLevels(OmniActivity.this, (float) userLevel, (float) aiLevel, muted);
                } else if (!active && !webLiveConnecting) {
                    A11yIpcClient.hideVoiceOverlay(OmniActivity.this);
                }
                updateVoiceOrb((float) userLevel, (float) aiLevel, active, muted);
            });
        }

        @android.webkit.JavascriptInterface
        public void onVoiceState(
                final boolean active,
                final boolean connecting,
                final boolean aiMuted,
                final String targetName,
                final String caption) {
            runOnUiThread(() -> {
                webLiveSessionActive = active;
                webLiveConnecting = connecting;
                webLiveAiMuted = aiMuted;
                webLiveTarget = "pc".equalsIgnoreCase(targetName) ? "pc" : "phone";
                webLiveCaption = caption == null ? "" : caption.trim();
                boolean isLive = active || connecting;
                if (isLive) {
                    if (activityResumed || bridgeLiveVoiceActive) {
                        updatePhoneBridgeLiveVoice(true, webLiveCaption);
                    }
                    if (!activityResumed) {
                        A11yIpcClient.showVoiceOverlay(
                                OmniActivity.this,
                                webLiveTarget,
                                webLiveCaption,
                                connecting && !active,
                                aiMuted);
                    }
                } else {
                    A11yIpcClient.hideVoiceOverlay(OmniActivity.this);
                    if (bridgeLiveVoiceActive) {
                        updatePhoneBridgeLiveVoice(false, "");
                    }
                }
            });
        }

        @android.webkit.JavascriptInterface
        public void onTaskOverlayState(
                final String model,
                final String caption,
                final boolean running,
                final String targetName) {
            runOnUiThread(() -> {
                String cleanTarget = "pc".equalsIgnoreCase(targetName) ? "pc" : "phone";
                if (model != null && !model.trim().isEmpty()) {
                    A11yIpcClient.updateOverlayModel(OmniActivity.this, model.trim());
                }
                if (caption != null && !caption.trim().isEmpty()) {
                    A11yIpcClient.updateExecutionOverlay(
                            OmniActivity.this,
                            cleanTarget,
                            caption.trim(),
                            running,
                            activityResumed,
                            model == null ? "" : model.trim());
                }
            });
        }

        @android.webkit.JavascriptInterface
        public boolean returnToApp() {
            return A11yIpcClient.returnToApp(OmniActivity.this);
        }

        @android.webkit.JavascriptInterface
        public String getTheme() {
            return resolveSavedIsDarkTheme() ? "dark" : "light";
        }

        @android.webkit.JavascriptInterface
        public void setTheme(final String theme) {
            final boolean isDark = "dark".equalsIgnoreCase(theme);
            try {
                getSharedPreferences("omni_fast_flags", MODE_PRIVATE)
                        .edit()
                        .putString("uiTheme", isDark ? "dark" : "light")
                        .apply();
            } catch (Throwable ignored) {
            }
            runOnUiThread(() -> applyNativeTheme(isDark));
        }
    }

    private boolean resolveSavedIsDarkTheme() {
        try {
            String saved = getSharedPreferences("omni_fast_flags", MODE_PRIVATE)
                    .getString("uiTheme", null);
            if ("dark".equalsIgnoreCase(saved)) return true;
            if ("light".equalsIgnoreCase(saved)) return false;
        } catch (Throwable ignored) {
        }
        return false;
    }

    private void applyNativeTheme(boolean isDark) {
        try {
            int bg = isDark ? Color.parseColor("#09090B") : Color.WHITE;
            android.view.View contentRoot = findViewById(android.R.id.content);
            if (contentRoot != null) {
                contentRoot.setBackgroundColor(bg);
            }
            if (chatWebView != null) {
                chatWebView.setBackgroundColor(bg);
            }
            if (getWindow() != null) {
                getWindow().getDecorView().setBackgroundColor(bg);
                getWindow().setStatusBarColor(bg);
                getWindow().setNavigationBarColor(bg);
                WindowInsetsControllerCompat controller =
                        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
                if (controller != null) {
                    controller.setAppearanceLightStatusBars(!isDark);
                    controller.setAppearanceLightNavigationBars(!isDark);
                }
            }
        } catch (Throwable ignored) {
        }
    }

    private synchronized boolean startNativeMicCapture() {
        if (nativeMicRunning) return true;
        if (!hasMicPermission()) return false;
        // Stop any legacy SpeechRecognizer so AudioRecord has clean mic access
        if (onceListen) finishOnceListen(null);
        stopListening();

        final int sampleRate = 16000;
        final int minBuf = AudioRecord.getMinBufferSize(
                sampleRate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT);
        final int bufferSize = Math.max(minBuf * 2, 1600 * 4);
        AudioRecord record = null;
        try {
            record = new AudioRecord(
                    MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                    sampleRate,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    bufferSize);
            if (record.getState() != AudioRecord.STATE_INITIALIZED) {
                record.release();
                record = new AudioRecord(
                        MediaRecorder.AudioSource.MIC,
                        sampleRate,
                        AudioFormat.CHANNEL_IN_MONO,
                        AudioFormat.ENCODING_PCM_16BIT,
                        bufferSize);
            }
            if (record.getState() != AudioRecord.STATE_INITIALIZED) {
                record.release();
                return false;
            }
            // Enable hardware acoustic echo cancellation & noise suppression when supported
            // so loudspeaker AI speech does not bleed back into Gemini Live VAD.
            int sessionId = record.getAudioSessionId();
            try {
                if (android.media.audiofx.AcousticEchoCanceler.isAvailable()) {
                    nativeMicAec = android.media.audiofx.AcousticEchoCanceler.create(sessionId);
                    if (nativeMicAec != null) nativeMicAec.setEnabled(true);
                }
            } catch (Throwable t) {
                Log.w(TAG, "AEC enable skipped", t);
            }
            try {
                if (android.media.audiofx.NoiseSuppressor.isAvailable()) {
                    nativeMicNs = android.media.audiofx.NoiseSuppressor.create(sessionId);
                    if (nativeMicNs != null) nativeMicNs.setEnabled(true);
                }
            } catch (Throwable t) {
                Log.w(TAG, "NS enable skipped", t);
            }
            record.startRecording();
        } catch (Exception e) {
            Log.w(TAG, "Native mic start failed", e);
            if (record != null) {
                try { record.release(); } catch (Exception ignored) { }
            }
            return false;
        }

        nativeMicRecord = record;
        nativeMicRunning = true;
        final AudioRecord activeRecord = record;
        nativeMicThread = new Thread(() -> {
            // 1600 samples at 16 kHz = 100 ms frames (low latency, matches Gemini Live)
            short[] pcm = new short[1600];
            byte[] bytes = new byte[pcm.length * 2];
            while (nativeMicRunning && nativeMicRecord == activeRecord) {
                int read;
                try {
                    read = activeRecord.read(pcm, 0, pcm.length);
                } catch (Exception e) {
                    break;
                }
                if (read <= 0) {
                    if (read < 0) break;
                    continue;
                }
                double sumSq = 0.0;
                for (int i = 0; i < read; i++) {
                    short sample = pcm[i];
                    double norm = sample / 32768.0;
                    sumSq += norm * norm;
                    bytes[i * 2] = (byte) (sample & 0xff);
                    bytes[i * 2 + 1] = (byte) ((sample >> 8) & 0xff);
                }
                double rms = Math.sqrt(sumSq / read);
                double level = Math.min(1.0, rms * 4.5);
                final String b64 = android.util.Base64.encodeToString(bytes, 0, read * 2, android.util.Base64.NO_WRAP);
                final String levelStr = String.format(java.util.Locale.US, "%.4f", level);
                handler.post(() -> {
                    if (nativeMicRunning && chatWebView != null) {
                        chatWebView.evaluateJavascript(
                                "window.__omnideskNativeMicChunk && window.__omnideskNativeMicChunk(\"" + b64 + "\"," + levelStr + ")",
                                null);
                    }
                });
            }
        }, "omni-native-mic");
        nativeMicThread.setDaemon(true);
        nativeMicThread.start();
        return true;
    }

    private synchronized void stopNativeMicCapture() {
        nativeMicRunning = false;
        if (nativeMicAec != null) {
            try { nativeMicAec.release(); } catch (Throwable ignored) { }
            nativeMicAec = null;
        }
        if (nativeMicNs != null) {
            try { nativeMicNs.release(); } catch (Throwable ignored) { }
            nativeMicNs = null;
        }
        AudioRecord rec = nativeMicRecord;
        nativeMicRecord = null;
        if (rec != null) {
            try { rec.stop(); } catch (Exception ignored) { }
            try { rec.release(); } catch (Exception ignored) { }
        }
        Thread t = nativeMicThread;
        nativeMicThread = null;
        if (t != null) {
            t.interrupt();
        }
    }

    private final class PhoneBridgeJs {
        @android.webkit.JavascriptInterface
        public String call(String path, String method, String body) {
            // Restrict direct phone control JS bridge strictly to trusted local standalone or paired PC origins
            // so untrusted origins cannot read screen/clipboard or tap directly, while paired WebView relay
            // fallback works across Cloudflare Tunnel, Tailscale, and LAN.
            if (!isTrustedPhoneBridgeOrigin()) {
                try {
                    JSONObject envelope = new JSONObject();
                    envelope.put("status", 403);
                    envelope.put("body", new JSONObject().put("ok", false).put("error", "phone bridge restricted to trusted OmniDesk origin").toString());
                    return envelope.toString();
                } catch (Exception ignored) {
                    return "{\"status\":403,\"body\":\"{\\\"ok\\\":false}\"}";
                }
            }
            String safePath = path == null || path.isEmpty() ? "/status" : path;
            if (!safePath.equals("/status")
                    && !safePath.equals("/health")
                    && !safePath.equals("/ui")
                    && !safePath.equals("/screenshot")
                    && !safePath.equals("/apps")
                    && !safePath.equals("/browsers")
                    && !safePath.equals("/tap")
                    && !safePath.equals("/long_press")
                    && !safePath.equals("/swipe")
                    && !safePath.equals("/scroll")
                    && !safePath.equals("/type")
                    && !safePath.equals("/node_action")
                    && !safePath.equals("/key")
                    && !safePath.equals("/launch")
                    && !safePath.equals("/open_url")
                    && !safePath.equals("/wake")
                    && !safePath.equals("/clipboard")
                    && !safePath.equals("/stop")) {
                try {
                    JSONObject envelope = new JSONObject();
                    envelope.put("status", 400);
                    envelope.put("body", new JSONObject().put("ok", false).put("error", "unsupported path").toString());
                    return envelope.toString();
                } catch (Exception ignored) {
                    return "{\"status\":400,\"body\":\"{\\\"ok\\\":false}\"}";
                }
            }
            String safeMethod = method == null || method.isEmpty() ? "GET" : method.toUpperCase(java.util.Locale.US);
            try {
                // Execute against dedicated :a11y process over Binder IPC.
                JSONObject resp = A11yIpcClient.dispatch(
                        getApplicationContext(),
                        safeMethod,
                        safePath,
                        body,
                        PhoneBridgeService.isRelayWsConnected(getApplicationContext()));
                int status = resp.optInt("status", resp.optBoolean("ok", true) ? 200 : 400);
                JSONObject envelope = new JSONObject();
                envelope.put("status", status);
                envelope.put("body", resp.toString());
                return envelope.toString();
            } catch (Exception e) {
                try {
                    JSONObject envelope = new JSONObject();
                    envelope.put("status", 500);
                    envelope.put("body", new JSONObject().put("ok", false).put("error", safe(e.getMessage())).toString());
                    return envelope.toString();
                } catch (Exception ignored) {
                    return "{\"status\":500,\"body\":\"{\\\"ok\\\":false}\"}";
                }
            }
        }
    }

    private void showNativeRetryScreen(boolean busy, String message) {
        if (chatWebView == null) return;
        String safeMsg = android.text.TextUtils.htmlEncode(
                message == null || message.trim().isEmpty()
                        ? "Unable to reach your PC. Check Wi-Fi or HTTPS tunnel."
                        : message.trim());
        String html = "<!doctype html><html><head><meta charset='utf-8'>"
                + "<meta name='viewport' content='width=device-width,initial-scale=1'>"
                + "<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;"
                + "background:#09090B;color:#f4f4f5;font-family:system-ui,-apple-system,sans-serif;padding:24px;box-sizing:border-box}"
                + ".card{width:100%;max-width:340px;background:#111114;border:1px solid rgba(255,255,255,.08);"
                + "border-radius:16px;padding:24px;text-align:center}"
                + ".spin{width:28px;height:28px;border:3px solid rgba(16,185,129,.2);border-top-color:#10b981;"
                + "border-radius:50%;margin:0 auto 14px;animation:r .8s linear infinite}"
                + "@keyframes r{to{transform:rotate(360deg)}}"
                + "h2{font-size:16px;margin:0 0 8px}p{font-size:12px;color:#a1a1aa;margin:0 0 18px;line-height:1.45}"
                + "button{width:100%;min-height:44px;border-radius:12px;border:0;font-size:13px;font-weight:600;cursor:pointer;margin-top:8px}"
                + ".primary{background:#059669;color:#fff}.sec{background:rgba(255,255,255,.08);color:#e4e4e7}"
                + "</style></head><body><div class='card'>"
                + (busy ? "<div class='spin'></div><h2>Reconnecting to PC…</h2>" : "<h2>Connection Interrupted</h2>")
                + "<p>" + safeMsg + "</p>"
                + "<button class='primary' onclick='window.OmniPhoneLiveNative&&window.OmniPhoneLiveNative.reconnectSession()'>"
                + (busy ? "Refreshing…" : "Retry Connection") + "</button>"
                + (hasBundledStandaloneWeb()
                    ? "<button class='sec' onclick='window.OmniPhoneLiveNative&&window.OmniPhoneLiveNative.openStandaloneMode()'>Use Phone Only</button>"
                    : "")
                + "<button class='sec' onclick='window.OmniPhoneLiveNative&&window.OmniPhoneLiveNative.openPairing()'>"
                + "Pair / Scan QR</button></div></body></html>";
        chatWebView.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
    }

    private void attemptNativeReconnectFromWeb(boolean showRetryHtmlOnFail) {
        if (nativeReconnecting) return;
        nativeReconnecting = true;
        final String currentBase = baseUrl;
        final String currentToken = token;
        final String currentCode = sessionCode;
        if (showRetryHtmlOnFail) {
            showNativeRetryScreen(true, "Checking Wi-Fi LAN and HTTPS tunnel…");
        }
        new Thread(() -> {
            java.util.List<String> bases = OmniPairing.orderedSavedBases(this, currentBase);
            boolean confirmedRevoked = false;
            String lastErr = null;
            for (String candidate : bases) {
                try {
                    OmniPairing.PairResult revived = OmniPairing.revive(
                            this, candidate, currentToken, currentCode, "Android phone");
                    OmniPairing.rememberWorkingBase(this, revived.base, bases);
                    runOnUiThread(() -> {
                        boolean baseChanged = currentBase == null || !currentBase.equals(revived.base);
                        baseUrl = revived.base;
                        token = revived.token;
                        sessionCode = revived.sessionCode;
                        startPhoneBridge();
                        if (chatWebView != null) {
                            String curUrl = chatWebView.getUrl();
                            boolean onErrorOrBlank = curUrl == null || curUrl.startsWith("data:")
                                    || curUrl.equals("about:blank");
                            if (baseChanged || showRetryHtmlOnFail || onErrorOrBlank) {
                                chatWebView.loadUrl(pairedRemoteUrlWithVersion(revived.base));
                            } else {
                                injectNativeSession(chatWebView);
                            }
                        }
                        nativeReconnecting = false;
                    });
                    return;
                } catch (Exception e) {
                    lastErr = e.getMessage();
                    if (lastErr != null && lastErr.toLowerCase(java.util.Locale.US).contains("revoked")) {
                        confirmedRevoked = true;
                        break;
                    }
                }
            }
            final boolean isRevoked = confirmedRevoked;
            final String errText = OmniPairing.friendlyError(this,
                    lastErr == null ? null : new java.io.IOException(lastErr), bases);
            runOnUiThread(() -> {
                nativeReconnecting = false;
                if (isRevoked) {
                    showPairingBar();
                    showPairError("Session was revoked on host PC. Scan a fresh QR code to pair.");
                } else if (showRetryHtmlOnFail) {
                    showNativeRetryScreen(false, errText);
                }
            });
        }, "omni-native-reconnect").start();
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
        taskTitle.setText(latest.isEmpty()
                ? ("phone".equals(target) ? "Working on your phone" : "Working on your PC")
                : latest);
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
                        lastFrameAt = System.currentTimeMillis();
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

    private boolean useWebLiveVoice() {
        return chatWebLoaded && chatWebView != null && (standaloneMode || token != null);
    }

    private void evalWebLive(String script) {
        if (chatWebView == null) return;
        chatWebView.evaluateJavascript(script, null);
    }

    private void configureChatWebView(WebView view) {
        if (view == null) return;
        applyNativeTheme(resolveSavedIsDarkTheme());
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setMediaPlaybackRequiresUserGesture(false);
        view.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onPermissionRequest(PermissionRequest request) {
                runOnUiThread(() -> {
                    boolean wantsMic = false;
                    for (String resource : request.getResources()) {
                        if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource)) wantsMic = true;
                    }
                    if (!wantsMic) {
                        request.deny();
                        return;
                    }
                    if (!hasMicPermission()) {
                        pendingWebMicRequest = request;
                        ActivityCompat.requestPermissions(OmniActivity.this, new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
                        return;
                    }
                    request.grant(request.getResources());
                });
            }
        });
    }

    private void ensureVoiceOrb() {
        if (voiceOrb != null) return;
        TextView orb = new TextView(this);
        orb.setGravity(Gravity.CENTER);
        orb.setTextColor(Color.WHITE);
        orb.setTextSize(11);
        orb.setBackgroundColor(0xE6111114);
        orb.setPadding(dp(6), dp(6), dp(6), dp(6));
        orb.setText("You\nAI");
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(dp(72), dp(72));
        params.gravity = Gravity.TOP | Gravity.START;
        params.leftMargin = dp(16);
        params.topMargin = dp(120);
        ((ViewGroup) getWindow().getDecorView()).addView(orb, params);
        orb.setOnTouchListener((v, event) -> {
            switch (event.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    voiceOrbDragging = false;
                    voiceOrbDownX = event.getRawX();
                    voiceOrbDownY = event.getRawY();
                    voiceOrbStartX = v.getX();
                    voiceOrbStartY = v.getY();
                    return true;
                case MotionEvent.ACTION_MOVE:
                    float dx = event.getRawX() - voiceOrbDownX;
                    float dy = event.getRawY() - voiceOrbDownY;
                    if (Math.hypot(dx, dy) > dp(6)) voiceOrbDragging = true;
                    v.setX(voiceOrbStartX + dx);
                    v.setY(voiceOrbStartY + dy);
                    return true;
                case MotionEvent.ACTION_UP:
                    if (!voiceOrbDragging) evalWebLive("window.OmniPhoneLive && window.OmniPhoneLive.toggleAiMute()");
                    return true;
                default:
                    return true;
            }
        });
        voiceOrb = orb;
        orb.setVisibility(View.GONE);
    }

    private void updateVoiceOrb(float userLevel, float aiLevel, boolean active, boolean muted) {
        ensureVoiceOrb();
        boolean webVisible = chatWebView != null && chatWebView.getVisibility() == View.VISIBLE;
        if (!active || webVisible) {
            voiceOrb.setVisibility(View.GONE);
            return;
        }
        int userBars = Math.max(1, Math.round(userLevel * 4));
        int aiBars = muted ? 0 : Math.max(1, Math.round(aiLevel * 4));
        voiceOrb.setText("You " + userBars + "\nAI " + (muted ? "off" : aiBars));
        voiceOrb.setVisibility(View.VISIBLE);
    }

    private void toggleLive() {
        if (onceListen) finishOnceListen(null);
        if (useWebLiveVoice()) {
            if (!hasMicPermission()) {
                ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
                return;
            }
            liveMic = !liveMic;
            setLiveMicLabel(liveMic ? "Live mic: on" : "Live mic: off");
            evalWebLive(liveMic
                    ? "window.OmniPhoneLive && window.OmniPhoneLive.start()"
                    : "window.OmniPhoneLive && window.OmniPhoneLive.stop()");
            voiceText(liveMic ? "Gemini Live is listening." : "Gemini Live stopped.");
            return;
        }
        if (liveMic) {
            liveMic = false;
            stopListening();
            setLiveMicLabel("Live mic: off");
        } else {
            if (!hasMicPermission()) {
                ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
                return;
            }
            liveMic = true;
            setLiveMicLabel("Live mic: on");
            startListening();
        }
    }

    private void startPtt() {
        if (onceListen) finishOnceListen(null);
        if (pttActive || liveMic) return;
        if (useWebLiveVoice()) {
            if (!hasMicPermission()) {
                ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
                return;
            }
            pttActive = true;
            evalWebLive("window.OmniPhoneLive && window.OmniPhoneLive.start()");
            voiceText("Gemini Live is listening. Release to stop.");
            return;
        }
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
        if (useWebLiveVoice() && !liveMic) {
            evalWebLive("window.OmniPhoneLive && window.OmniPhoneLive.stop()");
            voiceText("Gemini Live stopped.");
            return;
        }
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
            if (onceListen) voiceText("Listening once…");
            else voiceText(pttActive ? "Listening… release to send." : "Live mic — speak naturally.");
        } catch (Exception e) {
            listening = false;
            if (onceListen) finishOnceListen("Speech recognizer unavailable: " + safe(e.getMessage()) + " Microphone off.");
            else voiceText("Speech recognizer unavailable: " + safe(e.getMessage()));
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
        onceListen = false;
        pendingNativeMicStart = false;
        webLiveSessionActive = false;
        webLiveConnecting = false;
        resumeHandsFreeMic = false;
        handler.removeCallbacks(onceListenTimeout);
        stopListening();
        stopNativeMicCapture();
        evalWebLive("window.OmniPhoneLive && window.OmniPhoneLive.stop()");
        A11yIpcClient.hideVoiceOverlay(this);
        if (bridgeLiveVoiceActive) {
            updatePhoneBridgeLiveVoice(false, "");
        }
        if (voiceOrb != null) voiceOrb.setVisibility(View.GONE);
        setLiveMicLabel("Live mic: off");
    }

    private void stopLiveVoiceFromOverlay() {
        stopLiveVoiceFromOverlay(false);
    }

    private void stopLiveVoiceFromOverlay(boolean hardStop) {
        pttActive = false;
        liveMic = false;
        webLiveSessionActive = false;
        webLiveConnecting = false;
        resumeHandsFreeMic = false;
        A11yIpcClient.cancelActiveGesture(this);
        A11yIpcClient.hideVoiceOverlay(this);
        stopNativeMicCapture();
        evalWebLive("window.OmniPhoneLive && window.OmniPhoneLive.stop()");
        PhoneBridgeService.requestRemoteAbortStatic(getApplicationContext(), hardStop);
        if (bridgeLiveVoiceActive) {
            updatePhoneBridgeLiveVoice(false, "");
        }
        if (voiceOrb != null) voiceOrb.setVisibility(View.GONE);
        setLiveMicLabel("Live mic: off");
    }

    private void bringOmniToFront() {
        try {
            Intent intent = new Intent(getApplicationContext(), OmniActivity.class);
            intent.setAction(Intent.ACTION_MAIN);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK
                    | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            startActivity(intent);
        } catch (Exception e) {
            Log.w(TAG, "Failed to bring OmniDesk to front", e);
        }
    }

    private void noteListenLaunch(Intent intent) {
        if (intent == null) return;
        if (intent.getBooleanExtra(EXTRA_LISTEN_ONCE, false)) {
            intent.removeExtra(EXTRA_LISTEN_ONCE);
            explicitListenLaunch = true;
            onceListenStartedForSession = false;
            skipOnceListen = false;
        }
    }

    private void requestOnceListen() {
        // When paired or standalone in chatMode, the unified WebView Voice Orb owns the microphone via native AudioRecord.
        if (chatMode && (standaloneMode || (token != null && !token.isEmpty()))) return;
        // While unpaired, never hijack the mic on app launch unless explicitly launched via the Speak shortcut.
        if ((token == null || token.isEmpty()) && !explicitListenLaunch) return;
        if (!activityResumed || skipOnceListen || onceListen || liveMic || pttActive) return;
        if (onceListenStartedForSession) return;
        if (!hasMicPermission()) {
            pendingOnceListen = true;
            return;
        }
        pendingOnceListen = false;
        explicitListenLaunch = false;
        startOnceListen();
    }

    private void startOnceListen() {
        onceListen = true;
        onceListenStartedForSession = true;
        startListening();
        if (!listening) {
            finishOnceListen("Could not start listening. Microphone off.");
            return;
        }
        handler.removeCallbacks(onceListenTimeout);
        handler.postDelayed(onceListenTimeout, ONCE_LISTEN_TIMEOUT_MS);
    }

    private void onOnceListenTimeout() {
        if (!onceListen) return;
        finishOnceListen("No speech heard. Microphone off.");
    }

    private void finishOnceListen(String message) {
        boolean wasOnce = onceListen;
        onceListen = false;
        handler.removeCallbacks(onceListenTimeout);
        if (wasOnce) stopListening();
        if (message != null && !message.isEmpty()) voiceText(message);
    }

    private void setLiveMicLabel(String label) {
        if (btnLive != null) btnLive.setText(label);
        if (btnLocalLive != null) btnLocalLive.setText(label);
    }

    private void sendTranscript(String transcript) {
        String text = transcript == null ? "" : transcript.trim();
        if (text.isEmpty()) return;
        boolean pcSession = token != null && !token.isEmpty() && baseUrl != null && !baseUrl.isEmpty();
        boolean sleep = sleepAfterTranscript;
        sleepAfterTranscript = false;
        PhonePhrase phrase = parsePhonePhrase(text);
        if (phrase.switchToPc) {
            if (!pcSession) {
                voiceText("Pair with the PC before switching control back to the PC.");
                return;
            }
            switchTargetThen("pc", null, sleep);
            return;
        }
        if (phrase.switchToPhone) {
            if (pcSession) switchTargetThen("phone", phrase.remainder, sleep);
            else if (phrase.remainder.isEmpty()) voiceText("Controlling this phone.");
            else runLocalVoice(phrase.remainder, sleep);
            return;
        }
        String lower = text.toLowerCase();
              boolean wantsPc = lower.contains("on my pc") || lower.contains("on the pc")
                      || lower.contains("for my pc") || lower.contains("to my pc")
                      || lower.contains("on pc") || lower.contains("to the pc");
              boolean wantsPhone = lower.contains("on my phone") || lower.contains("on this phone")
                      || lower.contains("to my phone") || lower.contains("on phone");
              if (wantsPc && !pcSession) {
                voiceText("PC is not connected. Say \"switch to phone\" to control this phone.");
                return;
              }
              if (wantsPc) {
                target = "pc";
              } else if (wantsPhone) {
                target = "phone";
              }
              if (!pcSession || "phone".equals(target)) {
                runLocalVoice(text);
                return;
              }
        voiceText("Sending: " + abbreviate(text, 140));
        new Thread(() -> {
            try {
                JSONObject response = OmniPairing.voiceCommand(this, baseUrl, token, text);
                runOnUiThread(() -> {
                    String summary = response.optString("summary", "");
                    if (summary.isEmpty()) summary = "Voice command sent.";
                    voiceText(sleep ? summary + " Microphone off." : summary);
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
                runOnUiThread(() -> {
                    voiceText("PC is unreachable right now. Reconnect to run this task on your PC.");
                });
            }
        }).start();
    }

    private static final class PhonePhrase {
        final boolean switchToPhone;
        final boolean switchToPc;
        final String remainder;

        PhonePhrase(boolean switchToPhone, boolean switchToPc, String remainder) {
            this.switchToPhone = switchToPhone;
            this.switchToPc = switchToPc;
            this.remainder = remainder;
        }
    }

    private static PhonePhrase parsePhonePhrase(String raw) {
        String text = raw == null ? "" : raw.trim();
        // Strip optional neutral wake prefix without forcing a switch to phone
        java.util.regex.Matcher wake = java.util.regex.Pattern
                .compile("(?i)^(?:(?:hey|ok|okay)\\s+)?(?:omni|omnidesk)\\b[,:;\\-\\s]*")
                .matcher(text);
        if (wake.find()) {
            text = text.substring(wake.end()).trim();
        }
        String lower = text.toLowerCase(java.util.Locale.US).replaceAll("[.!?]+$", "").trim();
        if (lower.matches("(switch|swap)\\s+to\\s+(?:the\\s+|my\\s+)?(pc|computer|desktop|windows|laptop)")) {
            return new PhonePhrase(false, true, "");
        }
        java.util.regex.Matcher swap = java.util.regex.Pattern
                .compile("(?i)^(?:switch|swap)\\s+to\\s+(?:the\\s+|my\\s+)?phone\\b[,:]?\\s*")
                .matcher(text);
        java.util.regex.Matcher control = java.util.regex.Pattern
                .compile("(?i)^(?:control|use)\\s+(?:the\\s+|this\\s+|my\\s+)?phone\\b[,:]?\\s*")
                .matcher(text);
        java.util.regex.Matcher phoneControl = java.util.regex.Pattern
                .compile("(?i)^phone control\\b[,:]?\\s*")
                .matcher(text);
        java.util.regex.Matcher hit = swap.find() ? swap : control.find() ? control : phoneControl.find() ? phoneControl : null;
        if (hit == null) return new PhonePhrase(false, false, text);
        return new PhonePhrase(true, false, text.substring(hit.end()).trim());
    }

    private void switchTargetThen(String next, String remainder, boolean sleep) {
        voiceText("phone".equals(next) ? "Switching to this phone…" : "Switching to the PC…");
        new Thread(() -> {
            try {
                JSONObject response = OmniPairing.setTarget(this, baseUrl, token, next);
                runOnUiThread(() -> {
                    JSONObject ct = response.optJSONObject("controlTarget");
                    String t = ct == null ? next : ct.optString("activeTarget", next);
                    if (t != null && !t.isEmpty()) target = t;
                    updateTargetButton();
                    updateOverlay();
                    if ("phone".equals(target) && remainder != null && !remainder.isEmpty()) {
                        runLocalVoice(remainder, sleep);
                    } else {
                        voiceText(("phone".equals(target) ? "Controlling this phone." : "Controlling the PC.")
                                + (sleep ? " Microphone off." : ""));
                    }
                });
            } catch (Exception e) {
                runOnUiThread(() -> {
                    if ("phone".equals(next)) {
                        target = "phone";
                        updateTargetButton();
                        if (remainder != null && !remainder.isEmpty()) runLocalVoice(remainder, sleep);
                        else voiceText("Controlling this phone.");
                    } else {
                        voiceText("Target switch failed: " + safe(e.getMessage()));
                    }
                });
            }
        }).start();
    }

    private void runLocalVoice(String text) {
        runLocalVoice(text, false);
    }

    private void runLocalVoice(String text, boolean sleep) {
        voiceText("On this phone: " + abbreviate(text, 140));
        LocalPhoneVoice.Result result = LocalPhoneVoice.run(this, text);
        voiceText(sleep ? result.message + " Microphone off." : result.message);
        if (result.needsAccessibility) updatePhoneControlBar();
    }

    private boolean isDebuggable() {
        return (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
    }

    private void applyDebugUpdateFeed(Intent intent) {
        if (!isDebuggable() || intent == null) return;
        String feed = intent.getStringExtra("update_feed");
        if (feed == null || feed.trim().isEmpty()) return;
        PhoneAppUpdate.setDebugFeed(feed.trim());
        phoneUpdateChecked = false;
    }

    private void applyDebugVoice(Intent intent) {
        if (!isDebuggable() || intent == null) return;
        String spoken = intent.getStringExtra("voice_command");
        if (spoken == null || spoken.trim().isEmpty()) return;
        intent.removeExtra("voice_command");
        skipOnceListen = true;
        pendingOnceListen = false;
        if (onceListen) finishOnceListen(null);
        handler.post(() -> sendTranscript(spoken));
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        applyDebugVoice(intent);
        applyDebugUpdateFeed(intent);
        noteListenLaunch(intent);
        requestOnceListen();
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

    @Override public void onReadyForSpeech(Bundle bundle) { if (pttActive || liveMic || onceListen) voiceText(onceListen ? "Listening once…" : "Listening…"); }
    @Override public void onBeginningOfSpeech() { if (pttActive || liveMic || onceListen) voiceText("Listening…"); }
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
        boolean wasOnce = onceListen;
        if (text != null && !text.isEmpty()) {
            boolean wasLive = liveMic && !pttActive;
            if (wasOnce) {
                finishOnceListen(null);
                sleepAfterTranscript = true;
            }
            sendTranscript(text);
            if (wasLive) {
                // Keep the live stream going after a final result.
                startListening();
            }
        } else if (wasOnce) {
            finishOnceListen("I did not catch that. Microphone off.");
        }
        listening = false;
    }
    @Override public void onError(int error) {
        listening = false;
        pttActive = false;
        if (onceListen) {
            finishOnceListen(speechErrorMessage(error) + " Microphone off.");
            return;
        }
        if (onceListenStartedForSession && !liveMic) {
            // A second recognizer callback after the one listen already stopped.
            return;
        }
        voiceText(speechErrorMessage(error));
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

        private volatile boolean blackScreen = false;
        private long blackCheckAt = 0L;
        private long blackSince = 0L;

        private boolean isNearlyBlack(Bitmap bmp) {
            if (bmp == null) return false;
            try {
                Bitmap small = Bitmap.createScaledBitmap(bmp, 1, 1, true);
                try {
                    int argb = small.getPixel(0, 0);
                    int a = (argb >>> 24) & 0xFF;
                    if (a < 16) return false;
                    int r = (argb >>> 16) & 0xFF;
                    int g = (argb >>> 8) & 0xFF;
                    int b = argb & 0xFF;
                    return (r * 299 + g * 587 + b * 114) / 1000 < 12;
                } finally {
                    if (small != bmp) small.recycle();
                }
            } catch (Exception e) {
                return false;
            }
        }

            private void resetSurfaceRendering() {
            lastDrawnSeq = -1L;
            lastSignalOverlayAt = 0L;
            hasDrawnFrame = false;
            placeholderDrawn = false;
        }

        private void drawSurfacePlaceholder(String message) {
            Canvas canvas = surfaceView.getHolder().lockCanvas();
            if (canvas == null) return;
            canvas.drawColor(0xFF05080A);
            textPaint.setTextAlign(Paint.Align.CENTER);
            textPaint.setColor(0xFFB9C7C4);
            textPaint.setTextSize(15f);
            canvas.drawText(message, surfaceView.getWidth() / 2f, surfaceView.getHeight() / 2f, textPaint);
            surfaceView.getHolder().unlockCanvasAndPost(canvas);
            placeholderDrawn = true;
        }

        private void drawSurfaceOverlay(String message) {
            Canvas canvas = surfaceView.getHolder().lockCanvas();
            if (canvas == null) return;
            paint.setARGB(180, 0, 0, 0);
            canvas.drawRect(0, 0, surfaceView.getWidth(), surfaceView.getHeight(), paint);
            paint.setARGB(255, 0, 0, 0);
            textPaint.setTextAlign(Paint.Align.CENTER);
            textPaint.setColor(0xFFFFFFFF);
            textPaint.setTextSize(15f);
            canvas.drawText(message, surfaceView.getWidth() / 2f, surfaceView.getHeight() / 2f, textPaint);
            surfaceView.getHolder().unlockCanvasAndPost(canvas);
        }

        private final class Renderer implements Runnable {
            @Override
            public void run() {
                while (rendererRunning) {
                    Bitmap bitmap = latestBitmap.get();
                    FrameMeta meta = latestMeta.get();
                    long now = System.currentTimeMillis();
                    if (bitmap != null && meta != null) {
                        if (meta.seq != lastDrawnSeq) {
                            Canvas canvas = surfaceView.getHolder().lockCanvas();
                            if (canvas != null) {
                                Rect rect = displayRect();
                                canvas.drawColor(Color.BLACK);
                                canvas.drawBitmap(bitmap, null, rect, paint);
                                surfaceView.getHolder().unlockCanvasAndPost(canvas);
                                lastDrawnSeq = meta.seq;
                                hasDrawnFrame = true;
                                placeholderDrawn = false;
                            }
                        }
                        // Frames stopped (PC locked/asleep/bridge dropped): don't leave a black
                        // frame with no explanation; overlay a status over the last frame.
                        if (now - blackCheckAt > 2000L) {
                                                    blackCheckAt = now;
                                                    Bitmap current = latestBitmap.get();
                                                    if (current != null) {
                                                        if (isNearlyBlack(current)) {
                                                            if (blackSince == 0L) blackSince = now;
                                                            if (now - blackSince > 2000L) blackScreen = true;
                                                        } else {
                                                            blackSince = 0L;
                                                            blackScreen = false;
                                                        }
                                                    }
                                                }
                                                if (blackScreen) {
                                                    if (now - lastSignalOverlayAt > 1000L) {
                                                        drawSurfaceOverlay("PC screen is black or locked — unlock or reconnect");
                                                        lastSignalOverlayAt = now;
                                                    }
                                                } else if (now - lastFrameAt > 6000L && now - lastSignalOverlayAt > 1000L) {
                                                    drawSurfaceOverlay("Signal lost — reconnecting…");
                                                    lastSignalOverlayAt = now;
                                                }
                    } else if (!hasDrawnFrame && !placeholderDrawn) {
                        drawSurfacePlaceholder("Waiting for PC stream…");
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
        public void surfaceCreated(SurfaceHolder holder) {
            resetSurfaceRendering();
        }

        @Override
        public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {
            resetSurfaceRendering();
        }

        @Override
        public void surfaceDestroyed(SurfaceHolder holder) {
            resetSurfaceRendering();
        }

    @Override
        protected void onResume() {
            super.onResume();
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            activityResumed = true;
        sActivityResumed = true;
        A11yIpcClient.setActivityResumed(this, true);
        A11yIpcClient.hideVoiceOverlay(this);
        syncRelayConfigToA11y();
        registerUiNetworkCallback();
        ensurePhoneControl();
        maybeRequestBatteryOptimizationExemption();
        if (webLiveSessionActive || webLiveConnecting) {
            updatePhoneBridgeLiveVoice(true, webLiveCaption);
        } else if (resumeHandsFreeMic && chatMode && hasMicPermission() && !nativeMicRunning) {
            resumeHandsFreeMic = false;
            startNativeMicCapture();
        }
        updateLocalVoiceBar();
        updatePairingNetworkBanner();
        refreshClipboardPairButton();
        requestOnceListen();
        checkPhoneUpdate();
        if (chatMode && chatWebView != null) {
            try {
                chatWebView.onResume();
                chatWebView.resumeTimers();
            } catch (Throwable ignored) {
            }
        }
        if (chatMode && chatWebLoaded) {
            evalWebLive("window.omnideskOnNativeResume && window.omnideskOnNativeResume()");
        }
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (level >= TRIM_MEMORY_UI_HIDDEN
                && !activityResumed
                && !webLiveSessionActive
                && !webLiveConnecting
                && chatWebView != null) {
            try {
                chatWebView.onPause();
                chatWebView.pauseTimers();
            } catch (Throwable ignored) {
            }
        }
    }

    @Override
    protected void onPause() {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            activityResumed = false;
        sActivityResumed = false;
        A11yIpcClient.setActivityResumed(this, false);
        unregisterUiNetworkCallback();
        onceListenStartedForSession = false;
        skipOnceListen = false;
        explicitListenLaunch = false;
        handler.removeCallbacks(onceListenTimeout);
        onceListen = false;
        stopListening();

        boolean keepLiveInBackground = webLiveSessionActive || webLiveConnecting;
        if (keepLiveInBackground && chatWebLoaded) {
            // Keep the Gemini Live conversation & AudioRecord alive while other apps
            // (Home, YouTube Music, Chrome, etc.) are open, and show the floating Voice Orb capsule!
            updatePhoneBridgeLiveVoice(true, webLiveCaption);
            if (chatWebView != null) {
                chatWebView.resumeTimers();
            }
            if (voiceOrb != null) {
                voiceOrb.setVisibility(View.GONE);
            }
            A11yIpcClient.showVoiceOverlay(
                    this,
                    webLiveTarget,
                    webLiveCaption,
                    webLiveConnecting && !webLiveSessionActive,
                    webLiveAiMuted);
        } else if (chatMode) {
            // Idle standby: pause hands-free mic while backgrounded so no mic stays hot when unused
            resumeHandsFreeMic = nativeMicRunning;
            stopNativeMicCapture();
            A11yIpcClient.hideVoiceOverlay(this);
            if (voiceOrb != null) {
                voiceOrb.setVisibility(View.GONE);
            }
        } else {
            stopVoice();
        }
        super.onPause();
    }

    private void checkPhoneUpdate() {
        if (phoneUpdateChecked) return;
        phoneUpdateChecked = true;
        PhoneAppUpdate.check(this, message -> {
            if (phoneUpdateStatus == null) return;
            phoneUpdateStatus.setText(message);
            boolean quiet = message == null || message.toLowerCase().contains("up to date");
            phoneUpdateStatus.setVisibility(quiet ? View.GONE : View.VISIBLE);
        });
    }

    private void maybeRequestBatteryOptimizationExemption() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        if (!standaloneMode && (token == null || token.isEmpty())) return;
        try {
            android.content.SharedPreferences prefs = getSharedPreferences("omni_bridge", MODE_PRIVATE);
            if (prefs.getBoolean("battery_opt_prompted", false)) return;
            android.os.PowerManager pm = (android.os.PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null && pm.isIgnoringBatteryOptimizations(getPackageName())) return;
            prefs.edit().putBoolean("battery_opt_prompted", true).apply();
            Intent req = new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            req.setData(android.net.Uri.parse("package:" + getPackageName()));
            startActivity(req);
        } catch (Exception e) {
            Log.w(TAG, "battery optimization exemption prompt skipped", e);
        }
    }

    private void ensurePhoneControl() {
        if (standaloneMode || !OmniPairing.shouldAutoConnectPc(this)) {
            updatePhoneControlBar();
            updateLocalVoiceBar();
            return;
        }
        startPhoneBridge();
        updatePhoneControlBar();
        updateLocalVoiceBar();
    }

    private void startPhoneBridge() {
        if (!activityResumed) {
            return;
        }
        if (standaloneMode && !webLiveSessionActive && !webLiveConnecting) {
            return;
        }
        if (Build.VERSION.SDK_INT >= 33
                && ActivityCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(
                    this, new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFY);
        }
        Intent intent = new Intent(this, PhoneBridgeService.class);
        if (webLiveSessionActive || webLiveConnecting) {
            intent.putExtra(PhoneBridgeService.EXTRA_LIVE_VOICE_ACTIVE, true);
            intent.putExtra(PhoneBridgeService.EXTRA_VOICE_CAPTION, webLiveCaption);
            bridgeLiveVoiceActive = true;
        }
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                startForegroundService(intent);
            } else {
                startService(intent);
            }
        } catch (Throwable e) {
            Log.w(TAG, "phone bridge start failed", e);
        }
    }

    private void updatePhoneBridgeLiveVoice(boolean active, String caption) {
        if (!active && standaloneMode) {
            bridgeLiveVoiceActive = false;
            if (PhoneBridgeService.isServiceRunning()) {
                try {
                    stopService(new Intent(this, PhoneBridgeService.class));
                } catch (Throwable ignored) {
                }
            }
            return;
        }
        if (!active && !OmniPairing.shouldAutoConnectPc(this)) {
            bridgeLiveVoiceActive = false;
            return;
        }
        bridgeLiveVoiceActive = active;
        Intent intent = new Intent(this, PhoneBridgeService.class);
        intent.putExtra(PhoneBridgeService.EXTRA_LIVE_VOICE_ACTIVE, active);
        intent.putExtra(PhoneBridgeService.EXTRA_VOICE_CAPTION, caption == null ? "" : caption);
        try {
            if (PhoneBridgeService.isServiceRunning()) {
                startService(intent);
            } else if (activityResumed) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(intent);
                } else {
                    startService(intent);
                }
            }
        } catch (Throwable e) {
            Log.w(TAG, "phone bridge live voice sync failed", e);
        }
    }

    private void updatePhoneControlBar() {
        if (phoneControlBar == null) return;
        // In chatMode, the WebView renders a single unified banner with a 1-tap Open Accessibility button.
        if (chatMode) {
            phoneControlBar.setVisibility(View.GONE);
            return;
        }
        boolean running = A11yIpcClient.isEnabled(this);
        boolean listed = BridgePrefs.accessibilityEnabled(this);
        if (phoneControlText != null) {
            phoneControlText.setText(listed && !running
                    ? "OmniDesk Accessibility needs a quick off/on toggle to reconnect."
                    : "Accessibility is off. Turn it on to control this phone.");
        }
        phoneControlBar.setVisibility(!running ? View.VISIBLE : View.GONE);
    }

    private void updateLocalVoiceBar() {
        if (localVoiceBar == null) return;
        // In chatMode, the WebView Voice Orb handles all voice controls cleanly without duplicate chrome.
        // While unpaired, keep offline phone voice collapsed behind a subtle toggle so QR pairing stays 1-tap.
        boolean unpaired = !nativeMode && !chatMode;
        boolean showVoiceCard = unpaired && (localVoiceExpanded || liveMic || pttActive || onceListen);
        localVoiceBar.setVisibility(showVoiceCard ? View.VISIBLE : View.GONE);
        if (btnToggleLocalVoice != null) {
            btnToggleLocalVoice.setVisibility(unpaired ? View.VISIBLE : View.GONE);
            btnToggleLocalVoice.setText(showVoiceCard
                    ? "Hide offline phone voice"
                    : "Use offline phone voice without PC");
        }
        View hint = findViewById(R.id.localVoiceHint);
        if (hint != null) hint.setVisibility(chatMode ? View.GONE : View.VISIBLE);
        if (chatToolsStatus != null && localVoiceStatus != null) {
            CharSequence status = localVoiceStatus.getText();
            chatToolsStatus.setText(status == null ? "" : status);
        }
    }

    private void syncRelayConfigToA11y() {
        try {
            boolean autoConnect = OmniPairing.shouldAutoConnectPc(this) && !standaloneMode;
            String curBase = baseUrl != null ? baseUrl : OmniPairing.base(this);
            String curToken = token != null ? token : OmniPairing.token(this);
            java.util.List<String> alts = OmniPairing.orderedSavedBases(this, curBase);
            A11yIpcClient.syncRelayConfig(this, autoConnect, curBase, curToken, alts);
        } catch (Throwable ignored) {
        }
    }

    private void registerUiNetworkCallback() {
        if (uiNetworkCallback != null) return;
        try {
            android.net.ConnectivityManager cm =
                    (android.net.ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            if (cm == null) return;
            networkCallbackPrimed = false;
            uiNetworkCallback = new android.net.ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(android.net.Network network) {
                    if (!networkCallbackPrimed) {
                        networkCallbackPrimed = true;
                        return;
                    }
                    handler.removeCallbacks(networkReconnectRunnable);
                    handler.postDelayed(networkReconnectRunnable, 900L);
                }

                @Override
                public void onLost(android.net.Network network) {
                    if (!networkCallbackPrimed) return;
                    handler.removeCallbacks(networkReconnectRunnable);
                    handler.postDelayed(networkReconnectRunnable, 900L);
                }
            };
            cm.registerDefaultNetworkCallback(uiNetworkCallback);
        } catch (Throwable t) {
            Log.w(TAG, "UI NetworkCallback registration failed", t);
        }
    }

    private void unregisterUiNetworkCallback() {
        handler.removeCallbacks(networkReconnectRunnable);
        if (uiNetworkCallback == null) return;
        try {
            android.net.ConnectivityManager cm =
                    (android.net.ConnectivityManager) getSystemService(CONNECTIVITY_SERVICE);
            if (cm != null) cm.unregisterNetworkCallback(uiNetworkCallback);
        } catch (Throwable ignored) {
        }
        uiNetworkCallback = null;
        networkCallbackPrimed = false;
    }

    @Override
    protected void onDestroy() {
        cancelMountWatchdogs();
        unregisterUiNetworkCallback();
        try { unregisterReceiver(a11yEventReceiver); } catch (Throwable ignored) { }
        if (activeInstance.get() == this) {
            activeInstance = new java.lang.ref.WeakReference<>(null);
        }
        A11yIpcClient.setActivityResumed(this, false);
        A11yIpcClient.hideVoiceOverlay(this);
        if (bridgeLiveVoiceActive || standaloneMode) {
            updatePhoneBridgeLiveVoice(false, "");
        }
        stopNativeMicCapture();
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
        if (voiceText != null) voiceText.setText(message);
        if (localVoiceStatus != null) localVoiceStatus.setText(message);
        if (chatToolsStatus != null) chatToolsStatus.setText(message);
    }

    private static String speechErrorMessage(int error) {
        if (error == SpeechRecognizer.ERROR_NO_MATCH) return "I did not catch that. Open OmniDesk again or hold to speak.";
        if (error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) return "No speech heard. Open OmniDesk again or hold to speak.";
        if (error == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS) return "Allow the microphone, then open OmniDesk again or hold to speak.";
        if (error == SpeechRecognizer.ERROR_CLIENT
                || error == SpeechRecognizer.ERROR_SERVER
                || error == SpeechRecognizer.ERROR_NETWORK
                || error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) {
            return "Speech recognition is unavailable on this device. A real phone with Android speech recognition can take spoken tasks.";
        }
        return "Speech recognition failed. Hold to speak and try again.";
    }

    private static String safe(String message) {
        return message == null ? "" : message;
    }

    private static String abbreviate(String text, int max) {
        if (text == null) return "";
        return text.length() <= max ? text : text.substring(0, max) + "…";
    }
}