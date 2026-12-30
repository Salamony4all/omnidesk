package io.github.kisara115522.diverelay;

import android.app.Application;
import android.os.Looper;
import android.util.Log;

/**
 * Process-level guard for OmniDesk Phone so stray uncaught exceptions on background
 * network/audio worker threads never crash the process and cause Android to flag
 * AutoControlService as "malfunctioning".
 */
public class OmniApplication extends Application {
    private static final String TAG = "OmniApplication";

    @Override
    public void onCreate() {
        super.onCreate();
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, throwable) -> {
            boolean isMainThread = thread == Looper.getMainLooper().getThread();
            boolean isFatalError = throwable instanceof VirtualMachineError;
            if (!isMainThread && !isFatalError) {
                Log.e(
                        TAG,
                        "Absorbed background thread exception on " + (thread != null ? thread.getName() : "unknown"),
                        throwable);
                return;
            }
            if (previous != null) {
                previous.uncaughtException(thread, throwable);
            }
        });
    }
}
