package com.vidora.player;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        /*
         * Register custom native plugins before
         * Capacitor initializes the bridge.
         */
        registerPlugin(VideoScannerPlugin.class);
        registerPlugin(Media3PlayerPlugin.class);
        registerPlugin(AdMobNativePlugin.class);

        super.onCreate(savedInstanceState);
    }
}
