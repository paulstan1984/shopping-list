package app.shoppinglist.mobile;

import static org.junit.Assert.assertEquals;

import android.speech.SpeechRecognizer;
import org.junit.Test;

public class VoiceRecognitionPluginTest {
    @Test
    public void mapsPermissionAndRecognitionFailures() {
        assertEquals("not-allowed", VoiceRecognitionPlugin.errorCode(SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS));
        assertEquals("no-speech", VoiceRecognitionPlugin.errorCode(SpeechRecognizer.ERROR_NO_MATCH));
        assertEquals("no-speech", VoiceRecognitionPlugin.errorCode(SpeechRecognizer.ERROR_SPEECH_TIMEOUT));
        assertEquals("audio-capture", VoiceRecognitionPlugin.errorCode(SpeechRecognizer.ERROR_AUDIO));
        assertEquals("aborted", VoiceRecognitionPlugin.errorCode(SpeechRecognizer.ERROR_CLIENT));
    }

    @Test
    public void mapsServiceAndLanguageFailures() {
        assertEquals("network", VoiceRecognitionPlugin.errorCode(SpeechRecognizer.ERROR_NETWORK_TIMEOUT));
        assertEquals("service-error", VoiceRecognitionPlugin.errorCode(SpeechRecognizer.ERROR_SERVER_DISCONNECTED));
        assertEquals("busy", VoiceRecognitionPlugin.errorCode(SpeechRecognizer.ERROR_TOO_MANY_REQUESTS));
        assertEquals("language-not-supported", VoiceRecognitionPlugin.errorCode(SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED));
        assertEquals("language-unavailable", VoiceRecognitionPlugin.errorCode(SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE));
        assertEquals("unknown", VoiceRecognitionPlugin.errorCode(-1));
    }
}
