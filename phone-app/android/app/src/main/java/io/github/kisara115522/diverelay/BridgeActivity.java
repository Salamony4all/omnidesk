package io.github.kisara115522.diverelay;

import android.content.ClipboardManager;
import android.content.ContentValues;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.View;
import android.widget.Button;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;

public class BridgeActivity extends AppCompatActivity {
    private TextView status;
    private TextView details;
    private Button enableButton;
    private Button startButton;
    private Button stopButton;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_bridge);
        status = findViewById(R.id.bridgeStatus);
        details = findViewById(R.id.bridgeDetails);
        enableButton = findViewById(R.id.btnEnableAccessibility);
        startButton = findViewById(R.id.btnStartBridge);
        stopButton = findViewById(R.id.btnStopBridge);

        enableButton.setOnClickListener(v -> {
            startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS));
        });
        startButton.setOnClickListener(v -> {
            startBridge();
        });
        stopButton.setOnClickListener(v -> {
            stopBridge();
        });
        findViewById(R.id.btnCopyBridge).setOnClickListener(v -> copyDetails());
        update();
    }

    @Override
    protected void onResume() {
        super.onResume();
        update();
    }

    private void update() {
        boolean accessibility = BridgePrefs.accessibilityEnabled(this);
        boolean running = BridgePrefs.running(this);
        if (running) {
            status.setText("Bridge running on port " + PhoneBridgeService.PORT + ".");
            status.setTextColor(0xFF1B5E20);
        } else if (accessibility) {
            status.setText("Accessibility enabled. Start the bridge to expose the local control port.");
            status.setTextColor(0xFF1B5E20);
        } else {
            status.setText("Accessibility is not enabled. Tap “Enable accessibility” and turn on OmniDesk. No developer options are required.");
            status.setTextColor(0xFF8A1F1F);
        }

        String address = "http://" + BridgePrefs.localAddress(this) + ":" + PhoneBridgeService.PORT;
        String token = BridgePrefs.token(this);
        details.setText("Address:\n" + address + "\n\nToken:\n" + token + "\n\nUse the token as: Authorization: Bearer " + token);
    }

    private void startBridge() {
        Intent i = new Intent(this, PhoneBridgeService.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            startService(i);
        } else {
            startService(i);
        }
        update();
    }

    private void stopBridge() {
        stopService(new Intent(this, PhoneBridgeService.class));
        update();
    }

    private void copyDetails() {
        String text = details.getText().toString();
        ClipboardManager clipboard = (ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
        if (clipboard != null) {
            clipboard.setPrimaryClip(android.content.ClipData.newPlainText("OmniDesk bridge", text));
            status.setText("Copied bridge address/token.");
            status.setTextColor(0xFF1B5E20);
        }
    }
}