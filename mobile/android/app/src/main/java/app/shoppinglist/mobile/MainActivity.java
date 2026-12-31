package app.shoppinglist.mobile;

import com.getcapacitor.BridgeActivity;

import android.os.Bundle;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(VoiceRecognitionPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
