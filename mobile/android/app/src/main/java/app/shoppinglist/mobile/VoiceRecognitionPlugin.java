package app.shoppinglist.mobile;

import android.Manifest;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;

@CapacitorPlugin(
    name = "VoiceRecognition",
    permissions = { @Permission(alias = "microphone", strings = { Manifest.permission.RECORD_AUDIO }) }
)
public class VoiceRecognitionPlugin extends Plugin {
    private static final long STOP_TIMEOUT_MS = 15000;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private PluginCall pendingStart;
    private boolean permissionInFlight;
    private boolean resumed;
    private Session session;

    @PluginMethod
    public void isAvailable(PluginCall call) {
        JSObject result = new JSObject();
        result.put("available", SpeechRecognizer.isRecognitionAvailable(getContext()));
        call.resolve(result);
    }

    @PluginMethod
    public void start(PluginCall call) {
        getActivity().runOnUiThread(() -> startOnMain(call));
    }

    private void startOnMain(PluginCall call) {
        if (pendingStart != null || permissionInFlight || session != null) {
            call.reject("Speech recognition is already active.", "busy");
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
            call.reject("No speech recognition service is available.", "unavailable");
            return;
        }
        pendingStart = call;
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            permissionInFlight = true;
            try {
                requestPermissionForAlias("microphone", call, "microphonePermissionResult");
            } catch (RuntimeException exception) {
                permissionInFlight = false;
                pendingStart = null;
                call.reject("Could not request microphone permission.", "not-allowed", exception);
            }
        } else if (resumed) {
            beginRecognition();
        }
    }

    @PermissionCallback
    private void microphonePermissionResult(PluginCall call) {
        permissionInFlight = false;
        if (call == null || pendingStart != call) return;
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            pendingStart = null;
            call.reject("Microphone permission was denied.", "not-allowed");
        } else if (resumed) {
            beginRecognition();
        }
    }

    private void beginRecognition() {
        PluginCall call = pendingStart;
        if (call == null) return;
        pendingStart = null;
        if (!SpeechRecognizer.isRecognitionAvailable(getContext())) {
            call.reject("No speech recognition service is available.", "unavailable");
            return;
        }
        Session next = new Session();
        try {
            next.recognizer = SpeechRecognizer.createSpeechRecognizer(getContext());
            next.recognizer.setRecognitionListener(next);
            Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
            intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
            String language = call.getString("language");
            if (language != null && !language.trim().isEmpty()) {
                intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, language);
            }
            session = next;
            next.recognizer.startListening(intent);
            call.resolve();
        } catch (SecurityException exception) {
            discard(next);
            call.reject("Microphone permission is required.", "not-allowed", exception);
        } catch (RuntimeException exception) {
            discard(next);
            call.reject("Could not start speech recognition.", "unavailable", exception);
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (cancelPending()) {
                call.resolve();
                return;
            }
            Session current = session;
            if (current != null && !current.stopping) {
                current.stopping = true;
                try {
                    current.recognizer.stopListening();
                    if (session == current) handler.postDelayed(current.stopTimeout, STOP_TIMEOUT_MS);
                } catch (RuntimeException exception) {
                    finish(current, "unknown");
                    call.reject("Could not stop speech recognition.", "unknown", exception);
                    return;
                }
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void abort(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            cancelPending();
            RuntimeException exception = cancelSession();
            if (exception == null) call.resolve();
            else call.reject("Could not cancel speech recognition.", "unknown", exception);
        });
    }

    private boolean cancelPending() {
        if (pendingStart == null) return false;
        PluginCall call = pendingStart;
        pendingStart = null;
        call.reject("Speech recognition was cancelled before starting.", "aborted");
        return true;
    }

    private RuntimeException cancelSession() {
        Session current = session;
        if (current == null) return null;
        try {
            current.recognizer.cancel();
            finish(current, null);
            return null;
        } catch (RuntimeException exception) {
            android.util.Log.e("VoiceRecognition", "Could not cancel recognition", exception);
            finish(current, "unknown");
            return exception;
        }
    }

    private void discard(Session current) {
        if (session == current) session = null;
        handler.removeCallbacks(current.stopTimeout);
        if (current.recognizer != null) {
            try {
                current.recognizer.destroy();
            } catch (RuntimeException exception) {
                android.util.Log.e("VoiceRecognition", "Could not destroy recognizer", exception);
            }
        }
    }

    private void finish(Session current, String error) {
        if (session != current) return;
        discard(current);
        if (error != null) {
            JSObject data = new JSObject();
            data.put("code", error);
            notifyListeners("error", data);
        }
        notifyListeners("end", new JSObject());
    }

    @Override
    protected void handleOnResume() {
        resumed = true;
        if (pendingStart != null && !permissionInFlight) beginRecognition();
    }

    @Override
    protected void handleOnPause() {
        resumed = false;
        cancelSession();
    }

    @Override
    protected void handleOnDestroy() {
        cancelPending();
        cancelSession();
    }

    static String errorCode(int error) {
        switch (error) {
            case SpeechRecognizer.ERROR_NETWORK_TIMEOUT:
            case SpeechRecognizer.ERROR_NETWORK:
                return "network";
            case SpeechRecognizer.ERROR_AUDIO:
                return "audio-capture";
            case SpeechRecognizer.ERROR_SERVER:
            case SpeechRecognizer.ERROR_SERVER_DISCONNECTED:
                return "service-error";
            case SpeechRecognizer.ERROR_CLIENT:
                return "aborted";
            case SpeechRecognizer.ERROR_SPEECH_TIMEOUT:
            case SpeechRecognizer.ERROR_NO_MATCH:
                return "no-speech";
            case SpeechRecognizer.ERROR_RECOGNIZER_BUSY:
            case SpeechRecognizer.ERROR_TOO_MANY_REQUESTS:
                return "busy";
            case SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS:
                return "not-allowed";
            case SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED:
                return "language-not-supported";
            case SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE:
                return "language-unavailable";
            default:
                return "unknown";
        }
    }

    private final class Session implements RecognitionListener {
        private SpeechRecognizer recognizer;
        private boolean stopping;
        private final Runnable stopTimeout = () -> finish(this, "timeout");

        @Override public void onReadyForSpeech(Bundle params) {}
        @Override public void onBeginningOfSpeech() {}
        @Override public void onRmsChanged(float rmsdB) {}
        @Override public void onBufferReceived(byte[] buffer) {}
        @Override public void onEndOfSpeech() {}
        @Override public void onEvent(int eventType, Bundle params) {}
        @Override public void onPartialResults(Bundle partialResults) {}

        @Override
        public void onError(int error) {
            finish(this, errorCode(error));
        }

        @Override
        public void onResults(Bundle results) {
            if (session != this) return;
            ArrayList<String> matches = results == null ? null : results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            if (matches != null && !matches.isEmpty() && matches.get(0) != null && !matches.get(0).trim().isEmpty()) {
                JSObject data = new JSObject();
                data.put("text", matches.get(0));
                notifyListeners("result", data);
                finish(this, null);
            } else {
                finish(this, "no-speech");
            }
        }
    }
}
